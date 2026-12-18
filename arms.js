// First-person arms and weapon animation for the guns in guns.js.
//
//   const rig = attachArms(gun);          // adds gloved hands and camo sleeves to the gun
//   rig.pose(state, viewGroup, () => ...) // every frame: places the gun, its moving parts, the hands and sleeves
//
// state (all optional):
//   draw     1 -> 0 while the weapon is being raised (remaining fraction)
//   reload   null, or 0 -> 1 progress through the reload
//   cycle    null, or 0 -> 1 through the pause after a shot (0 = just fired, 1 = ready): works the pump or bolt
//   push     recoil, 0..1 (more with heat); kick / tilt scale it into metres and radians
//   sprint   0..1
//   swing    1 -> 0 through a knife slash
//   empty    magazine is empty (the pistol slide locks back)
//   camera   the view camera, so sleeves can run to a shoulder fixed on screen
//
// Everything is expressed in the gun's own frame (-Z forward, +Y up, +X right), the same one guns.js uses.
// The hands are children of the gun, so they recoil, draw and sway with it.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { getMaterial } from './materials.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const sm = (x, a, b) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// Where the gun rests in the weapon view, and where each shoulder is, in camera space. The shoulders sit
// below and behind the eye, so the sleeves leave the screen at the bottom: the firing arm at the bottom right,
// the support arm just left of it, passing clear of the grip and magazine.
const HOME = V3(0.19, -0.18, -0.55);
const SHOULDER_RIGHT = V3(0.6, -0.75, 0.3);
const SHOULDER_LEFT = V3(-0.02, -0.9, 0.3);

// ---------------------------------------------------------------- hand geometry

const capsule = (r, len, axis, material) => {
  const g = new THREE.CapsuleGeometry(r, len, 4, 10);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  else if (axis === 'z') g.rotateX(Math.PI / 2);
  return new THREE.Mesh(g, material);
};
const rounded = (w, h, d, r, material) => new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), material);

// A gloved fist round a grip. Local frame: origin at the middle of the four fingers, +Y up the grip,
// +Z toward the shooter. Fingers wrap the front, the palm and back of the hand sit on the right side,
// the thumb lies along the left, and a hard knuckle plate caps the front-right corner.
function makeFist({ width, depth }, glove, plate) {
  const g = new THREE.Group();
  g.name = 'fist';
  const fr = 0.0085, half = width / 2;
  const xr = half + 0.014, xl = -half - 0.004; // the fingertips curl round the front and show on the left face
  for (let i = 0; i < 4; i++) {
    const f = capsule(fr, Math.max(0.001, xr - xl - 2 * fr), 'x', glove);
    f.name = `finger${i}`;
    f.position.set((xr + xl) / 2, (i - 1.5) * 0.0185, -depth / 2 - fr * 0.55);
    g.add(f);
  }
  const palm = rounded(0.036, 0.082, depth + 0.012, 0.012, glove);
  palm.name = 'palm';
  palm.position.set(half + 0.018, 0, 0);
  g.add(palm);
  const guard = rounded(0.010, 0.07, 0.024, 0.004, plate);
  guard.name = 'knuckleGuard';
  guard.position.set(half + 0.038, 0, -depth / 2 + 0.002);
  g.add(guard);
  const thumb = capsule(0.0095, 0.04, 'z', glove);
  thumb.name = 'thumb';
  thumb.position.set(-(half + 0.008), 0.036, -depth * 0.05);
  thumb.rotation.y = 0.1;
  g.add(thumb);
  return { group: g, wrist: V3(half + 0.03, -0.034, depth * 0.35 + 0.004) };
}

