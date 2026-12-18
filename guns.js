// Outpost weapon models, built from side profiles instead of boxes.
//
//   import { initMaterials } from './materials.js';
//   import { buildPistol, buildRifle, buildShotgun, buildSniper, buildKnife } from './guns.js';
//   initMaterials(renderer);
//   const gun = buildRifle();
//
// Frame: the barrel points down -Z, +Y is up, X is the gun's right. Units are metres. Each gun is a Group
// centred on its axis (X = 0) with the origin near the trigger.
//
// gun.userData:
//   muzzle        Vector3   where the bullet leaves (gun space). The knife's is its tip.
//   ejectionPort  Vector3   where spent brass comes out (null for the knife)
//   ejectionDir   Vector3   a direction to throw it
//   grip, support Vector3   where the firing hand and the supporting hand belong
//   parts         { slide, magazine, pump, bolt, stock }  the animated pieces that exist on this gun
//   travel        the same keys -> Vector3: how far each part moves from rest at full stroke
//
// Move a part with poseGunPart(gun, 'slide', t) (t = 0 at rest, 1 at full stroke), or by hand: every part
// carries userData.home, its rest position.

import * as THREE from 'three';
import { getMaterial } from './materials.js';

// ---------------------------------------------------------------- profile helper

/**
 * Turn a gun's side profile into a solid.
 * @param {Array<[number, number]>} points  [forward, up] in metres, forward is toward the muzzle.
 *        Any winding order, no repeated closing point.
 * @param {object} o
 *        width  thickness across the gun (X), default 30 mm
 *        bevel  edge bevel, default 2 mm. The silhouette stays exactly on `points`; the bevel rounds the faces in.
 *        holes  more [forward, up] loops to cut out (trigger guards)
 *        uv     texture coordinates per metre; the material library's tiles are sized for about 6
 */
export function profileGeometry(points, { width = 0.03, bevel = 0.002, holes = [], uv = 6 } = {}) {
  const V2 = ([f, u]) => new THREE.Vector2(f, u);
  const shape = new THREE.Shape(points.map(V2));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map(V2)));
  bevel = Math.min(bevel, width * 0.4);
  const depth = width - 2 * bevel;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,   // so the outermost outline is the one you drew
    bevelSegments: 2,
    curveSegments: 1,
  });
  geo.translate(0, 0, -depth / 2);   // centre across the width
  geo.rotateY(Math.PI / 2);          // shape +X (forward) -> -Z, extrusion -> X
  const t = geo.attributes.uv;
  for (let i = 0; i < t.count; i++) t.setXY(i, t.getX(i) * uv, t.getY(i) * uv);
  return geo;
}

// ---------------------------------------------------------------- small builders

const DENSITY = { gunmetal: 6, steel: 6, brass: 6, polymer: 6, wood: 2, rubber: 3, leather: 2.5, glass: 1, sightGlass: 1 };
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

const locals = {};
const local = (name) => locals[name] ??= ({
  dot: () => new THREE.MeshStandardMaterial({ color: '#f1f1e6', emissive: '#a9ad96', emissiveIntensity: 0.6, roughness: 0.4 }),
  shell: () => new THREE.MeshStandardMaterial({ color: '#a8231c', roughness: 0.55 }),
  red: () => new THREE.MeshBasicMaterial({ color: '#ff2a18', toneMapped: false }),
}[name])();

const mat = (m) => (typeof m === 'string' ? (DENSITY[m] ? getMaterial(m) : local(m)) : m);
const density = (m) => DENSITY[m] ?? 6;

function mesh(geo, m, name = '') {
  const o = new THREE.Mesh(geo, mat(m));
  o.name = name;
  return o;
}

// A mesh from a side profile, with texture coordinates sized to its material.
function prof(points, m, o = {}) {
  return mesh(profileGeometry(points, { uv: density(m), ...o }), m, o.name);
}

// A box whose texture runs along the gun on every face and keeps a constant scale.
function box(w, h, d, m, x = 0, y = 0, z = 0) {
  const g = new THREE.BoxGeometry(w, h, d), uv = density(m), t = g.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let face = 0; face < 6; face++) {
    const [a, b] = dims[face];
    for (let k = 0; k < 4; k++) {
      const i = face * 4 + k, u = t.getX(i), v = t.getY(i);
      if (face === 2 || face === 3) t.setXY(i, v * b * uv, u * a * uv);
      else t.setXY(i, u * a * uv, v * b * uv);
    }
  }
  const o = mesh(g, m);
  o.position.set(x, y, z);
  return o;
}

