// Outpost material library: every texture is painted into a canvas at runtime, nothing is downloaded.
//
//   import { initMaterials, getMaterial } from './materials.js';
//   initMaterials(renderer);                 // once, after the renderer exists
//   mesh.material = getMaterial('gunmetal'); // same instance for every gun
//
// Names: gunmetal, steel, polymer, wood, rubber, brass, glass, sightGlass, leather, camo.
//
// Materials are built lazily on first request and cached by name, so every gun shares one instance
// (and one set of textures). Don't mutate a shared material per-gun; clone() it if you need a variant.
//
// Metals get their reflections from a tiny sky/ground/softbox scene baked once through
// PMREMGenerator.fromScene and assigned as material.envMap. Without that, a metalness-1 surface has
// nothing to reflect and renders flat dark grey.
//
// Wear is deliberately quiet. If a texture reads as TV static from two feet away, lower its numbers in
// the recipe objects below (fine grain lives in the bump map; colour only carries a few % of variation).

import * as THREE from 'three';

// ---------------------------------------------------------------- small utilities

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mod = (n, m) => ((n % m) + m) % m;
const wrapDelta = (d, size) => mod(d + size / 2, size) - size / 2; // shortest signed distance on a torus

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rng(seed) { // mulberry32
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Integer-lattice hash, 0..1. Deterministic so the textures are identical on every load.
function hash2(x, y, s) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Value noise that tiles: lattice coordinates wrap at (px, py), so a texture painted with
// x = i/W*px, y = j/H*py repeats without seams.
function vnoise(x, y, px, py, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const x0 = mod(ix, px), x1 = mod(ix + 1, px), y0 = mod(iy, py), y1 = mod(iy + 1, py);
  const a = hash2(x0, y0, seed), b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed), d = hash2(x1, y1, seed);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

function fbm(x, y, px, py, seed, octaves = 3) {
  let sum = 0, amp = 0.5, total = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(x, y, px, py, seed + o * 17);
    total += amp;
    x *= 2; y *= 2; px *= 2; py *= 2; amp *= 0.5;
  }
  return sum / total;
}

// Tileable cellular noise. x,y in 0..1. Writes distance to nearest (f1) and second nearest (f2)
// feature point, in cell units, plus a per-cell random id.
function cellular(x, y, cells, seed, jitter, out) {
  const fx = x * cells, fy = y * cells;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  let f1 = 9, f2 = 9, id = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx, cy = iy + dy;
      const wx = mod(cx, cells), wy = mod(cy, cells);
      const lo = 0.5 - jitter / 2;
      const px = cx + lo + jitter * hash2(wx, wy, seed);
      const py = cy + lo + jitter * hash2(wx, wy, seed + 101);
      const d = Math.hypot(px - fx, py - fy);
      if (d < f1) { f2 = f1; f1 = d; id = hash2(wx, wy, seed + 7); }
      else if (d < f2) f2 = d;
    }
  }
  out.f1 = f1; out.f2 = f2; out.id = id;
}

// ---------------------------------------------------------------- canvas helpers

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// Per-pixel painter. fn(i, j, out) fills out = [r,g,b] (0..255; clamped by the canvas).
function paint(w, h, fn) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data, out = [0, 0, 0];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      fn(i, j, out);
      const k = (j * w + i) * 4;
      d[k] = out[0]; d[k + 1] = out[1]; d[k + 2] = out[2]; d[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// Draw something several times offset by +-size so strokes that cross an edge continue on the other side.
function drawWrapped(ctx, w, h, fn) {
  for (const ox of [-w, 0, w]) {
    for (const oy of [-h, 0, h]) {
      ctx.save();
      ctx.translate(ox, oy);
      fn(ctx);
      ctx.restore();
    }
  }
}

// A greyscale scratch/detail layer you can sample per pixel: returns Float32Array 0..1.
function layer(w, h, draw) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  drawWrapped(ctx, w, h, draw);
  const src = ctx.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let k = 0; k < out.length; k++) out[k] = src[k * 4] / 255;
  return out;
}

// ---------------------------------------------------------------- texture + env plumbing