// A support hand cupped under a handguard, pump or magazine base. Origin at the top of the palm,
// where it touches the underside; fingers curl up the right side, the thumb lies along the left.
function makeCup({ half }, glove) {
  const g = new THREE.Group();
  g.name = 'cup';
  const palm = rounded(half * 2 + 0.016, 0.022, 0.072, 0.008, glove);
  palm.name = 'palm';
  palm.position.set(0, -0.011, 0);
  g.add(palm);
  for (let i = 0; i < 4; i++) {
    const f = capsule(0.0085, 0.03, 'y', glove);
    f.name = `finger${i}`;
    f.position.set(half + 0.006, 0.002, (i - 1.5) * 0.0185);
    g.add(f);
  }
  const thumb = capsule(0.0095, 0.04, 'z', glove);
  thumb.name = 'thumb';
  thumb.position.set(-(half + 0.007), 0.004, -0.004);
  g.add(thumb);
  return { group: g, wrist: V3(half + 0.012, -0.03, 0.05) };
}

// A glove cuff and a camo sleeve: two tapered cylinders that are stretched between the wrist and a shoulder every frame.
function makeLimb(sleeveMat, glove) {
  const unit = (r0, r1, seg) => { // narrow end at local -Z, wide end at +Z, unit length
    const g = new THREE.CylinderGeometry(r0, r1, 1, seg, 1, false);
    g.rotateX(-Math.PI / 2);
    const uv = g.attributes.uv;                       // the sleeve is about a metre long: tile the cloth along it
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 5);
    return g;
  };
  const cuff = new THREE.Mesh(unit(0.0235, 0.0245, 14), glove);
  const sleeve = new THREE.Mesh(unit(0.0275, 0.046, 20), sleeveMat);
  cuff.name = 'cuff'; sleeve.name = 'sleeve';
  cuff.frustumCulled = sleeve.frustumCulled = false;
  return { cuff, sleeve, cuffLen: 0.05 };
}

const Z = V3(0, 0, 1);
function stretch(mesh, from, to) {
  const d = new THREE.Vector3().subVectors(to, from), len = d.length();
  mesh.quaternion.setFromUnitVectors(Z, d.divideScalar(len));
  mesh.position.copy(from).addScaledVector(d, len / 2);
  mesh.scale.set(1, 1, len);
}

// ---------------------------------------------------------------- reload choreography

// Magazine guns: hand arrives, the magazine slides out and the hand takes it away, a fresh one is fumbled for,
// then it comes back up the well and the hand slaps it home and returns.
function magazineSequence(r) {
  if (r == null) return { t: 0, on: 0, dip: 0, tap: 0, env: 0 };
  const out = sm(r, 0.14, 0.30), away = sm(r, 0.30, 0.42), back = sm(r, 0.56, 0.78);
  return {
    t: (out + 0.8 * away) * (1 - back),                    // 0 seated, 1 clear of the well, 1.8 taken away
    on: sm(r, 0.02, 0.14) * (1 - sm(r, 0.80, 0.94)),       // how much the support hand is on the magazine
    dip: Math.sin(Math.PI * sm(r, 0.42, 0.56)) * 0.035,    // fumbling for the new one
    tap: Math.sin(Math.PI * sm(r, 0.78, 0.86)) * 0.012,    // the slap that seats it
    env: sm(r, 0.04, 0.18) * (1 - sm(r, 0.86, 0.98)),      // how far the gun is canted
  };
}

// ---------------------------------------------------------------- the rig