// A cylinder along Z, centred, radius r0 at the rear and r1 at the front.
function cyl(r0, r1, len, m, seg = 24, open = false) {
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, open);
  g.rotateX(-Math.PI / 2);
  const uv = density(m), t = g.attributes.uv, circ = Math.PI * (r0 + r1);
  for (let i = 0; i < t.count; i++) t.setXY(i, t.getY(i) * len * uv, t.getX(i) * circ * uv);
  return mesh(g, m);
}

// A cylinder lying along the barrel between two forward positions, at height u and sideways x.
function cylF(r0, r1, f0, f1, u, m, x = 0, seg = 24) {
  const o = cyl(r0, r1, f1 - f0, m, seg);
  o.position.set(x, u, -(f0 + f1) / 2);
  return o;
}

// A rod between two points (gun space).
function rod(a, b, r, m) {
  const d = new THREE.Vector3().subVectors(b, a), o = cyl(r, r, d.length(), m, 12);
  o.quaternion.setFromUnitVectors(V3(0, 0, 1), d.clone().normalize());
  o.position.copy(a).addScaledVector(d, 0.5);
  return o;
}

// Place something by [forward, up, sideways].
function at(o, f, u, x = 0) {
  o.position.set(x, u, -f);
  return o;
}

// A flat disc facing the shooter (+Z) or away from them (-Z, front = true).
function disc(r, m, front = false) {
  const g = new THREE.CircleGeometry(r, 28);
  if (front) g.rotateY(Math.PI);
  return mesh(g, m);
}

// A strip of constant thickness along a curved centre line: returns a closed [forward, up] polygon.
function ribbon(path, thick) {
  const left = [], right = [];
  path.forEach((p, i) => {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
    const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty);
    const nx = -ty / l, ny = tx / l;
    left.push([p[0] + nx * thick / 2, p[1] + ny * thick / 2]);
    right.push([p[0] - nx * thick / 2, p[1] - ny * thick / 2]);
  });
  return [...left, ...right.reverse()];
}

const bezier = (p0, p1, p2, n) => Array.from({ length: n + 1 }, (_, i) => {
  const t = i / n, a = (1 - t) ** 2, b = 2 * (1 - t) * t, c = t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]];
});

// Dark inset slots (serrations, vents, ports): thin boxes that sit a hair proud of the surface on both sides.
function slots(parent, list, halfWidth, { m = 'rubber', both = true, tilt = 0 } = {}) {
  for (const [f, u, len, h] of list) {
    for (const side of both ? [-1, 1] : [1]) {
      const o = box(0.0007, h, len, m);
      at(o, f, u, side * (halfWidth + 0.0001));
      o.rotation.x = tilt;
      parent.add(o);
    }
  }
}

// Wrap up a gun: the parts that animate remember where they rest.
function finish(group, id, data) {
  const parts = data.parts ?? {};
  for (const p of Object.values(parts)) p.userData.home = p.position.clone();
  group.name = id;
  group.userData = { id, ejectionDir: V3(0.8, 0.5, 0.35).normalize(), parts, travel: {}, ...data };
  return group;
}

/** Move an animated part: t = 0 at rest, 1 at the end of its stroke. */
export function poseGunPart(gun, name, t) {
  const p = gun.userData.parts[name];
  if (p) p.position.copy(p.userData.home).addScaledVector(gun.userData.travel[name], t);
}

const part = (name, ...children) => {
  const g = new THREE.Group();
  g.name = name;
  g.add(...children);
  return g;
};

// ================================================================ PISTOL

