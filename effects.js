// Sprite-based weapon effects in the spirit of classic Counter-Strike: everything is a camera-facing sprite
// with a texture painted on a canvas, nothing is downloaded.
//
//   const fx = createEffects(scene);
//   fx.shotSmoke(muzzlePos, aimDir, 'rifle');     // grey puffs that drift up, grow and fade
//   fx.impact(point, normal, surfaceColour);      // a dust puff, a spark flash and a few flying sparks
//   fx.update(dt);                                // every frame
//
// muzzleFlashTexture() is the flash for an additive sprite: a radial glow behind seven spiky star rays.
// CASINGS lists real cartridge-case sizes (metres) and which ones are plastic shotgun hulls.

import * as THREE from 'three';

const TAU = Math.PI * 2;
const between = (a, b) => a + Math.random() * (b - a);
const mix = (a, b, t) => a + (b - a) * t;

function rng(seed) { // mulberry32, so the textures are identical on every load
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTex(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------- textures

/** Radial glow with seven spiky star rays, for an additive sprite. */
export function muzzleFlashTexture(size = 256) {
  return canvasTex(size, (ctx, s) => {
    const c = s / 2, R = rng(7);
    ctx.globalCompositeOperation = 'lighter';
    const glow = ctx.createRadialGradient(c, c, 0, c, c, c * 0.66);
    glow.addColorStop(0, 'rgba(255, 244, 210, 0.95)');
    glow.addColorStop(0.25, 'rgba(255, 190, 90, 0.6)');
    glow.addColorStop(0.6, 'rgba(255, 120, 30, 0.18)');
    glow.addColorStop(1, 'rgba(255, 90, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, s, s);

    const turn = R() * TAU;
    for (let i = 0; i < 7; i++) {                       // seven rays, unevenly long, like a real flash
      const angle = turn + (i / 7) * TAU + (R() - 0.5) * 0.3;
      const len = c * (i % 2 ? 0.62 + R() * 0.16 : 0.84 + R() * 0.15), half = c * (0.045 + R() * 0.03);
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(angle);
      const ray = ctx.createLinearGradient(0, 0, len, 0);
      ray.addColorStop(0, 'rgba(255, 250, 228, 1)');
      ray.addColorStop(0.35, 'rgba(255, 206, 112, 0.85)');
      ray.addColorStop(1, 'rgba(255, 120, 20, 0)');
      ctx.fillStyle = ray;
      ctx.beginPath();
      ctx.moveTo(0, -half * 1.5);
      ctx.quadraticCurveTo(len * 0.35, -half * 0.7, len, 0);   // concave sides make it spiky
      ctx.quadraticCurveTo(len * 0.35, half * 0.7, 0, half * 1.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    const core = ctx.createRadialGradient(c, c, 0, c, c, c * 0.22);
    core.addColorStop(0, 'rgba(255, 255, 255, 1)');
    core.addColorStop(1, 'rgba(255, 235, 180, 0)');
    ctx.fillStyle = core;
    ctx.fillRect(0, 0, s, s);
  });
}

/** A soft, lumpy puff, light grey with alpha, tinted per sprite (grey smoke, tan dust). */
export function puffTexture(seed, size = 128) {
  return canvasTex(size, (ctx, s) => {
    const c = s / 2, R = rng(seed);
    for (let i = 0; i < 10; i++) {                      // overlapping blobs make the edge irregular
      const a = R() * TAU, d = R() * s * 0.2, r = s * (0.18 + R() * 0.14);
      const x = c + Math.cos(a) * d, y = c + Math.sin(a) * d, tone = 205 + Math.floor(R() * 40);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${tone},${tone},${tone},0.55)`);
      g.addColorStop(0.6, `rgba(${tone},${tone},${tone},0.25)`);
      g.addColorStop(1, `rgba(${tone},${tone},${tone},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }
    ctx.globalCompositeOperation = 'destination-in';    // and a round fade so the quad never shows
    const edge = ctx.createRadialGradient(c, c, s * 0.2, c, c, s * 0.5);
    edge.addColorStop(0, 'rgba(0,0,0,1)');
    edge.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, s, s);
  });
}

/** A hot spark: white core, glow, and a four-point cross. For an additive sprite. */
export function sparkTexture(size = 64) {
  return canvasTex(size, (ctx, s) => {
    const c = s / 2;
    ctx.globalCompositeOperation = 'lighter';
    const glow = ctx.createRadialGradient(c, c, 0, c, c, c * 0.8);
    glow.addColorStop(0, 'rgba(255, 245, 210, 1)');
    glow.addColorStop(0.3, 'rgba(255, 190, 80, 0.55)');
    glow.addColorStop(1, 'rgba(255, 120, 20, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, s, s);
    for (const [angle, len, half] of [[0, 0.95, 0.07], [Math.PI / 2, 0.95, 0.07], [Math.PI / 4, 0.5, 0.045], [-Math.PI / 4, 0.5, 0.045]]) {
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(angle);
      const g = ctx.createLinearGradient(-c * len, 0, c * len, 0);
      g.addColorStop(0, 'rgba(255, 200, 100, 0)');
      g.addColorStop(0.5, 'rgba(255, 252, 235, 1)');
      g.addColorStop(1, 'rgba(255, 200, 100, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-c * len, 0);
      ctx.quadraticCurveTo(0, -c * half * 2, c * len, 0);
      ctx.quadraticCurveTo(0, c * half * 2, -c * len, 0);
      ctx.fill();
      ctx.restore();
    }
  });
}

// ---------------------------------------------------------------- real cartridge cases

/** Length and diameter in metres. `hull` marks a plastic shotgun shell (red) instead of brass. */
export const CASINGS = {
  pistol: { length: 0.0195, diameter: 0.0099 },   // 9x19
  kimber: { length: 0.0229, diameter: 0.0121 },   // .45 ACP
  rifle: { length: 0.0451, diameter: 0.0095 },    // 5.56x45 (the case is 45 mm long, 9.6 mm at the base)
  sniper: { length: 0.0513, diameter: 0.0120 },   // .308 Win
  shotgun: { length: 0.070, diameter: 0.0205, hull: true }, // 12 gauge, 2 3/4"
};

// ---------------------------------------------------------------- sprite particles

// A fixed pool of sprites, each with its own material so it can fade on its own. The oldest is reused when full.
function makePool(scene, texture, count, { additive = false, renderOrder = 4 } = {}) {
  const items = [];
  for (let i = 0; i < count; i++) {
    const material = new THREE.SpriteMaterial({
      map: texture, transparent: true, depthWrite: false, opacity: 0,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, toneMapped: !additive,
    });
    const sprite = new THREE.Sprite(material);
    sprite.visible = false;
    sprite.renderOrder = renderOrder;
    scene.add(sprite);
    items.push({ sprite, age: 0, life: 0, vel: new THREE.Vector3(), size0: 1, size1: 1, opacity: 1, gravity: 0, drag: 0, spin: 0, additive, live: false });
  }
  let next = 0;
  return {
    emit({ pos, vel, life, size0, size1, opacity = 1, gravity = 0, drag = 0, spin = 0, color = '#ffffff' }) {
      const p = items[next];
      next = (next + 1) % items.length;
      Object.assign(p, { age: 0, life, size0, size1, opacity, gravity, drag, spin, live: true });
      p.sprite.position.copy(pos);
      p.vel.copy(vel);
      p.sprite.material.color.set(color);
      p.sprite.material.rotation = Math.random() * TAU;
      p.sprite.visible = true;
    },
    update(dt) {
      for (const p of items) {
        if (!p.live) continue;
        p.age += dt;
        const t = p.age / p.life;
        if (t >= 1) { p.live = false; p.sprite.visible = false; continue; }
        p.vel.y -= p.gravity * dt;
        if (p.drag) p.vel.multiplyScalar(Math.exp(-p.drag * dt));
        p.sprite.position.addScaledVector(p.vel, dt);
        const size = mix(p.size0, p.size1, 1 - (1 - t) * (1 - t)); // grows fast, then slowly
        p.sprite.scale.set(size, size, 1);
        p.sprite.material.rotation += p.spin * dt;
        // Smoke eases in over the first tenth and fades out along a curve; sparks just die away.
        p.sprite.material.opacity = p.opacity * (p.additive ? 1 - t : Math.min(1, t / 0.1) * (1 - t) ** 1.5);
      }
    },
    clear() { for (const p of items) { p.live = false; p.sprite.visible = false; } },
  };
}

// How much smoke each weapon leaves. The shotgun and the sniper leave the most.
const SMOKE = {
  pistol: { puffs: 2, size: 0.45, life: [1.1, 1.7], opacity: 0.3, blast: 0 },
  kimber: { puffs: 3, size: 0.5, life: [1.2, 1.9], opacity: 0.34, blast: 0 },
  rifle: { puffs: 2, size: 0.45, life: [1.0, 1.6], opacity: 0.28, blast: 0 },
  shotgun: { puffs: 7, size: 0.9, life: [1.6, 2.6], opacity: 0.42, blast: 3 },
  sniper: { puffs: 8, size: 1.0, life: [1.8, 3.0], opacity: 0.45, blast: 3 },
};

const _vel = new THREE.Vector3(), _pos = new THREE.Vector3(), _tangent = new THREE.Vector3(), _side = new THREE.Vector3();
const _dust = new THREE.Color(), _dustBase = new THREE.Color(0.62, 0.56, 0.48);

export function createEffects(scene) {
  const smoke = makePool(scene, puffTexture(11), 110, { renderOrder: 4 });
  const dust = makePool(scene, puffTexture(23), 80, { renderOrder: 4 });
  const sparks = makePool(scene, sparkTexture(), 180, { additive: true, renderOrder: 6 });

  return {
    /** Grey smoke leaves the muzzle after a shot, drifting up as it grows and fades. */
    shotSmoke(origin, dir, id = 'pistol') {
      const spec = SMOKE[id] ?? SMOKE.pistol;
      for (let i = 0; i < spec.puffs; i++) {
        _pos.copy(origin).addScaledVector(dir, between(0, 0.2));
        _vel.copy(dir).multiplyScalar(between(0.3, 1.2));
        _vel.x += between(-0.18, 0.18); _vel.z += between(-0.18, 0.18);
        _vel.y += between(0.25, 0.7);
        const grey = between(0.55, 0.78);
        smoke.emit({
          pos: _pos, vel: _vel, life: between(...spec.life), size0: between(0.05, 0.09), size1: spec.size * between(0.6, 1),
          opacity: spec.opacity * between(0.8, 1.1), drag: 0.9, spin: between(-0.4, 0.4), color: _dust.setRGB(grey, grey, grey * 0.97),
        });
      }
      for (let i = 0; i < spec.blast; i++) {            // a few quick puffs thrown ahead of the barrel
        _pos.copy(origin).addScaledVector(dir, between(0.05, 0.3));
        _vel.copy(dir).multiplyScalar(between(2.5, 4.5));
        _vel.x += between(-0.4, 0.4); _vel.y += between(-0.1, 0.5); _vel.z += between(-0.4, 0.4);
        const grey = between(0.7, 0.85);
        smoke.emit({
          pos: _pos, vel: _vel, life: between(0.8, 1.3), size0: 0.08, size1: spec.size * 0.7,
          opacity: spec.opacity * 0.8, drag: 3.2, spin: between(-0.5, 0.5), color: _dust.setRGB(grey, grey, grey),
        });
      }
    },

    /** A hit on a surface: a puff of dust in its colour, a flash of sparks, a few sparks flying off. */
    impact(point, normal, tint) {
      _tangent.set(between(-1, 1), between(-1, 1), between(-1, 1)).cross(normal).normalize();
      _side.crossVectors(normal, _tangent);
      const base = tint ? _dust.copy(tint).lerp(_dustBase, 0.45) : _dust.copy(_dustBase);
      const colour = base.clone();
      const puffs = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < puffs; i++) {
        _pos.copy(point).addScaledVector(normal, 0.03);
        _vel.copy(normal).multiplyScalar(between(0.35, 1.0))
          .addScaledVector(_tangent, between(-0.3, 0.3)).addScaledVector(_side, between(-0.3, 0.3));
        _vel.y += between(0.15, 0.45);
        dust.emit({
          pos: _pos, vel: _vel, life: between(0.5, 0.95), size0: between(0.05, 0.08), size1: between(0.26, 0.42),
          opacity: between(0.4, 0.6), drag: 2.2, spin: between(-0.6, 0.6), color: colour,
        });
      }
      _pos.copy(point).addScaledVector(normal, 0.03);   // the spark flash where the bullet struck
      sparks.emit({ pos: _pos, vel: _vel.set(0, 0, 0), life: 0.09, size0: between(0.13, 0.19), size1: 0.05, opacity: 1 });
      const flying = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < flying; i++) {
        _pos.copy(point).addScaledVector(normal, 0.03);
        _vel.copy(normal).multiplyScalar(between(1.5, 4))
          .addScaledVector(_tangent, between(-1.6, 1.6)).addScaledVector(_side, between(-1.6, 1.6));
        sparks.emit({ pos: _pos, vel: _vel, life: between(0.15, 0.32), size0: between(0.035, 0.06), size1: 0.012, opacity: 1, gravity: 7, drag: 0.8 });
      }
    },

    update(dt) { smoke.update(dt); dust.update(dt); sparks.update(dt); },
    clear() { smoke.clear(); dust.clear(); sparks.clear(); },
  };
}