let renderer = null;
let envMap = null;
const cache = new Map();      // name -> material
const textures = [];          // everything we created, for dispose

function tex(canvas, { srgb = false, repeat = [1, 1] } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1;
  t.needsUpdate = true;
  textures.push(t);
  return t;
}

// A small sky + ground + softbox scene. The softboxes matter: a smooth gradient alone gives metal a
// plain sheen, while a few bright rectangles give it the long highlight streaks that read as steel.
function buildEnvScene() {
  const scene = new THREE.Scene();

  const geo = new THREE.SphereGeometry(10, 48, 24);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const zenith = new THREE.Color('#5f86cc');
  const horizon = new THREE.Color('#f1d3a6').multiplyScalar(1.5);
  const groundNear = new THREE.Color('#5d4e3e');
  const groundFar = new THREE.Color('#1a1510');
  const c = new THREE.Color();
  for (let k = 0; k < pos.count; k++) {
    const y = pos.getY(k) / 10; // -1 ground .. +1 sky
    if (y >= 0) c.copy(horizon).lerp(zenith, Math.pow(y, 0.55));
    else c.copy(groundNear).lerp(groundFar, Math.pow(-y, 0.5));
    colors.set([c.r, c.g, c.b], k * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));

  const box = (w, h, color, intensity, x, y, z) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide })
    );
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  box(9, 4.5, '#fff1de', 7, 1, 8.6, -1);    // overhead key
  box(1.6, 8, '#cfe0ff', 4, -8.4, 1, 2);    // cool strip, left
  box(1.6, 7, '#ffd9a8', 5, 7.6, 0.5, -4);  // warm strip, right/back
  box(6, 1.2, '#ffffff', 2.5, 0, -1.5, 8);  // low bounce so undersides aren't black
  return scene;
}

function buildEnvironment() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(buildEnvScene(), 0.03);
  pmrem.dispose(); // the generator is done; the texture it produced stays alive
  return rt.texture;
}

// ---------------------------------------------------------------- metal (gunmetal, brass)

// Brushed finish + fine scratches + soft worn patches. Wear is low-frequency (blotches, not pixel noise)
// so it never turns into static. brushAmt/scratchAmt/wearAmt are fractions of the base colour.
function metalSurface(o) {
  const S = 512;
  const R = rng(o.seed);
  const base = rgb(o.base), worn = rgb(o.worn), tint = o.tarnishTint ? rgb(o.tarnishTint) : base;

  // Scratches: mostly parallel to the brushing, a few strays at odd angles. Thin and faint.
  const scratches = [];
  for (let n = 0; n < o.scratches; n++) {
    const stray = R() < 0.18;
    const ang = stray ? R() * Math.PI : (R() - 0.5) * 0.16;
    scratches.push({
      x: R() * S, y: R() * S, len: 30 + R() * (stray ? 60 : 170), ang,
      w: 0.5 + R() * 0.6, a: 0.18 + R() * 0.45,
    });
  }
  const scr = layer(S, S, (ctx) => {
    ctx.lineCap = 'round';
    for (const s of scratches) {
      ctx.strokeStyle = `rgba(255,255,255,${s.a})`;
      ctx.lineWidth = s.w;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x + Math.cos(s.ang) * s.len, s.y + Math.sin(s.ang) * s.len);
      ctx.stroke();
    }
  });

  const shared = new Float32Array(S * S * 4); // brush, wear, tarnish, scratch per pixel
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const x = i / S, y = j / S, k = (j * S + i) * 4;
      shared[k] = fbm(x * 4, y * 96, 4, 96, o.seed, 3);                          // brushing: long in x, fine in y
      shared[k + 1] = sstep(0.56, 0.8, fbm(x * 4, y * 4, 4, 4, o.seed + 40, 3));   // worn patches
      shared[k + 2] = sstep(0.4, 0.85, fbm(x * 2, y * 2, 2, 2, o.seed + 80, 4));  // tarnish (brass)
      shared[k + 3] = scr[j * S + i];
    }
  }

  const colorCanvas = paint(S, S, (i, j, out) => {
    const k = (j * S + i) * 4;
    const brush = (shared[k] - 0.5) * 2, wear = shared[k + 1] * o.wearAmt, tarn = shared[k + 2] * o.tarnish;
    const sc = shared[k + 3] * o.scratchAmt;
    for (let ch = 0; ch < 3; ch++) {
      let v = base[ch] * (1 + o.brushAmt * brush);
      v = lerp(v, tint[ch] * 0.75, tarn);          // tarnish pulls toward a duller tone
      v = lerp(v, worn[ch], wear);                  // wear exposes brighter bare metal
      v = lerp(v, worn[ch] * 1.15, sc);             // scratches catch light
      out[ch] = v;
    }
  });

  const ormCanvas = paint(S, S, (i, j, out) => { // R unused, G roughness, B metalness
    const k = (j * S + i) * 4;
    const brush = shared[k] - 0.5, wear = shared[k + 1], tarn = shared[k + 2], sc = shared[k + 3];
    out[0] = 255;
    out[1] = 255 * clamp01(o.rough + brush * o.roughVar - wear * 0.05 - sc * 0.08 + tarn * 0.1);
    out[2] = 255; // fully metal; the material's metalness scalar is the knob
  });

  const bumpCanvas = paint(S, S, (i, j, out) => {
    const k = (j * S + i) * 4;
    const h = 0.55 + (shared[k] - 0.5) * 0.6 - shared[k + 3] * 0.35;
    out[0] = out[1] = out[2] = 255 * clamp01(h);
  });

  return { colorCanvas, ormCanvas, bumpCanvas };
}