export function buildPistol() {
  const g = new THREE.Group();

  // Slide: gunmetal, with serrations, an ejection port, a muzzle opening and three-dot sights.
  const slideBody = prof(
    [[-0.085, 0.003], [-0.085, 0.030], [-0.078, 0.035], [0.108, 0.035], [0.118, 0.031], [0.118, 0.003]],
    'gunmetal', { width: 0.026, name: 'slide' });
  const slide = part('slide', slideBody);
  slots(slide, Array.from({ length: 7 }, (_, i) => [-0.071 + i * 0.0048, 0.019, 0.0014, 0.021]), 0.013);
  const port = box(0.0008, 0.015, 0.032, 'rubber'); at(port, 0.015, 0.0265, 0.0134); slide.add(port);
  const muzzleHole = disc(0.0046, 'rubber', true); at(muzzleHole, 0.1182, 0.019); slide.add(muzzleHole);
  // Front sight, then a rear sight made of two posts either side of the notch.
  slide.add(at(box(0.0035, 0.007, 0.008, 'steel'), 0.1005, 0.0385));
  const fd = cyl(0.0017, 0.0017, 0.0006, 'dot', 14); at(fd, 0.0963, 0.0385); slide.add(fd);
  for (const s of [-1, 1]) {
    slide.add(at(box(0.0055, 0.006, 0.008, 'steel'), -0.072, 0.0385, s * 0.0052));
    const d = cyl(0.0014, 0.0014, 0.0006, 'dot', 14); at(d, -0.0763, 0.0385, s * 0.0052); slide.add(d);
  }
  g.add(slide);

  // Frame, trigger guard, trigger.
  g.add(prof(
    [[-0.080, 0.004], [0.092, 0.004], [0.092, -0.013], [0.040, -0.013], [0.004, -0.013], [-0.036, -0.122],
     [-0.098, -0.122], [-0.062, -0.020], [-0.068, -0.010], [-0.080, -0.004]],
    'polymer', { width: 0.030, name: 'frame' }));
  g.add(prof(
    [[0.046, -0.010], [0.046, -0.032], [0.036, -0.046], [0.008, -0.047], [0.000, -0.030], [0.000, -0.012]],
    'polymer', { width: 0.022, name: 'guard',
      holes: [[[0.040, -0.016], [0.040, -0.031], [0.033, -0.040], [0.011, -0.041], [0.006, -0.030], [0.006, -0.016]]] }));
  g.add(prof([[0.016, -0.012], [0.025, -0.012], [0.021, -0.036], [0.016, -0.036]], 'steel', { width: 0.008, bevel: 0.001, name: 'trigger' }));

  // Magazine: a separate piece that sits in the grip and drops out the bottom.
  const mag = part('magazine',
    prof([[0.000, -0.016], [-0.034, -0.1215], [-0.091, -0.1215], [-0.058, -0.016]], 'gunmetal', { width: 0.020, name: 'magBody' }),
    prof([[-0.028, -0.1225], [-0.0995, -0.1225], [-0.0995, -0.1335], [-0.028, -0.1335]], 'polymer', { width: 0.030, bevel: 0.0015, name: 'baseplate' }));
  g.add(mag);

  return finish(g, 'pistol', {
    muzzle: V3(0, 0.019, -0.119),
    ejectionPort: V3(0.0136, 0.0265, -0.015),
    grip: V3(0, -0.07, 0.048),
    support: V3(0, -0.08, 0.04),
    // fist: where a hand wraps the grip (centre of the four fingers, tilt of the grip, its width and front-to-back depth).
    // cup: the support hand. `at` is its rest position, `magGrip` where it takes hold of the magazine's base.
    fist: { at: V3(0, -0.08, 0.052), rotX: -0.353, width: 0.030, depth: 0.060 },
    cup: { at: V3(0, -0.55, 0.264), half: 0.015, magGrip: V3(0, -0.129, 0.064), hidden: true },
    parts: { slide, magazine: mag },
    travel: { slide: V3(0, 0, 0.045), magazine: V3(0, -0.14, 0) },
  });
}

// ================================================================ ASSAULT RIFLE

function railPoints(f0, f1, base = 0.054, top = 0.0575, tooth = 0.0058, slot = 0.0044) {
  const pts = [[f0, base - 0.004]], pitch = tooth + slot;
  let f = f0;
  while (f + pitch <= f1) {
    pts.push([f, base], [f, top], [f + tooth, top], [f + tooth, base]);
    f += pitch;
  }
  pts.push([f1, base], [f1, base - 0.004]);
  return pts;
}

