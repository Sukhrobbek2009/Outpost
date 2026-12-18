// A realistic hostile soldier, built from primitives and canvas textures: nothing is downloaded.
//
//   const kit = dressSoldier(joints, { squad: 'woodland', seed: 3, pack: true });
//   kit.hit      meshes that bullets test against (head, torso, upper and lower arms, thighs, shins)
//   kit.decor    merged, purely decorative meshes (helmet, vest, pouches, gloves, boots...), never hit-tested
//
// The soldier hangs on the skeleton the game already animates, so walking, aiming, flinching and dying
// all carry on working. `joints` is { torso, head, arms[2], elbows[2], legs[2], knees[2] }, index 0 being the
// soldier's right (the -X side). The soldier faces +Z with its feet at y = 0.
//
// Every limb is a tapered cylinder and the head a textured ellipsoid with a painted face. All the decoration on
// one body part is merged into one mesh per material (the gear uses vertex colours, so a whole kit is one
// material), which keeps a squad down to a couple of dozen draw calls per soldier instead of hundreds.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** The joint layout the game's animation expects (metres, feet at 0). */
export const SKELETON = { shoulder: [0.23, 1.43], hip: [0.1, 0.92], neck: 1.56, knee: 0.5, elbow: 0.3 };
export const SQUADS = ['woodland', 'desert', 'urban'];

// ---------------------------------------------------------------- squads

const SQUAD = {
  woodland: {
    camo: ['#4a5233', '#2d3320', '#6b6a3c', '#1d1d14'], cloth: '#4a5233', cloth2: '#3a4126',
    vest: '#454d36', pouch: '#363c2a', helmet: '#3d4730', boots: '#2a2118', glove: '#26261f', pad: '#20241a',
    head: 'helmet', face: 'paint', goggles: 'up',
  },
  desert: {
    camo: ['#b59b6a', '#8f7a4f', '#d2bd8a', '#6b5a3a'], cloth: '#b09a68', cloth2: '#8f7a4f',
    vest: '#8a7650', pouch: '#6f5f40', helmet: '#8f7a52', boots: '#6e5a3a', glove: '#5a4a32', pad: '#4a3f2c',
    head: 'cap', face: 'stubble', goggles: 'on',
  },
  urban: {
    camo: ['#6e7074', '#3c3e42', '#9a9ca0', '#25272a'], cloth: '#55575b', cloth2: '#3a3c40',
    vest: '#2a2c2f', pouch: '#1f2124', helmet: '#2f3236', boots: '#16161a', glove: '#141416', pad: '#181a1c',
    head: 'helmet', face: 'balaclava', goggles: 'up',
  },
};
const SKIN = ['#c98f6a', '#a56b47', '#e0b08a', '#7a4d33'];
const HAIR = ['#1c1612', '#3a2a1c', '#5a4028', '#7a6a50'];

// ---------------------------------------------------------------- small utilities