function makeMetal(name, o, repeat) {
  const { colorCanvas, ormCanvas, bumpCanvas } = metalSurface(o);
  const orm = tex(ormCanvas, { repeat });
  return new THREE.MeshStandardMaterial({
    name,
    color: 0xffffff,
    map: tex(colorCanvas, { srgb: true, repeat }),
    roughnessMap: orm,
    metalnessMap: orm,
    bumpMap: tex(bumpCanvas, { repeat }),
    bumpScale: o.bump,
    roughness: 1,
    metalness: 1,
    envMap,
    envMapIntensity: o.env,
  });
}

// ---------------------------------------------------------------- polymer (grips, stocks)

function makePolymer() {
  const S = 512, c = {};
  const base = rgb('#1b1c1e');
  // Stipple: one round raised dot per jittered cell. Colour only gets a hint of it, the bump map does the work.
  const heights = new Float32Array(S * S);
  const colorCanvas = paint(S, S, (i, j, out) => {
    cellular(i / S, j / S, 72, 5, 0.55, c);
    const dot = 1 - sstep(0.1, 0.34, c.f1);
    heights[j * S + i] = dot;
    const blotch = fbm(i / S * 4, j / S * 4, 4, 4, 9, 3) - 0.5;
    const scuff = sstep(0.62, 0.82, fbm(i / S * 6, j / S * 6, 6, 6, 21, 3)); // worn smooth-ish, slightly greyer
    const v = 1 + blotch * 0.12 + dot * 0.07 + scuff * dot * 0.28;
    out[0] = base[0] * v; out[1] = base[1] * v; out[2] = base[2] * v;
  });
  const roughCanvas = paint(S, S, (i, j, out) => {
    const dot = heights[j * S + i];
    out[0] = 255;
    out[1] = 255 * clamp01(0.74 - dot * 0.07 + (fbm(i / S * 3, j / S * 3, 3, 3, 31, 2) - 0.5) * 0.12);
    out[2] = 0;
  });
  const bumpCanvas = paint(S, S, (i, j, out) => { out[0] = out[1] = out[2] = 255 * (0.25 + heights[j * S + i] * 0.75); });
  return new THREE.MeshStandardMaterial({
    name: 'polymer',
    color: 0xffffff,
    map: tex(colorCanvas, { srgb: true, repeat: [2, 2] }),
    roughnessMap: tex(roughCanvas, { repeat: [2, 2] }),
    bumpMap: tex(bumpCanvas, { repeat: [2, 2] }),
    bumpScale: 1.4,
    roughness: 1,
    metalness: 0,
    envMap,
    envMapIntensity: 0.55,
  });
}