export function buildRifle() {
  const g = new THREE.Group();
  const AX = 0.026; // bore height

  // Upper and lower receivers.
  const upper = prof([[-0.105, 0.002], [-0.105, 0.046], [-0.095, 0.052], [0.125, 0.052], [0.125, 0.002]], 'gunmetal', { width: 0.034, name: 'upper' });
  g.add(upper);
  const lowerPts = [[-0.105, 0.002], [0.125, 0.002], [0.125, -0.026], [0.097, -0.028], [0.097, -0.068], [0.047, -0.068], [0.049, -0.030], [-0.105, -0.030]];
  g.add(prof(lowerPts, 'gunmetal', { width: 0.034, name: 'lower' }));
  const port = box(0.0008, 0.019, 0.046, 'rubber'); at(port, 0.012, 0.034, 0.0172); g.add(port);
  g.add(at(box(0.0008, 0.006, 0.02, 'steel'), -0.02, 0.012, 0.0172)); // selector / ejection hardware accent
  g.add(prof([[-0.118, 0.044], [-0.118, 0.056], [-0.098, 0.056], [-0.098, 0.044]], 'gunmetal', { width: 0.024, bevel: 0.0015, name: 'chargingHandle' }));

  // Pistol grip, trigger guard, trigger.
  g.add(prof([[-0.034, -0.030], [0.004, -0.030], [-0.014, -0.128], [-0.054, -0.128]], 'polymer', { width: 0.032, name: 'pistolGrip' }));
  g.add(prof(
    [[0.050, -0.026], [0.050, -0.046], [0.040, -0.060], [0.012, -0.060], [0.004, -0.050], [0.004, -0.026]],
    'gunmetal', { width: 0.014, name: 'guard',
      holes: [[[0.044, -0.031], [0.044, -0.045], [0.037, -0.054], [0.015, -0.054], [0.010, -0.046], [0.010, -0.031]]] }));
  g.add(prof([[0.022, -0.028], [0.030, -0.028], [0.027, -0.050], [0.022, -0.050]], 'steel', { width: 0.008, bevel: 0.001, name: 'trigger' }));

  // Curved magazine.
  const magPath = bezier([0.072, -0.040], [0.074, -0.115], [0.108, -0.190], 14);
  const mag = part('magazine',
    prof(ribbon(magPath, 0.026), 'gunmetal', { width: 0.022, bevel: 0.0015, name: 'magBody' }));
  g.add(mag);

  // Handguard with vents, rail along the top.
  const hg = prof([[0.115, 0.000], [0.115, 0.048], [0.418, 0.048], [0.424, 0.042], [0.424, 0.004], [0.418, 0.000]], 'polymer', { width: 0.050, name: 'handguard' });
  g.add(hg);
  slots(g, Array.from({ length: 7 }, (_, i) => [0.150 + i * 0.037, 0.024, 0.021, 0.011]), 0.025);
  g.add(prof(railPoints(-0.100, 0.420), 'gunmetal', { width: 0.021, bevel: 0.0008, name: 'rail' }));

  // Barrel, front sight, flash hider (six prongs round a dark core).
  g.add(cylF(0.0078, 0.0078, 0.424, 0.508, AX, 'gunmetal', 0, 18));
  g.add(prof([[0.402, 0.054], [0.418, 0.054], [0.415, 0.088], [0.405, 0.088]], 'gunmetal', { width: 0.007, bevel: 0.001, name: 'frontSight' }));
  g.add(cylF(0.0105, 0.0105, 0.508, 0.521, AX, 'gunmetal', 0, 20));
  g.add(cylF(0.0066, 0.0066, 0.521, 0.560, AX, 'rubber', 0, 12));
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2, prong = box(0.0042, 0.0075, 0.040, 'gunmetal');
    prong.position.set(Math.cos(a) * 0.0075, AX + Math.sin(a) * 0.0075, -0.5405);
    prong.rotation.z = a - Math.PI / 2; // local Y points outward
    g.add(prong);
  }
  g.add(cylF(0.0105, 0.0105, 0.560, 0.572, AX, 'gunmetal', 0, 20));

  // Red dot sight: an open box with a tinted glass plane across the front window.
  const dot = new THREE.Group();
  dot.name = 'redDot';
  const fS = 0.020, bottom = 0.0575, wallH = 0.026, base = 0.014;
  dot.add(at(box(0.030, base, 0.058, 'polymer'), fS, bottom + base / 2));
  const wy = bottom + base + wallH / 2;
  for (const s of [-1, 1]) dot.add(at(box(0.004, wallH, 0.058, 'polymer'), fS, wy, s * 0.017));
  dot.add(at(box(0.038, 0.005, 0.058, 'polymer'), fS, bottom + base + wallH + 0.0025));
  const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.030, wallH), getMaterial('sightGlass'));
  lens.name = 'redDotGlass';
  lens.material.side = THREE.DoubleSide;
  at(lens, fS + 0.026, wy);
  lens.rotation.x = -0.12;
  dot.add(lens);
  const pip = new THREE.Mesh(new THREE.CircleGeometry(0.0013, 12), local('red'));
  at(pip, fS + 0.0255, wy + 0.001); pip.rotation.x = -0.12; pip.position.z += 0.0005;
  dot.add(pip);
  g.add(dot);

  // Collapsible stock: a buffer tube with a sliding body and rubber pad.
  g.add(cylF(0.0125, 0.0125, -0.330, -0.105, 0.022, 'gunmetal', 0, 20));
  const stock = part('stock',
    prof([[-0.150, 0.042], [-0.282, 0.050], [-0.296, 0.040], [-0.296, -0.062], [-0.284, -0.076], [-0.230, -0.040], [-0.150, -0.018]], 'polymer', { width: 0.036, name: 'stockBody' }),
    prof([[-0.295, 0.045], [-0.304, 0.042], [-0.304, -0.066], [-0.295, -0.079]], 'rubber', { width: 0.037, bevel: 0.0015, name: 'buttpad' }));
  g.add(stock);

  return finish(g, 'rifle', {
    muzzle: V3(0, AX, -0.572),
    ejectionPort: V3(0.0172, 0.034, -0.012),
    grip: V3(0, -0.08, 0.034),
    support: V3(0, 0.0, -0.27),
    fist: { at: V3(0, -0.085, 0.0247), rotX: -0.18, width: 0.032, depth: 0.039 },
    cup: { at: V3(0, 0.0, -0.265), half: 0.025, magGrip: V3(0, -0.192, -0.108) },
    parts: { magazine: mag, stock },
    travel: { magazine: V3(0, -0.12, 0), stock: V3(0, 0, 0.07) },
  });
}