export function attachArms(gun) {
  const d = gun.userData, id = d.id, parts = d.parts;
  const glove = getMaterial('leather'), plate = getMaterial('polymer'), camo = getMaterial('camo');
  const arms = new THREE.Group();
  arms.name = 'arms';
  gun.add(arms);

  const right = d.fist ? makeFist(d.fist, glove, plate) : null;
  const left = d.cup ? makeCup(d.cup, glove) : null;
  const limbs = {};
  for (const [name, hand] of [['right', right], ['left', left]]) {
    if (!hand) continue;
    arms.add(hand.group);
    limbs[name] = makeLimb(camo, glove);
    arms.add(limbs[name].cuff, limbs[name].sleeve);
  }

  const shoulderWorld = V3(0, 0, 0), shoulderLocal = V3(0, 0, 0), wrist = V3(0, 0, 0), cuffEnd = V3(0, 0, 0), tmp = V3(0, 0, 0);
  const knob = d.boltKnob;

  function seat(name, hand, shoulder, camera) {
    const limb = limbs[name];
    hand.group.updateMatrix();
    wrist.copy(hand.wrist).applyMatrix4(hand.group.matrix);
    shoulderWorld.copy(shoulder).applyMatrix4(camera.matrixWorld);
    shoulderLocal.copy(gun.worldToLocal(shoulderWorld));
    tmp.subVectors(shoulderLocal, wrist).normalize();
    cuffEnd.copy(wrist).addScaledVector(tmp, limb.cuffLen);
    stretch(limb.cuff, wrist, cuffEnd);
    stretch(limb.sleeve, cuffEnd.clone().addScaledVector(tmp, -0.004), shoulderLocal);
  }

  function pose(s, group, between) {
    const r = s.reload ?? null, wp = s.weapon ?? {};
    const sprint = s.sprint ?? 0, push = s.push ?? 0;

    // ---- the whole weapon: draw, recoil, reload cant, sprint, slash
    let px = HOME.x, py = HOME.y, pz = HOME.z, rx = 0, ry = 0.12, rz = 0;
    if (s.draw > 0) {                                      // rises from below, muzzle swinging up
      const e = 1 - (1 - clamp01(1 - s.draw)) ** 3, low = 1 - e;
      px += 0.05 * low; py -= 0.5 * low; pz += 0.08 * low; rx -= 0.7 * low;
    }
    pz += push * (wp.kick ?? 0);
    py += push * (wp.kick ?? 0) * 0.15;
    rx += push * (wp.tilt ?? 0);

    const mag = magazineSequence(r);
    let shell = null;
    if (r != null) {
      if (id === 'shotgun') {                              // tilted to open the loading port, muzzle up
        const env = sm(r, 0.04, 0.12) * (1 - sm(r, 0.9, 0.97));
        rz -= 0.45 * env; rx += 0.3 * env; py -= 0.03 * env;
        const k = clamp01((r - 0.1) / 0.8) * 5, f = k - Math.floor(k);
        shell = {
          on: env,
          toPort: f < 0.5 ? sm(f, 0.1, 0.45) : 1 - sm(f, 0.6, 0.95),   // 0 at the shells, 1 at the port
        };
      } else if (mag.env > 0) {                            // canted so the magazine well opens toward the support hand
        rz -= 0.3 * mag.env; py -= 0.04 * mag.env; pz += 0.03 * mag.env;
      }
    }

    if (sprint > 0) {                                      // lowered, turned across the body, muzzle down
      px += 0.02 * sprint; py -= 0.05 * sprint; pz += 0.04 * sprint;
      rx -= 0.45 * sprint; ry += 0.5 * sprint; rz -= 0.3 * sprint;
    }

    if (id === 'knife' && s.swing > 0) {                   // wind up high right, cut across to low left, recover
      const q = 1 - s.swing;
      const keys = [[0, [0, 0, 0, 0, 0, 0]], [0.22, [0.10, 0.06, 0.04, 0.25, -0.25, -0.5]], [0.55, [-0.28, -0.14, -0.17, -0.2, 0.95, 0.9]], [0.62, [-0.28, -0.14, -0.17, -0.2, 0.95, 0.9]], [1, [0, 0, 0, 0, 0, 0]]];
      let i = 1;
      while (i < keys.length - 1 && q > keys[i][0]) i++;
      const [t0, a] = keys[i - 1], [t1, b] = keys[i], k = sm(q, t0, t1);
      const o = a.map((v, n) => mix(v, b[n], k));
      px += o[0]; py += o[1]; pz += o[2]; rx += o[3]; ry += o[4]; rz += o[5];
    }

    group.position.set(px, py, pz);
    group.rotation.set(rx, ry, rz);
    between?.();                                           // sway and bob, applied to the pose above
    group.updateMatrixWorld(true);

    // ---- moving parts
    const kick = clamp01(push * 1.8);
    const supportRest = d.cup ? d.cup.at.clone() : null;
    let handOn = 0, handAt = null, supportExtra = V3(0, 0, 0);
    const fistAt = d.fist ? d.fist.at.clone() : null;
    let fistRot = d.fist ? d.fist.rotX : 0;

    if (parts.slide) {
      let t = kick;
      if (s.empty) t = r != null ? 1 - sm(r, 0.85, 0.92) : 1; // locks back on an empty magazine; released once reloaded
      parts.slide.position.copy(parts.slide.userData.home).addScaledVector(d.travel.slide, t);
    }
    if (parts.magazine) {
      parts.magazine.position.copy(parts.magazine.userData.home).addScaledVector(d.travel.magazine, mag.t);
      if (d.cup?.magGrip) {
        handOn = mag.on;
        handAt = d.cup.magGrip.clone().addScaledVector(d.travel.magazine, mag.t);
        handAt.y += -mag.dip + mag.tap;
      }
    }

    if (id === 'shotgun') {
      // The recoil nudges the pump back; the pump stroke after a shot (and once at the end of a reload) racks it.
      let stroke = 0;
      if (s.cycle != null) stroke = sm(s.cycle, 0.15, 0.45) - sm(s.cycle, 0.5, 0.8);
      if (r != null) stroke = Math.max(stroke, sm(r, 0.92, 0.95) - sm(r, 0.96, 0.99));
      const t = Math.max(stroke, kick * 0.25);
      parts.pump.position.copy(parts.pump.userData.home).addScaledVector(d.travel.pump, t);
      supportExtra.addScaledVector(d.travel.pump, t);
      if (shell) {                                         // the hand dips to the saddle for a shell, up to the port, repeat
        handOn = shell.on;
        handAt = d.cup.saddle.clone().lerp(d.cup.port, shell.toPort);
        handAt.y += 0.012 * Math.sin(Math.PI * shell.toPort);
      }
    }

    if (id === 'sniper') {                                 // lift the bolt, draw it back, push it home, press it down
      let lift = 0, pull = 0, grab = 0;
      if (s.cycle != null) {
        const c = s.cycle;
        grab = sm(c, 0.08, 0.18) * (1 - sm(c, 0.86, 0.96));
        lift = sm(c, 0.18, 0.30) * (1 - sm(c, 0.72, 0.84));
        pull = sm(c, 0.30, 0.48) - sm(c, 0.52, 0.70);
      }
      const bolt = parts.bolt;
      bolt.position.copy(bolt.userData.home).addScaledVector(d.travel.bolt, pull);
      bolt.rotation.z = 1.4 * lift;
      bolt.updateMatrix();
      if (grab > 0) {                                      // the firing hand leaves the grip for the bolt knob
        tmp.copy(knob).applyMatrix4(bolt.matrix);
        fistAt.lerp(tmp.add(V3(0.012, 0, 0.012)), grab);
        fistRot = mix(fistRot, -0.2, grab);
      }
    }

    // ---- hands
    if (right) {
      right.group.position.copy(fistAt);
      right.group.rotation.set(fistRot, 0, 0);
    }
    if (left) {
      const pos = supportRest.clone().add(supportExtra);
      if (handAt) pos.lerp(handAt, handOn);
      left.group.position.copy(pos);
      left.group.visible = limbs.left.cuff.visible = limbs.left.sleeve.visible = !(d.cup.hidden && handOn < 0.02);
    }

    // ---- sleeves, from each wrist to its shoulder
    const camera = s.camera;
    if (camera) {
      camera.updateMatrixWorld();
      if (right) seat('right', right, SHOULDER_RIGHT, camera);
      if (left && left.group.visible) seat('left', left, SHOULDER_LEFT, camera);
    }
  }

  return { arms, pose, hands: { right: right?.group ?? null, left: left?.group ?? null } };
}