// ---------------------------------------------------------------- wood (real grain, knots)

function makeWood() {
  const W = 1024, H = 512;
  const light = rgb('#9a6338'), dark = rgb('#4e2a16');
  const rings = 15; // integer so the grain tiles vertically
  const knots = [{ x: 0.27 * W, y: 0.36 * H, r: 34 }, { x: 0.75 * W, y: 0.72 * H, r: 25 }];
  const grain = new Float32Array(W * H); // 0 early wood .. 1 late wood, reused for roughness + bump
  const pores = new Float32Array(W * H);

  const colorCanvas = paint(W, H, (i, j, out) => {
    const x = i / W, y = j / H;
    let u = y * rings + (fbm(x * 3, y * 2, 3, 2, 21, 3) - 0.5) * 2.4; // wandering ring lines
    let coreDark = 0;
    for (const k of knots) {
      const dx = wrapDelta(i - k.x, W), dy = wrapDelta(j - k.y, H);
      const d = Math.hypot(dx * 0.5, dy);       // knots are stretched along the grain
      const t = Math.exp(-((d / k.r) ** 2));
      u += (dy / k.r) * 0.9 * Math.exp(-((d / (k.r * 2.5)) ** 2)); // grain bows around the knot
      u = lerp(u, (d / k.r) * 2.2 + 3, t);                          // concentric rings inside it
      coreDark = Math.max(coreDark, Math.exp(-((d / (k.r * 0.5)) ** 2)));
    }
    const p = u - Math.floor(u);
    const late = sstep(0, 0.72, p) - sstep(0.72, 1, p);       // gradual build, abrupt end: like real growth rings
    const fiber = vnoise(x * 4, y * 240, 4, 240, 31);          // long thin streaks
    const pore = sstep(0.8, 0.92, vnoise(x * 26, y * 300, 26, 300, 41)); // short dark dashes
    const g = clamp01(late * 0.72 + (fiber - 0.5) * 0.3 + 0.12);
    grain[j * W + i] = g; pores[j * W + i] = pore;
    const f = clamp01(g * 0.85 + (fbm(x * 2, y * 2, 2, 2, 61, 2) - 0.5) * 0.25);
    const shade = (1 - 0.18 * pore) * (1 - 0.5 * coreDark);
    for (let ch = 0; ch < 3; ch++) out[ch] = lerp(light[ch], dark[ch], f) * shade;
  });
  const roughCanvas = paint(W, H, (i, j, out) => {
    const k = j * W + i;
    out[0] = 255; out[1] = 255 * clamp01(0.5 + grain[k] * 0.1 + pores[k] * 0.2); out[2] = 0;
  });
  const bumpCanvas = paint(W, H, (i, j, out) => {
    const k = j * W + i;
    out[0] = out[1] = out[2] = 255 * clamp01(0.62 + grain[k] * 0.18 - pores[k] * 0.45);
  });
  return new THREE.MeshStandardMaterial({
    name: 'wood',
    color: 0xffffff,
    map: tex(colorCanvas, { srgb: true }),
    roughnessMap: tex(roughCanvas),
    bumpMap: tex(bumpCanvas),
    bumpScale: 0.8,
    roughness: 1,
    metalness: 0,
    envMap,
    envMapIntensity: 0.5, // oiled satin finish: a faint sheen, not varnish
  });
}

// ---------------------------------------------------------------- rubber