function rng(seed) { // mulberry32
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------- textures

// Camouflage cloth, one pattern per squad. Tiles, so it can wrap a limb.
function camoTexture(squad, size = 256) {
  const cfg = SQUAD[squad], R = rng(squad.length * 977);
  return canvasTex(size, size, (ctx, W) => {
    const [a, b, c, d] = cfg.camo;
    if (squad === 'woodland') {                       // irregular blotches in four tones
      ctx.fillStyle = a; ctx.fillRect(0, 0, W, W);
      for (const [col, n, lo, hi] of [[c, 26, 14, 36], [b, 30, 12, 32], [d, 14, 8, 20]]) {
        ctx.fillStyle = col;
        for (let i = 0; i < n; i++) {
          const x = R() * W, y = R() * W, rx = lo + R() * (hi - lo), ry = rx * (0.4 + R() * 0.4), rot = R() * Math.PI;
          for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) {
            ctx.beginPath(); ctx.ellipse(x + ox, y + oy, rx, ry, rot, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
    } else if (squad === 'desert') {                  // large soft shapes and fine dark speckle
      ctx.fillStyle = c; ctx.fillRect(0, 0, W, W);
      for (const [col, n] of [[a, 18], [b, 12]]) {
        ctx.fillStyle = col;
        for (let i = 0; i < n; i++) {
          const x = R() * W, y = R() * W, rx = 22 + R() * 40, ry = rx * (0.35 + R() * 0.4), rot = R() * Math.PI;
          for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) {
            ctx.beginPath(); ctx.ellipse(x + ox, y + oy, rx, ry, rot, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
      ctx.fillStyle = d;
      for (let i = 0; i < 160; i++) ctx.fillRect(R() * W, R() * W, 2 + R() * 2, 2 + R() * 2);
    } else {                                          // digital: a coarse random grid, smoothed, cut into four greys
      const cells = 32, step = W / cells, grid = Array.from({ length: cells }, () => Array.from({ length: cells }, () => R()));
      for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) {
        let v = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v += grid[(y + dy + cells) % cells][(x + dx + cells) % cells];
        v /= 9;
        ctx.fillStyle = v < 0.42 ? b : v < 0.49 ? d : v < 0.55 ? a : c;
        ctx.fillRect(x * step, y * step, step + 0.5, step + 0.5);
      }
    }
  });
}

// The head wraps a sphere, so the face is painted with the front (+Z) at u = 0.25: the face column is a quarter
// of the way across. Eyes sit on the line y = 111 of 256, the mouth at 158.
function faceTexture(squad, seed, skin, hair) {
  const cfg = SQUAD[squad], R = rng(seed * 7919 + 13);
  return canvasTex(512, 256, (ctx, W, H) => {
    const fx = W * 0.25, ey = 111;
    const eye = (side, lid = '#3a2a22') => {
      const x = fx + side * 31;
      ctx.fillStyle = '#eee7dc'; ctx.beginPath(); ctx.ellipse(x, ey, 11, 5.6, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = ['#4a3a2a', '#35506a', '#4d6a3a', '#3a3a3a'][seed % 4]; ctx.beginPath(); ctx.arc(x, ey, 4.3, 0, TAU); ctx.fill();
      ctx.fillStyle = '#0a0a0a'; ctx.beginPath(); ctx.arc(x, ey, 2.1, 0, TAU); ctx.fill();
      ctx.strokeStyle = lid; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.ellipse(x, ey, 11.5, 6, 0, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();    // upper lid
      ctx.strokeStyle = 'rgba(80,40,30,0.35)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.ellipse(x, ey + 1, 10, 6, 0, Math.PI * 0.1, Math.PI * 0.9); ctx.stroke();      // lower lid shadow
    };
    const brows = (col) => {
      ctx.strokeStyle = col; ctx.lineCap = 'round'; ctx.lineWidth = 4.2;
      for (const side of [-1, 1]) {
        const x = fx + side * 31;
        ctx.beginPath(); ctx.moveTo(x - side * 14, ey - 14); ctx.quadraticCurveTo(x, ey - 20, x + side * 14, ey - 16); ctx.stroke();
      }
    };

    if (cfg.face === 'balaclava') {
      ctx.fillStyle = '#111214'; ctx.fillRect(0, 0, W, H);
      for (let y = 0; y < H; y += 3) for (let x = (y / 3) % 2 ? 0 : 1.5; x < W; x += 3) { // knit
        ctx.fillStyle = `rgba(255,255,255,${0.025 + R() * 0.05})`; ctx.fillRect(x, y, 2, 2);
      }
      const slit = (pad) => { ctx.beginPath(); ctx.roundRect(fx - 46 - pad, 98 - pad, 92 + pad * 2, 29 + pad * 2, 12 + pad); };
      ctx.fillStyle = '#000'; ctx.globalAlpha = 0.5; slit(3); ctx.fill(); ctx.globalAlpha = 1;   // darkens the hem
      ctx.fillStyle = skin; slit(0); ctx.fill();
      ctx.save(); slit(0); ctx.clip();
      const g = ctx.createLinearGradient(0, 98, 0, 127);
      g.addColorStop(0, 'rgba(0,0,0,0.45)'); g.addColorStop(0.35, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.3)');
      ctx.fillStyle = g; ctx.fillRect(0, 98, W, 30);
      eye(-1); eye(1);
      ctx.strokeStyle = 'rgba(30,20,15,0.8)'; ctx.lineWidth = 3; ctx.lineCap = 'round';    // brows just under the hem
      for (const side of [-1, 1]) { ctx.beginPath(); ctx.moveTo(fx + side * 17, 101); ctx.lineTo(fx + side * 45, 100); ctx.stroke(); }
      ctx.restore();
      return;
    }

    // Skin with a little tonal variation and darker sides of the face.
    ctx.fillStyle = skin; ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(${R() < 0.5 ? '255,200,170' : '90,40,20'},${0.03 + R() * 0.04})`;
      ctx.beginPath(); ctx.ellipse(R() * W, R() * H, 20 + R() * 40, 14 + R() * 24, R() * 3, 0, TAU); ctx.fill();
    }
    const sides = ctx.createLinearGradient(fx - 150, 0, fx + 150, 0);
    sides.addColorStop(0, 'rgba(40,15,5,0.4)'); sides.addColorStop(0.3, 'rgba(40,15,5,0)'); sides.addColorStop(0.7, 'rgba(40,15,5,0)'); sides.addColorStop(1, 'rgba(40,15,5,0.4)');
    ctx.fillStyle = sides; ctx.fillRect(0, 0, W, H);

    // Hair: the crown, and the back and sides of the head (a cap or helmet covers most of it, but not all).
    ctx.fillStyle = hair;
    ctx.fillRect(0, 0, W, 78);
    ctx.fillRect(W * 0.45, 0, W * 0.55, 160);
    ctx.fillRect(0, 0, W * 0.07, 150);
    for (let i = 0; i < 300; i++) {
      ctx.strokeStyle = `rgba(${R() < 0.5 ? '0,0,0' : '255,235,210'},${0.1 + R() * 0.12})`; ctx.lineWidth = 1;
      const x = R() * W, y = R() * 150;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (R() - 0.5) * 6, y + 6 + R() * 8); ctx.stroke();
    }
    // Hairline, soft.
    const line = ctx.createLinearGradient(0, 70, 0, 92);
    line.addColorStop(0, 'rgba(0,0,0,0)'); line.addColorStop(1, 'rgba(0,0,0,0)');

    // Nose: soft shadow down both sides, nostrils.
    for (const side of [-1, 1]) {
      const g = ctx.createRadialGradient(fx + side * 11, 128, 0, fx + side * 11, 128, 16);
      g.addColorStop(0, 'rgba(70,30,15,0.32)'); g.addColorStop(1, 'rgba(70,30,15,0)');
      ctx.fillStyle = g; ctx.fillRect(fx + side * 11 - 16, 108, 32, 44);
      ctx.fillStyle = 'rgba(40,15,10,0.55)'; ctx.beginPath(); ctx.ellipse(fx + side * 5, 141, 2.6, 1.8, 0, 0, TAU); ctx.fill();
    }
    // Cheeks, and a faint flush.
    for (const side of [-1, 1]) {
      const g = ctx.createRadialGradient(fx + side * 40, 142, 0, fx + side * 40, 142, 24);
      g.addColorStop(0, 'rgba(200,90,80,0.18)'); g.addColorStop(1, 'rgba(200,90,80,0)');
      ctx.fillStyle = g; ctx.fillRect(fx + side * 40 - 24, 118, 48, 48);
    }

    // Camouflage face paint goes on before the eyes, so the eyes stay clear.
    if (cfg.face === 'paint') {
      const cols = ['#1b2113', '#3d4a2a', '#6b6a3c'];
      ctx.lineCap = 'round';
      for (let i = 0; i < 9; i++) {
        ctx.strokeStyle = cols[i % 3]; ctx.globalAlpha = 0.9; ctx.lineWidth = 9 + R() * 6;
        const side = i % 2 ? 1 : -1, x = fx + side * (22 + R() * 38), y = 82 + R() * 90;
        if (Math.abs(y - ey) < 14 && Math.abs(x - fx) < 50) continue;            // not across the eyes
        ctx.beginPath(); ctx.moveTo(x - side * 14, y - 12); ctx.lineTo(x + side * 14, y + 12); ctx.stroke();
      }
      ctx.strokeStyle = '#1b2113'; ctx.lineWidth = 8;                            // a dark bar over the nose bridge and forehead
      ctx.beginPath(); ctx.moveTo(fx, 80); ctx.lineTo(fx - 2, 100); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(fx - 3, 126); ctx.lineTo(fx + 4, 148); ctx.stroke();
      ctx.globalAlpha = 1;
    }

    eye(-1); eye(1);
    brows(hair);

    // Mouth.
    ctx.fillStyle = 'rgba(150,70,66,0.9)';
    ctx.beginPath(); ctx.ellipse(fx, 160, 14, 4.2, 0, 0, Math.PI); ctx.fill();       // lower lip
    ctx.beginPath(); ctx.ellipse(fx, 158.5, 14, 3.4, 0, Math.PI, TAU); ctx.fill();    // upper lip
    ctx.strokeStyle = 'rgba(50,15,15,0.9)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(fx - 14, 159); ctx.quadraticCurveTo(fx, 161.5, fx + 14, 159); ctx.stroke();

    // Stubble over the jaw, chin and upper lip.
    const dots = cfg.face === 'stubble' ? 1700 : 500;
    for (let i = 0; i < dots; i++) {
      const x = fx + (R() - 0.5) * 120, y = 140 + R() * 52;
      if (((x - fx) / 62) ** 2 + ((y - 170) / 34) ** 2 > 1 || (Math.abs(y - 160) < 6 && Math.abs(x - fx) < 15)) continue;
      ctx.fillStyle = `rgba(30,20,15,${cfg.face === 'stubble' ? 0.2 + R() * 0.2 : 0.12 + R() * 0.12})`;
      ctx.fillRect(x, y, 1.2, 1.2);
    }
  });
}
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- materials (shared per squad)

const cache = new Map();
function squadMaterials(squad) {
  if (cache.has(squad)) return cache.get(squad);
  const map = camoTexture(squad);
  const mats = {
    // A touch of self-lighting keeps dark camo readable against the sunset, without glowing.
    camo: new THREE.MeshStandardMaterial({ map, roughness: 1, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.09 }),
    gear: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, emissive: '#101010' }),
    lens: new THREE.MeshStandardMaterial({ color: '#1d2b3a', roughness: 0.12, metalness: 0.35 }),
    faces: new Map(),
  };
  cache.set(squad, mats);
  return mats;
}

// ---------------------------------------------------------------- geometry helpers

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

// Bake a transform into a geometry, so many can be merged.
function xf(geo, { pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1] } = {}) {
  geo.applyMatrix4(_m.compose(_p.set(...pos), _q.setFromEuler(_e.set(...rot)), _s.set(...scale)));
  return geo;
}

function tint(geo, hex) {
  const c = new THREE.Color(hex), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}

// A tapered cylinder hanging down from y = 0, elliptical if sx / sz differ. Texture scaled to a constant density.
function taper(rTop, rBottom, len, { sx = 1, sz = 1, seg = 16, density = 1.4, top = 0 } = {}) {
  const g = new THREE.CylinderGeometry(rTop, rBottom, len, seg, 1);
  const uv = g.attributes.uv, circ = Math.PI * (rTop + rBottom);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * circ * density, uv.getY(i) * len * density);
  g.translate(0, top - len / 2, 0);
  g.scale(sx, 1, sz);
  return g;
}

const ball = (rx, ry = rx, rz = rx, seg = 14) => new THREE.SphereGeometry(1, seg, Math.max(8, seg - 4)).scale(rx, ry, rz);
const rbox = (w, h, d, r = 0.008) => new RoundedBoxGeometry(w, h, d, 2, r);
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

// ---------------------------------------------------------------- the soldier

/**
 * Dress a skeleton as a squad member.
 * @param joints  { torso, head, arms, elbows, legs, knees }
 * @param o  squad: 'woodland' | 'desert' | 'urban'; seed: varies the face and skin; pack: wears a backpack
 * @returns { hit, decor, all, setVisible(bool) }
 */
export function dressSoldier(joints, { squad = 'woodland', seed = 1, pack = false } = {}) {
  const cfg = SQUAD[squad], mats = squadMaterials(squad), R = rng(seed * 31 + 5);
  const skin = SKIN[seed % SKIN.length], hair = HAIR[(seed >> 1) % HAIR.length];
  const hit = [], decor = [];
  const bag = new Map(); // "part|material" -> geometries

  const add = (part, geo, color, t, mat = 'gear') => {
    if (color) tint(xf(geo, t), color); else xf(geo, t);
    const key = `${part}|${mat}`;
    if (!bag.has(key)) bag.set(key, []);
    bag.get(key).push(geo.index ? geo.toNonIndexed() : geo);
  };
  const solid = (part, geo, material, extra = {}) => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    Object.assign(mesh.userData, extra);
    hit.push(mesh);
    return mesh;
  };

  const frames = {
    torso: joints.torso, head: joints.head,
    arm0: joints.arms[0], arm1: joints.arms[1], fore0: joints.elbows[0], fore1: joints.elbows[1],
    thigh0: joints.legs[0], thigh1: joints.legs[1], shin0: joints.knees[0], shin1: joints.knees[1],
  };
  const camo = mats.camo;

  // ---- hit meshes: tapered cylinders for limbs and trunk, a painted ellipsoid for the head
  frames.torso.add(solid('torso', taper(0.205, 0.168, 0.66, { sx: 1, sz: 0.6, seg: 20, top: 1.53 }), camo));

  const face = new THREE.MeshStandardMaterial({
    map: faceTexture(squad, seed, skin, hair), roughness: 0.85, emissive: '#ffffff', emissiveIntensity: 0.07,
  });
  face.emissiveMap = face.map;
  const headGeo = new THREE.SphereGeometry(1, 28, 20).scale(0.105, 0.128, 0.112).translate(0, 0.135, 0);
  frames.head.add(solid('head', headGeo, face, { zone: 'head' }));

  for (const i of [0, 1]) {
    frames[`arm${i}`].add(solid('arm', taper(0.052, 0.043, 0.31), camo));
    frames[`fore${i}`].add(solid('fore', taper(0.043, 0.034, 0.28), camo));
    frames[`thigh${i}`].add(solid('thigh', taper(0.086, 0.062, 0.43), camo));
    frames[`shin${i}`].add(solid('shin', taper(0.06, 0.04, 0.5), camo));
  }

  // ---- decoration, merged per body part and material
  const side = (i) => (i === 0 ? -1 : 1); // the soldier's right is -X
  const T = cfg;

  // Torso: neck, collar, pelvis, plate carrier, pouches, radio, belt, optional pack.
  add('torso', new THREE.CylinderGeometry(0.046, 0.05, 0.1, 12), skin, { pos: [0, 1.555, 0] });
  add('torso', new THREE.CylinderGeometry(0.066, 0.07, 0.035, 14), T.cloth2, { pos: [0, 1.52, 0], scale: [1, 1, 0.9] });
  add('torso', ball(0.178, 0.1, 0.115), T.cloth, { pos: [0, 0.9, 0] });                       // closes the hips
  add('torso', rbox(0.31, 0.33, 0.05, 0.014), T.vest, { pos: [0, 1.28, 0.125] });             // front plate
  add('torso', rbox(0.31, 0.33, 0.05, 0.014), T.vest, { pos: [0, 1.28, -0.125] });            // back plate
  add('torso', new THREE.CylinderGeometry(0.205, 0.2, 0.17, 20), T.vest, { pos: [0, 1.07, 0], scale: [1, 1, 0.62] }); // cummerbund
  for (const s of [-1, 1]) add('torso', rbox(0.07, 0.026, 0.27, 0.008), T.vest, { pos: [s * 0.105, 1.53, 0], rot: [0, 0, -s * 0.1] }); // shoulder straps
  for (const x of [-0.095, 0, 0.095]) {                                                         // magazine pouches, a mag showing in each
    add('torso', rbox(0.078, 0.115, 0.055, 0.01), T.pouch, { pos: [x, 1.12, 0.165] });
    add('torso', box(0.052, 0.035, 0.034), '#18181a', { pos: [x, 1.195, 0.168] });
    add('torso', box(0.078, 0.04, 0.012), T.vest, { pos: [x, 1.15, 0.196] });
  }
  add('torso', rbox(0.056, 0.13, 0.042, 0.008), '#161618', { pos: [0.115, 1.4, 0.16] });        // radio on the left chest
  add('torso', new THREE.CylinderGeometry(0.004, 0.004, 0.2, 6), '#101012', { pos: [0.128, 1.54, 0.155] }); // its antenna
  add('torso', box(0.02, 0.05, 0.012), '#101012', { pos: [0.1, 1.5, 0.15] });                  // push-to-talk
  add('torso', new THREE.CylinderGeometry(0.19, 0.19, 0.048, 22), '#17171a', { pos: [0, 0.945, 0], scale: [1, 1, 0.62] }); // belt
  add('torso', box(0.05, 0.04, 0.014), '#8a8d92', { pos: [0, 0.945, 0.122] });                 // buckle
  add('torso', rbox(0.05, 0.13, 0.085, 0.01), '#18181a', { pos: [-0.2, 0.86, 0.01] });         // holster
  add('torso', rbox(0.06, 0.1, 0.06, 0.01), T.pouch, { pos: [0.2, 0.875, 0.02] });             // utility pouch
  add('torso', rbox(0.18, 0.1, 0.06, 0.01), T.pouch, { pos: [0, 0.96, -0.15] });               // dump pouch
  if (pack) {
    add('torso', rbox(0.31, 0.4, 0.15, 0.035), T.pouch, { pos: [0, 1.27, -0.215] });           // assault pack
    add('torso', rbox(0.29, 0.09, 0.16, 0.03), T.vest, { pos: [0, 1.5, -0.215] });             // lid
    for (const s of [-1, 1]) add('torso', rbox(0.06, 0.22, 0.11, 0.015), T.vest, { pos: [s * 0.175, 1.2, -0.2] });
    add('torso', rbox(0.2, 0.05, 0.05, 0.01), '#1a1a1c', { pos: [0, 1.0, -0.27] });             // bedroll straps
  }

  // Head: ears, nose, headgear, goggles.
  const skinOrMask = cfg.face === 'balaclava' ? '#15161a' : skin;
  for (const s of [-1, 1]) {
    add('head', ball(0.012, 0.028, 0.02), skin, { pos: [s * 0.104, 0.125, -0.006] });          // ears
    if (cfg.head === 'helmet') add('head', box(0.008, 0.075, 0.012), '#101012', { pos: [s * 0.1, 0.07, 0.04], rot: [0, 0, s * 0.15] }); // chin strap
  }
  add('head', ball(0.013, 0.023, 0.021), skinOrMask, { pos: [0, 0.116, 0.108] });              // nose
  if (cfg.head === 'helmet') {
    add('head', new THREE.SphereGeometry(1, 28, 14, 0, TAU, 0, Math.PI * 0.5).scale(0.117, 0.128, 0.126), T.helmet, { pos: [0, 0.15, -0.01], rot: [-0.4, 0, 0] });
    for (const s of [-1, 1]) {                                                                  // accessory rails, with their slots
      add('head', box(0.011, 0.018, 0.08), '#1a1b1d', { pos: [s * 0.121, 0.17, 0.005] });
      for (let k = 0; k < 4; k++) add('head', box(0.014, 0.008, 0.008), '#26272a', { pos: [s * 0.123, 0.17, -0.03 + k * 0.022] });
    }
    add('head', box(0.05, 0.014, 0.045), '#1a1b1d', { pos: [0, 0.23, 0.12], rot: [0.5, 0, 0] });  // night-vision mount
    add('head', box(0.036, 0.034, 0.026), '#222326', { pos: [0, 0.212, 0.138] });
    if (cfg.goggles === 'up') {                                                                 // goggles pushed up the front
      add('head', rbox(0.112, 0.042, 0.028, 0.01), '#121214', { pos: [0, 0.226, 0.085], rot: [0.9, 0, 0] });
      add('head', rbox(0.1, 0.01, 0.06, 0.004), '#121214', { pos: [0, 0.2, 0.0], rot: [0, 0, 0], scale: [1, 1, 1.8] });
      for (const s of [-1, 1]) add('head', box(0.04, 0.028, 0.008), null, { pos: [s * 0.028, 0.232, 0.099], rot: [0.9, 0, 0] }, 'lens');
    }
  } else {                                                                                      // a patrol cap
    add('head', new THREE.SphereGeometry(1, 24, 12, 0, TAU, 0, Math.PI * 0.5).scale(0.108, 0.085, 0.118), T.helmet, { pos: [0, 0.195, -0.006], rot: [-0.12, 0, 0] });
    add('head', ball(0.064, 0.01, 0.058), T.helmet, { pos: [0, 0.196, 0.112], rot: [0.12, 0, 0] });  // brim
    add('head', rbox(0.04, 0.026, 0.006, 0.002), T.cloth2, { pos: [0, 0.215, 0.112] });            // badge
  }
  if (cfg.goggles === 'on') {                                                                   // ballistic goggles over the eyes
    add('head', new THREE.TorusGeometry(0.114, 0.0085, 6, 28).rotateX(Math.PI / 2), '#17171a', { pos: [0, 0.162, 0], scale: [0.95, 1, 1.01] });
    add('head', rbox(0.108, 0.042, 0.02, 0.008), '#17171a', { pos: [0, 0.158, 0.118] });
    for (const s of [-1, 1]) add('head', box(0.042, 0.028, 0.01), null, { pos: [s * 0.028, 0.158, 0.13] }, 'lens');
  }

  // Upper arms: shoulder cap, and a red armband on the right so hostiles still read as hostile.
  for (const i of [0, 1]) {
    add(`arm${i}`, ball(0.056), T.cloth, { pos: [0, 0, 0] });
    add(`arm${i}`, rbox(0.045, 0.05, 0.07, 0.01), T.pouch, { pos: [side(i) * 0.05, -0.02, 0], rot: [0, 0, 0] }); // shoulder pad
  }
  add('arm0', new THREE.CylinderGeometry(0.057, 0.055, 0.07, 14, 1, true), '#a8261c', { pos: [0, -0.13, 0] });

  // Forearms: elbow, glove cuff, gloved fist with a hard knuckle guard and thumb.
  for (const i of [0, 1]) {
    const f = `fore${i}`, s = side(i);
    add(f, ball(0.046), T.cloth, { pos: [0, 0, 0] });
    add(f, new THREE.CylinderGeometry(0.041, 0.043, 0.06, 12), T.glove, { pos: [0, -0.265, 0] });
    add(f, ball(0.037, 0.05, 0.045), T.glove, { pos: [0, -0.325, 0.006] });
    add(f, rbox(0.052, 0.014, 0.024, 0.005), '#2c2d30', { pos: [0, -0.292, 0.03] });
    add(f, ball(0.014, 0.032, 0.017), T.glove, { pos: [-s * 0.03, -0.31, 0.028], rot: [0, 0, -s * 0.3] });
  }

  // Thighs: hip, cargo pocket, and a drop-leg holster on the right.
  for (const i of [0, 1]) {
    const t = `thigh${i}`, s = side(i);
    add(t, ball(0.09), T.cloth, { pos: [0, 0, 0] });
    add(t, rbox(0.036, 0.13, 0.11, 0.012), T.cloth2, { pos: [s * 0.083, -0.2, 0.012] });
    add(t, box(0.038, 0.02, 0.112), T.cloth, { pos: [s * 0.084, -0.145, 0.012] });
  }
  add('thigh0', rbox(0.03, 0.16, 0.07, 0.01), '#18181a', { pos: [-0.085, -0.22, 0.045] });

  // Shins: knee, knee pad with straps, blousing, boots with soles and heel.
  for (const i of [0, 1]) {
    const s = `shin${i}`;
    add(s, ball(0.064), T.cloth, { pos: [0, 0, 0] });
    add(s, rbox(0.1, 0.125, 0.06, 0.022), T.pad, { pos: [0, -0.012, 0.055] });
    for (const y of [-0.04, 0.02]) add(s, box(0.108, 0.012, 0.014), '#101012', { pos: [0, y, 0.044] });
    add(s, new THREE.CylinderGeometry(0.058, 0.056, 0.06, 14), T.cloth, { pos: [0, -0.31, 0] });
    add(s, new THREE.CylinderGeometry(0.054, 0.05, 0.2, 14), T.boots, { pos: [0, -0.395, 0] });    // boot shaft
    add(s, rbox(0.096, 0.07, 0.27, 0.016), T.boots, { pos: [0, -0.455, 0.055] });                    // foot
    add(s, ball(0.047, 0.034, 0.05), T.boots, { pos: [0, -0.468, 0.176] });                          // toe
    add(s, rbox(0.1, 0.024, 0.288, 0.01), '#121214', { pos: [0, -0.488, 0.055] });                   // sole
    add(s, rbox(0.096, 0.02, 0.07, 0.006), '#0a0a0c', { pos: [0, -0.472, -0.07] });                  // heel
    for (const z of [0.03, 0.06, 0.09]) add(s, box(0.04, 0.006, 0.012), '#8e8a80', { pos: [0, -0.425 - (z - 0.03) * 0.35, z + 0.03], rot: [-0.5, 0, 0] }); // laces
  }

  // ---- merge each bucket into one mesh and hang it on its joint
  for (const [key, list] of bag) {
    const [part, material] = key.split('|');
    for (const g of list) { // merging needs identical attributes
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
      if (!g.attributes.color) tint(g, '#ffffff');
    }
    const mesh = new THREE.Mesh(mergeGeometries(list), mats[material]);
    mesh.name = `${squad}-${part}-${material}`;
    frames[part].add(mesh);
    decor.push(mesh);
  }

  const all = [...hit, ...decor];
  return {
    hit, decor, all, squad, face,
    setVisible(v) { for (const m of all) m.visible = v; },
  };
}

// ---------------------------------------------------------------- a stand-alone skeleton, for previews

export function createJoints() {
  const { shoulder, hip, neck, knee, elbow } = SKELETON;
  const body = new THREE.Group(), torso = new THREE.Group(), head = new THREE.Group();
  body.add(torso);
  head.position.set(0, neck, 0);
  torso.add(head);
  const arms = [-1, 1].map(s => { const j = new THREE.Group(); j.position.set(s * shoulder[0], shoulder[1], 0); torso.add(j); return j; });
  const elbows = arms.map(a => { const j = new THREE.Group(); j.position.set(0, -elbow, 0); a.add(j); return j; });
  const legs = [-1, 1].map(s => { const j = new THREE.Group(); j.position.set(s * hip[0], hip[1], 0); body.add(j); return j; });
  const knees = legs.map(l => { const j = new THREE.Group(); j.position.set(0, knee - hip[1], 0); l.add(j); return j; });
  return { body, torso, head, arms, elbows, legs, knees };
}