// ================================================================ PUMP SHOTGUN

export function buildShotgun() {
  const g = new THREE.Group();
  const AX = 0.032;

  g.add(prof(
    [[-0.065, 0.038], [-0.050, 0.046], [0.118, 0.046], [0.135, 0.040], [0.135, -0.030], [-0.010, -0.030], [-0.065, -0.012]],
    'gunmetal', { width: 0.036, name: 'receiver' }));
  const port = box(0.0008, 0.018, 0.058, 'rubber'); at(port, 0.062, 0.026, 0.0184); g.add(port);

  // Barrel with a bead sight, tube magazine under it.
  g.add(cylF(0.0105, 0.0098, 0.135, 0.700, AX, 'gunmetal', 0, 22));
  g.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.0026, 10, 8), mat('steel')), 0.694, AX + 0.0108));
  g.add(cylF(0.0095, 0.0095, 0.135, 0.560, 0.0105, 'gunmetal', 0, 20));
  g.add(cylF(0.0106, 0.0106, 0.560, 0.576, 0.0105, 'gunmetal', 0, 20));
  g.add(at(box(0.012, 0.030, 0.014, 'gunmetal'), 0.566, 0.0215));

  // Pump: a grooved wooden forearm on a sleeve around the magazine tube.
  const grooves = [];
  for (let i = 0; i < 8; i++) { const f = 0.378 - i * 0.021; grooves.push([f, -0.030], [f - 0.0070, -0.030], [f - 0.0078, -0.0262], [f - 0.0128, -0.0262], [f - 0.0136, -0.030]); }
  const forearm = prof(
    [[0.200, 0.020], [0.386, 0.020], [0.394, 0.012], [0.394, -0.022], [0.386, -0.030], ...grooves, [0.200, -0.030], [0.192, -0.022], [0.192, 0.012]].filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]),
    'wood', { width: 0.044, bevel: 0.001, name: 'forearm' });
  const pump = part('pump', forearm,
    cylF(0.0128, 0.0128, 0.150, 0.215, 0.0105, 'gunmetal', 0, 20),
    at(box(0.006, 0.006, 0.060, 'gunmetal'), 0.150, 0.0105, 0.0145));
  g.add(pump);

  // Stock with a pistol-grip wrist, rubber pad, trigger guard.
  g.add(prof(
    [[-0.062, 0.036], [-0.180, 0.030], [-0.318, 0.044], [-0.332, 0.044], [-0.338, -0.082], [-0.250, -0.060], [-0.170, -0.030],
     [-0.125, -0.030], [-0.118, -0.088], [-0.082, -0.088], [-0.060, -0.030]],
    'wood', { width: 0.036, name: 'stock' }));
  g.add(prof([[-0.332, 0.045], [-0.343, 0.045], [-0.349, -0.084], [-0.338, -0.084]], 'rubber', { width: 0.038, bevel: 0.0015, name: 'buttpad' }));
  g.add(prof(
    [[-0.030, -0.028], [-0.030, -0.052], [-0.018, -0.062], [0.040, -0.062], [0.052, -0.048], [0.052, -0.028]],
    'gunmetal', { width: 0.012, name: 'guard',
      holes: [[[-0.022, -0.034], [-0.022, -0.050], [-0.015, -0.055], [0.036, -0.055], [0.045, -0.046], [0.045, -0.034]]] }));
  g.add(prof([[0.010, -0.030], [0.018, -0.030], [0.014, -0.050], [0.009, -0.050]], 'steel', { width: 0.008, bevel: 0.001, name: 'trigger' }));

  // Side saddle: six shells across a plate on the left of the receiver, brass heads out.
  g.add(at(box(0.003, 0.034, 0.124, 'gunmetal'), 0.064, 0.006, -0.0195));
  for (let i = 0; i < 6; i++) {
    const shell = new THREE.Group();
    shell.name = 'shell';
    const hull = cyl(0.0098, 0.0098, 0.046, 'shell', 14), head = cyl(0.0102, 0.0102, 0.014, 'brass', 14), rim = cyl(0.0108, 0.0108, 0.002, 'brass', 14);
    head.position.z = 0.030; rim.position.z = 0.038; // along local Z; turned to run sideways below
    shell.add(hull, head, rim);
    shell.rotation.y = -Math.PI / 2;         // local +Z -> -X: brass heads at the outer, left end
    at(shell, 0.014 + i * 0.0205, 0.007, -0.0455);
    g.add(shell);
  }

  return finish(g, 'shotgun', {
    muzzle: V3(0, AX, -0.700),
    ejectionPort: V3(0.0185, 0.026, -0.062),
    grip: V3(0, -0.055, 0.092),
    support: V3(0, -0.01, -0.29),
    fist: { at: V3(0, -0.062, 0.0963), rotX: -0.13, width: 0.036, depth: 0.050 },
    cup: { at: V3(0, -0.030, -0.29), half: 0.022, saddle: V3(-0.040, 0.004, -0.066), port: V3(0, -0.050, -0.06) },
    parts: { pump },
    travel: { pump: V3(0, 0, 0.09) },
  });
}