function makeRubber() {
  const S = 256, c = {};
  const base = rgb('#1e1e20');
  const heights = new Float32Array(S * S);
  const colorCanvas = paint(S, S, (i, j, out) => {
    cellular(i / S, j / S, 48, 13, 0.9, c);
    const h = 0.55 * fbm(i / S * 32, j / S * 32, 32, 32, 3, 2) + 0.45 * sstep(0, 0.5, c.f2 - c.f1);
    heights[j * S + i] = h;
    const dust = sstep(0.55, 0.8, fbm(i / S * 4, j / S * 4, 4, 4, 17, 3)) * 0.1; // faint powdery bloom
    const v = 1 + (h - 0.5) * 0.08 + dust;
    out[0] = base[0] * v; out[1] = base[1] * v; out[2] = base[2] * v;
  });
  const bumpCanvas = paint(S, S, (i, j, out) => { out[0] = out[1] = out[2] = 255 * heights[j * S + i]; });
  return new THREE.MeshStandardMaterial({
    name: 'rubber',
    color: 0xffffff,
    map: tex(colorCanvas, { srgb: true, repeat: [3, 3] }),
    bumpMap: tex(bumpCanvas, { repeat: [3, 3] }),
    bumpScale: 0.9,
    roughness: 0.93,
    metalness: 0,
    envMap,
    envMapIntensity: 0.25,
  });
}

// ---------------------------------------------------------------- glass (tinted lens / sight window)

function makeGlass() {
  const S = 256;
  // Faint smudges and dust only; glass should read as clean.
  const roughCanvas = paint(S, S, (i, j, out) => {
    const smudge = sstep(0.5, 0.8, fbm(i / S * 4, j / S * 4, 4, 4, 71, 3));
    out[0] = 255; out[1] = 255 * (0.04 + smudge * 0.12); out[2] = 0;
  });
  return new THREE.MeshStandardMaterial({
    name: 'glass',
    color: new THREE.Color('#7fb2ad'),   // green-teal tint
    roughnessMap: tex(roughCanvas),
    roughness: 1,
    metalness: 0,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    envMap,
    envMapIntensity: 2.6, // opacity also fades the reflection, so push it back up
  });
}

// ---------------------------------------------------------------- gloved leather

function makeLeather() {
  const S = 512, c = {};
  const base = rgb('#2c221b');
  const heights = new Float32Array(S * S);
  const colorCanvas = paint(S, S, (i, j, out) => {
    const x = i / S, y = j / S;
    cellular(x, y, 56, 2, 1, c);
    const pebble = sstep(0.02, 0.3, c.f2 - c.f1);               // flat cell tops, pinched seams
    // Creases: thin dark lines where a low-frequency noise crosses 0.5, like flex marks at the knuckle.
    const crease = 1 - sstep(0.0, 0.02, Math.abs(fbm(x * 3, y * 3, 3, 3, 33, 3) - 0.5));
    const h = clamp01(pebble * (0.9 + c.id * 0.1) - crease * 0.25);
    heights[j * S + i] = h;
    const sheen = sstep(0.55, 0.8, fbm(x * 3, y * 3, 3, 3, 47, 3)); // handled, slightly lighter
    const v = (0.88 + pebble * 0.12) * (1 + (c.id - 0.5) * 0.06) * (1 - crease * 0.12) * (1 + sheen * 0.1);
    out[0] = base[0] * v; out[1] = base[1] * v; out[2] = base[2] * v;
  });
  const roughCanvas = paint(S, S, (i, j, out) => {
    const h = heights[j * S + i];
    out[0] = 255; out[1] = 255 * clamp01(0.74 - h * 0.14); out[2] = 0;
  });
  const bumpCanvas = paint(S, S, (i, j, out) => { out[0] = out[1] = out[2] = 255 * heights[j * S + i]; });
  return new THREE.MeshStandardMaterial({
    name: 'leather',
    color: 0xffffff,
    map: tex(colorCanvas, { srgb: true, repeat: [2, 2] }),
    roughnessMap: tex(roughCanvas, { repeat: [2, 2] }),
    bumpMap: tex(bumpCanvas, { repeat: [2, 2] }),
    bumpScale: 1.6,
    roughness: 1,
    metalness: 0,
    envMap,
    envMapIntensity: 0.4,
  });
}

// ---------------------------------------------------------------- camouflage sleeve cloth