// ================================================================ BOLT-ACTION SNIPER

export function buildSniper() {
  const g = new THREE.Group();
  const AX = 0.038;

  // Chassis: forend, grip and butt in one profile.
  g.add(prof(
    [[0.360, 0.014], [0.360, -0.030], [0.200, -0.034], [0.090, -0.038], [-0.010, -0.040], [-0.025, -0.045], [-0.048, -0.132],
     [-0.100, -0.132], [-0.090, -0.050], [-0.160, -0.040], [-0.250, -0.045], [-0.322, -0.082], [-0.340, -0.082], [-0.345, 0.050],
     [-0.320, 0.052], [-0.190, 0.050], [-0.110, 0.026], [-0.060, 0.018]],
    'polymer', { width: 0.040, name: 'chassis' }));
  g.add(prof([[-0.338, 0.052], [-0.352, 0.050], [-0.357, -0.080], [-0.340, -0.084]], 'rubber', { width: 0.042, bevel: 0.0015, name: 'buttpad' }));

  // Receiver, barrel, muzzle brake.
  g.add(cylF(0.0185, 0.0185, -0.060, 0.150, AX, 'gunmetal', 0, 28));
  const port = box(0.0008, 0.014, 0.060, 'rubber'); at(port, 0.045, 0.041, 0.0186); g.add(port);
  g.add(cylF(0.0125, 0.0095, 0.150, 0.780, AX, 'gunmetal', 0, 24));
  g.add(cylF(0.0155, 0.0155, 0.150, 0.172, AX, 'gunmetal', 0, 24));
  g.add(cylF(0.0155, 0.0155, 0.780, 0.850, AX, 'steel', 0, 24));
  for (const f of [0.804, 0.822, 0.840]) g.add(at(box(0.0314, 0.012, 0.005, 'rubber'), f, AX));
  g.add(cylF(0.0058, 0.0058, 0.849, 0.8505, AX, 'rubber', 0, 12));

  // Bolt group: body, handle arm and knob move together.
  const handleA = V3(0.011, AX - 0.002, 0.045), handleB = V3(0.046, AX - 0.022, 0.045);
  const bolt = part('bolt',
    cylF(0.0105, 0.0105, -0.060, 0.120, AX, 'steel', 0, 20),
    cylF(0.0105, 0.0105, -0.115, -0.060, AX, 'steel', 0, 20),
    cylF(0.0125, 0.0125, -0.130, -0.115, AX, 'gunmetal', 0, 20),
    rod(handleA, handleB, 0.0042, 'steel'));
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.0112, 16, 12), mat('rubber'));
  knob.position.copy(handleB);
  bolt.add(knob);
  bolt.children.forEach((c) => { c.position.y -= AX; }); // the bolt group's origin sits on the bore axis, so it can turn there
  bolt.position.y = AX;
  g.add(bolt);

  // Scope: tube, bells, lens discs, turrets, rings.
  const SU = 0.082;
  g.add(cylF(0.0165, 0.0165, -0.085, 0.190, SU, 'gunmetal', 0, 28));
  g.add(cylF(0.0165, 0.0255, 0.190, 0.215, SU, 'gunmetal', 0, 28));
  g.add(cylF(0.0255, 0.0255, 0.215, 0.290, SU, 'gunmetal', 0, 28));
  g.add(cylF(0.0165, 0.0215, -0.105, -0.085, SU, 'gunmetal', 0, 28));
  g.add(cylF(0.0215, 0.0215, -0.125, -0.105, SU, 'rubber', 0, 28));
  const obj = disc(0.0235, 'glass', true); at(obj, 0.2905, SU); g.add(obj);
  const objDark = disc(0.0240, 'rubber', true); at(objDark, 0.2885, SU); g.add(objDark);
  const ocu = disc(0.0185, 'glass'); at(ocu, -0.1252, SU); g.add(ocu);
  const ocuDark = disc(0.0195, 'rubber'); at(ocuDark, -0.1232, SU); g.add(ocuDark);
  const elev = cyl(0.0105, 0.0105, 0.026, 'gunmetal', 20); elev.rotation.x = Math.PI / 2; at(elev, 0.050, SU + 0.0165 + 0.012); g.add(elev);
  const elevCap = cyl(0.0095, 0.0095, 0.006, 'steel', 20); elevCap.rotation.x = Math.PI / 2; at(elevCap, 0.050, SU + 0.0165 + 0.027); g.add(elevCap);
  const wind = cyl(0.0105, 0.0105, 0.026, 'gunmetal', 20); wind.rotation.y = Math.PI / 2; at(wind, 0.050, SU, 0.0165 + 0.012); g.add(wind);
  const windCap = cyl(0.0095, 0.0095, 0.006, 'steel', 20); windCap.rotation.y = Math.PI / 2; at(windCap, 0.050, SU, 0.0165 + 0.027); g.add(windCap);
  const par = cyl(0.0085, 0.0085, 0.020, 'gunmetal', 18); par.rotation.y = Math.PI / 2; at(par, 0.150, SU, -(0.0165 + 0.010)); g.add(par);
  for (const f of [-0.010, 0.110]) {
    g.add(cylF(0.0182, 0.0182, f - 0.008, f + 0.008, SU, 'steel', 0, 28));
    g.add(at(box(0.020, 0.0165, 0.016, 'steel'), f, 0.0565 + 0.0082));
  }

  // Detachable box magazine, trigger guard and trigger.
  const mag = part('magazine', prof([[0.030, -0.036], [0.030, -0.100], [0.095, -0.100], [0.095, -0.036]], 'polymer', { width: 0.030, name: 'magBody' }));
  g.add(mag);
  g.add(prof(
    [[0.032, -0.036], [0.030, -0.056], [0.018, -0.066], [-0.015, -0.066], [-0.026, -0.052], [-0.026, -0.036]],
    'polymer', { width: 0.012, name: 'guard',
      holes: [[[0.025, -0.041], [0.024, -0.054], [0.016, -0.060], [-0.012, -0.060], [-0.020, -0.050], [-0.020, -0.041]]] }));
  g.add(prof([[0.004, -0.038], [0.012, -0.038], [0.008, -0.058], [0.003, -0.058]], 'steel', { width: 0.008, bevel: 0.001, name: 'trigger' }));

  return finish(g, 'sniper', {
    muzzle: V3(0, AX, -0.850),
    ejectionPort: V3(0.0187, 0.041, -0.045),
    grip: V3(0, -0.085, 0.07),
    support: V3(0, -0.005, -0.22),
    fist: { at: V3(0, -0.092, 0.0659), rotX: -0.2, width: 0.040, depth: 0.058 },
    cup: { at: V3(0, -0.034, -0.22), half: 0.020, magGrip: V3(0, -0.101, -0.0625) },
    boltKnob: knob.position.clone(), // in the bolt's own frame, which turns about the bore axis
    parts: { bolt, magazine: mag },
    travel: { bolt: V3(0, 0, 0.09), magazine: V3(0, -0.09, 0) },
  });
}