// Woodland camo: three soft-edged colour layers from low-frequency noise, over a faint twill so it reads as fabric.
function makeCamo() {
  const S = 512;
  const dark = rgb('#25241a'), mid = rgb('#3f4a29'), light = rgb('#6a6844'), base = rgb('#333922');
  const colorCanvas = paint(S, S, (i, j, out) => {
    const x = i / S, y = j / S;
    const a = fbm(x * 3, y * 3, 3, 3, 101, 4), b = fbm(x * 3, y * 3, 3, 3, 202, 4), c = fbm(x * 5, y * 5, 5, 5, 303, 3);
    let col = base;
    const pick = (src, t) => { col = [lerp(col[0], src[0], t), lerp(col[1], src[1], t), lerp(col[2], src[2], t)]; };
    pick(light, sstep(0.52, 0.58, a));
    pick(mid, sstep(0.50, 0.56, b));
    pick(dark, sstep(0.58, 0.64, c) * 0.9);
    const twill = 1 + 0.035 * Math.sin((i + j) * Math.PI);  // fine diagonal weave, about 3% contrast
    out[0] = col[0] * twill; out[1] = col[1] * twill; out[2] = col[2] * twill;
  });
  return new THREE.MeshStandardMaterial({
    name: 'camo',
    color: 0xffffff,
    map: tex(colorCanvas, { srgb: true, repeat: [2, 2] }),
    roughness: 0.95,
    metalness: 0,
    envMap,
    envMapIntensity: 0.2,
  });
}

// ---------------------------------------------------------------- recipes + public API

const BUILDERS = {
  gunmetal: () => makeMetal('gunmetal', {
    seed: 3, base: '#6e737c', worn: '#aeb2b8',
    brushAmt: 0.04, scratches: 55, scratchAmt: 0.2, wearAmt: 0.2, tarnish: 0,
    rough: 0.4, roughVar: 0.07, bump: 0.25, env: 1.0,
  }, [2, 2]),
  brass: () => makeMetal('brass', {
    seed: 8, base: '#c29a45', worn: '#e3c37c', tarnishTint: '#8a5f2a',
    brushAmt: 0.03, scratches: 28, scratchAmt: 0.16, wearAmt: 0.1, tarnish: 0.14,
    rough: 0.3, roughVar: 0.06, bump: 0.15, env: 1.0,
  }, [2, 2]),
  // Bright, lightly scratched blade steel and trigger/sight metal.
  steel: () => makeMetal('steel', {
    seed: 14, base: '#a4a9b1', worn: '#d2d5da',
    brushAmt: 0.03, scratches: 40, scratchAmt: 0.16, wearAmt: 0.1, tarnish: 0,
    rough: 0.24, roughVar: 0.06, bump: 0.12, env: 1.0,
  }, [2, 2]),
  // Red-dot window: the same clean glass, tinted warm so the lens reads as coated.
  sightGlass: () => {
    const m = makeGlass();
    m.name = 'sightGlass';
    m.color.set('#e0907c');
    m.opacity = 0.34;
    return m;
  },
  polymer: makePolymer,
  camo: makeCamo,
  wood: makeWood,
  rubber: makeRubber,
  glass: makeGlass,
  leather: makeLeather,
};

export const MATERIAL_NAMES = Object.keys(BUILDERS);

/** Call once, with the game's WebGLRenderer, before getMaterial(). Builds the shared reflection map. */
export function initMaterials(webglRenderer) {
  if (renderer === webglRenderer && envMap) return envMap;
  renderer = webglRenderer;
  envMap = buildEnvironment();
  return envMap;
}

/** The baked sky/ground environment, e.g. for `scene.environment = getEnvMap()` on non-library meshes. */
export function getEnvMap() {
  if (!envMap) throw new Error('materials: call initMaterials(renderer) first');
  return envMap;
}

/** Shared, cached material by name. Same instance every call. */
export function getMaterial(name) {
  if (!envMap) throw new Error('materials: call initMaterials(renderer) first');
  let m = cache.get(name);
  if (!m) {
    const build = BUILDERS[name];
    if (!build) throw new Error(`materials: unknown material "${name}" (have: ${MATERIAL_NAMES.join(', ')})`);
    m = build();
    cache.set(name, m);
  }
  return m;
}

export function disposeMaterials() {
  for (const m of cache.values()) m.dispose();
  for (const t of textures) t.dispose();
  envMap?.dispose();
  cache.clear(); textures.length = 0; envMap = null; renderer = null;
}