// ================================================================ COMBAT KNIFE

export function buildKnife() {
  const g = new THREE.Group();

  // Blade: clip point, belly, and a serrated run of the edge by the guard.
  const edge = [];
  for (let i = 0; i < 8; i++) { const f = 0.062 - i * 0.0052; edge.push([f, -0.016], [f - 0.0026, -0.0115]); }
  const bladePts = [[0.0, 0.016], [0.095, 0.016], [0.118, 0.0135], [0.138, 0.0085], [0.152, 0.0],
    [0.145, -0.007], [0.125, -0.0135], [0.100, -0.016], [0.070, -0.016], ...edge, [0.012, -0.016], [0.0, -0.016]];
  g.add(prof(bladePts, 'steel', { width: 0.0046, bevel: 0.0007, name: 'blade' }));

  // Fuller: a dark groove down each face.
  for (const s of [-1, 1]) g.add(at(box(0.0004, 0.0065, 0.088, 'rubber'), 0.060, 0.004, s * 0.00235));

  // Guard and pommel.
  g.add(prof([[0.007, 0.022], [0.007, -0.030], [-0.004, -0.030], [-0.004, 0.026], [0.002, 0.030]], 'gunmetal', { width: 0.013, bevel: 0.0015, name: 'guard' }));
  g.add(prof([[-0.108, 0.014], [-0.124, 0.011], [-0.124, -0.013], [-0.108, -0.014]], 'gunmetal', { width: 0.020, bevel: 0.0015, name: 'pommel' }));

  // Handle: a rubber core under cord wraps.
  const core = cylF(0.0118, 0.0118, -0.110, -0.004, -0.001, 'rubber', 0, 20);
  core.scale.set(1.0, 1.12, 1);
  g.add(core);
  for (let i = 0; i < 28; i++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0124, 0.0019, 6, 20), mat('leather'));
    ring.scale.set(1, 1.12, 1);
    at(ring, -0.008 - i * 0.0036, -0.001);
    g.add(ring);
  }

  const tip = V3(0, 0, -0.152);
  return finish(g, 'knife', {
    muzzle: tip,
    tip,
    ejectionPort: null,
    grip: V3(0, -0.001, 0.058),
    support: null,
    fist: { at: V3(0, -0.001, 0.054), rotX: -Math.PI / 2, width: 0.026, depth: 0.026 }, // a hammer grip: the fingers run along the handle
    cup: null,
    parts: {},
    travel: {},
  });
}

// ---------------------------------------------------------------- registry

export const GUN_BUILDERS = { pistol: buildPistol, rifle: buildRifle, shotgun: buildShotgun, sniper: buildSniper, knife: buildKnife };
export const GUN_IDS = Object.keys(GUN_BUILDERS);
export const buildGun = (id) => {
  const build = GUN_BUILDERS[id];
  if (!build) throw new Error(`guns: unknown gun "${id}" (have: ${GUN_IDS.join(', ')})`);
  return build();
};
