import * as THREE from 'three';
import { SLOT_COLORS, additive, createRibbons, createRingPool, createSparkPool, glowTexture, rand } from './common.js';
import { muzzleWorld } from '../tool.js';

// World-space shot effects. They live in the main scene, so portal views show them too.
// - Projectile: a hot white core inside a coloured glow head, a long tapered ribbon trail that
//   sheds sparkle, and a light riding the head.
// - Placed impact: flare, bright expanding ring on the surface, cooling heat glow, streak sparks
//   and lingering embers that fall and fade, plus a coloured flash.
// - Rejected impact: the same flight, then a flickering white-grey splash: thinner ring, more
//   erratic sparks, a brief pale glow. No portal visuals.
// - Blocked: no projectile, only a weak flicker near the emitter (the viewmodel shows the fizzle).
// Pools are fixed up front: an effect ring, one instanced quad draw, one ribbon draw, GPU spark and
// ring pools, and a PointLight pool that never leaves the scene (adding lights recompiles shaders).
// update(snapshot, frame, camera): frame = {events, dt, time}; events arrive exactly once.
const PULSE_SPEED = 160;   // m/s
const MIN_TRAVEL = 0.09;   // s
const LINGER = 0.6;        // s after impact
const TRAIL = 10;          // ribbon segments per projectile
const GREY = new THREE.Color(0.82, 0.86, 0.9);

export function createShotEffects(scene, camera, opts = {}) {
  const low = !!opts.low;
  const EFFECTS = low ? 4 : 8, LIGHTS = low ? 1 : 2;
  const QUADS = EFFECTS * 3; // glow head, white core, impact flare
  const glow = glowTexture();

  const quadMaterial = additive(glow);
  const quads = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), quadMaterial, QUADS);
  quads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  quads.frustumCulled = false;
  const zero = new THREE.Matrix4().makeScale(0, 0, 0), black = new THREE.Color(0, 0, 0);
  for (let i = 0; i < QUADS; i++) { quads.setMatrixAt(i, zero); quads.setColorAt(i, black); }
  quads.instanceColor.setUsage(THREE.DynamicDrawUsage);
  const trailMaterial = additive(glow, {vertexColors: true});
  const trails = createRibbons(EFFECTS * TRAIL, trailMaterial);
  const sparks = createSparkPool(low ? 192 : 768);
  const rings = createRingPool(EFFECTS * 2);
  const sp = sparks.p, rp = rings.p, style = trails.style;

  const lights = Array.from({length: LIGHTS}, () => {
    const light = new THREE.PointLight(0xffffff, 0, 5.5, 2);
    light.castShadow = false;
    return light;
  });
  const owners = new Array(LIGHTS).fill(null);
  scene.add(quads, trails.mesh, sparks.mesh, rings.mesh, ...lights);

  const effects = Array.from({length: EFFECTS}, (_, index) => ({ index,
    active: false, result: 'placed', color: new THREE.Color(), from: new THREE.Vector3(),
    to: new THREE.Vector3(), dir: new THREE.Vector3(), normal: new THREE.Vector3(), hasNormal: false,
    travel: 0, dist: 0, age: 0, impacted: false, light: -1, serial: 0,
  }));
  const st = {cursor: 0, started: 0, time: 0};

  const m4 = new THREE.Matrix4(), c = new THREE.Color(), white = new THREE.Color(1, 1, 1);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), x = new THREE.Vector3(), y = new THREE.Vector3();
  const z = new THREE.Vector3(), eye = new THREE.Vector3(), size3 = new THREE.Vector3();
  const t0 = new THREE.Vector3(), t1 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

  function takeLight(effect) {
    let k = owners.indexOf(null);
    if (k < 0) { // steal from the oldest owner
      k = 0;
      for (let i = 1; i < LIGHTS; i++) if (owners[i].serial < owners[k].serial) k = i;
      owners[k].light = -1;
    }
    owners[k] = effect;
    effect.light = k;
  }
  function hide(i) { quads.setMatrixAt(i, zero); quads.setColorAt(i, black); }
  function release(effect) {
    if (effect.light >= 0) { lights[effect.light].intensity = 0; owners[effect.light] = null; }
    effect.light = -1;
    effect.active = false;
    for (let q = 0; q < 3; q++) hide(effect.index * 3 + q);
  }

  function start(event) {
    const e = effects[st.cursor];
    if (e.active) release(e); // the pool is full: recycle the oldest
    st.cursor = (st.cursor + 1) % EFFECTS;
    st.started++;
    e.active = true;
    e.serial = st.started;
    e.result = event.result || 'rejected';
    e.color.setHex(SLOT_COLORS[event.slot === 1 ? 1 : 0]);
    if (e.result === 'rejected') e.color.lerp(GREY, 0.7);
    e.age = 0;
    e.impacted = false;
    muzzleWorld(camera, 0, e.from);
    if (e.result === 'blocked' || !event.position) {
      e.result = 'blocked';
      e.to.copy(e.from);
      e.travel = e.dist = 0;
      e.hasNormal = false;
    } else {
      e.to.fromArray(event.position);
      e.hasNormal = !!event.normal;
      if (e.hasNormal) e.normal.fromArray(event.normal).normalize();
      e.dist = e.from.distanceTo(e.to);
      e.dir.subVectors(e.to, e.from).divideScalar(e.dist || 1);
      e.travel = Math.max(MIN_TRAVEL, e.dist / PULSE_SPEED);
    }
    takeLight(e);
  }

  // Random direction into sp.v*, biased out of the surface when there is a normal.
  function scatter(e, speed, bias) {
    let dx = rand() * 2 - 1, dy = rand() * 2 - 1, dz = rand() * 2 - 1;
    if (e.hasNormal) {
      const d = dx * e.normal.x + dy * e.normal.y + dz * e.normal.z;
      if (d < 0) { dx -= 2 * d * e.normal.x; dy -= 2 * d * e.normal.y; dz -= 2 * d * e.normal.z; }
      dx += e.normal.x * bias; dy += e.normal.y * bias; dz += e.normal.z * bias;
    }
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, s = speed / l;
    sp.vx = dx * s; sp.vy = dy * s; sp.vz = dz * s;
  }
  function tint(e, whiteMix, k) {
    c.copy(e.color).lerp(white, whiteMix);
    sp.r = c.r * k; sp.g = c.g * k; sp.b = c.b * k;
  }

  function impact(e) {
    e.impacted = true;
    const placed = e.result === 'placed', n = e.hasNormal ? e.normal : up;
    a.copy(e.to);
    if (e.hasNormal) a.addScaledVector(e.normal, 0.02);
    const scale = low ? 0.3 : 1;
    // streak sparks
    const streaks = Math.round((placed ? 18 : 22) * scale);
    for (let i = 0; i < streaks; i++) {
      sp.x = a.x; sp.y = a.y; sp.z = a.z;
      scatter(e, (placed ? 0.8 : 1.0) + rand() * (placed ? 1.4 : 1.8), 1.2); // reach = speed / drag, about 0.45 m
      tint(e, rand() * (placed ? 0.6 : 0.9), 2.2);
      sp.life = 0.18 + rand() * (placed ? 0.3 : 0.28); sp.size = 0.025 + rand() * 0.02;
      sp.drag = 5; sp.gravity = 0.35; sp.stretch = 0.04; sp.flicker = placed ? 0.15 : 0.7;
      sparks.emit();
    }
    // embers: slow, falling, flickering, long-lived
    const embers = Math.round((placed ? 6 : 4) * scale);
    for (let i = 0; i < embers; i++) {
      sp.x = a.x + (rand() - 0.5) * 0.12; sp.y = a.y + (rand() - 0.5) * 0.12; sp.z = a.z + (rand() - 0.5) * 0.12;
      scatter(e, 0.2 + rand() * 0.6, 1.2);
      tint(e, placed ? 0.25 : 0.6, placed ? 1.1 : 0.8);
      sp.life = 0.9 + rand() * 1.1; sp.size = 0.035 + rand() * 0.02;
      sp.drag = 2; sp.gravity = 0.2; sp.stretch = 0.02; sp.flicker = 0.6;
      sparks.emit();
    }
    // expanding ring on the surface (camera-facing without a normal)
    rp.x = a.x; rp.y = a.y; rp.z = a.z;
    rp.nx = e.hasNormal ? n.x : 0; rp.ny = e.hasNormal ? n.y : 0; rp.nz = e.hasNormal ? n.z : 0;
    c.copy(e.color).lerp(white, 0.3).multiplyScalar(placed ? 2 : 1.6);
    rp.r = c.r; rp.g = c.g; rp.b = c.b;
    rp.radius = placed ? 0.85 : 0.5; rp.life = placed ? 0.32 : 0.22; rp.width = placed ? 0.04 : 0.07;
    rp.kind = 0; rp.flicker = placed ? 0 : 0.8;
    rings.emit();
    // cooling heat glow
    c.copy(e.color).lerp(white, placed ? 0.3 : 0.3).multiplyScalar(placed ? 1.1 : 0.8);
    rp.r = c.r; rp.g = c.g; rp.b = c.b;
    rp.radius = placed ? 0.35 : 0.25; rp.life = placed ? 0.5 : 0.3; rp.kind = 1; rp.flicker = placed ? 0 : 0.6;
    rings.emit();
  }

  // Axis-aligned billboard: stretched along `axis`, turned to face the eye.
  function setStreak(i, center, axis, length, width, color, whiteMix, k) {
    z.subVectors(eye, center);
    x.crossVectors(axis, z);
    if (x.lengthSq() < 1e-10) x.set(1, 0, 0);
    x.normalize();
    z.crossVectors(x, axis);
    y.copy(axis).multiplyScalar(length);
    x.multiplyScalar(width);
    m4.makeBasis(x, y, z).setPosition(center);
    quads.setMatrixAt(i, m4);
    quads.setColorAt(i, c.copy(color).lerp(white, whiteMix).multiplyScalar(k));
  }
  function setFacing(i, center, size, color, k) {
    m4.makeRotationFromQuaternion(camera.quaternion).scale(size3.set(size, size, size)).setPosition(center);
    quads.setMatrixAt(i, m4);
    quads.setColorAt(i, c.copy(color).lerp(white, 0.25).multiplyScalar(k));
  }
  // Tapered ribbon between flight fractions tail and head, hottest at the head.
  function trail(e, tail, head, k) {
    if (head - tail < 1e-4) return;
    t0.lerpVectors(e.from, e.to, tail);
    for (let i = 1; i <= TRAIL; i++) {
      const u = i / TRAIL;
      t1.lerpVectors(e.from, e.to, tail + (head - tail) * u);
      const w = u * u, flick = 0.8 + 0.2 * Math.sin(st.time * 60 + u * 9 + e.index);
      style.width = 0.006 + 0.07 * w;
      c.copy(e.color).lerp(white, 0.2 * w);
      style.r = c.r * k * w * flick; style.g = c.g * k * w * flick; style.b = c.b * k * w * flick;
      trails.segment(t0, t1, eye);
      t0.copy(t1);
    }
  }
  function sparkle(e, tail, head) {
    const n = low ? 0 : 1;
    for (let i = 0; i < n; i++) {
      a.lerpVectors(e.from, e.to, tail + (head - tail) * rand());
      if (a.distanceToSquared(eye) < 1) continue; // nothing right in front of the lens
      sp.x = a.x; sp.y = a.y; sp.z = a.z;
      sp.vx = (rand() - 0.5) * 0.8; sp.vy = (rand() - 0.5) * 0.8 + 0.2; sp.vz = (rand() - 0.5) * 0.8;
      tint(e, 0.5, 1.2);
      sp.life = 0.18 + rand() * 0.25; sp.size = 0.025; sp.drag = 3; sp.gravity = 0.2; sp.stretch = 0.02; sp.flicker = 0.8;
      sparks.emit();
    }
  }

  function update(snapshot, frame, cam = camera) {
    camera = cam || camera;
    const dt = Math.min(Math.max(frame.dt || 0, 0), 0.1);
    st.time += dt;
    const events = frame.events || [];
    for (let k = 0; k < events.length; k++) if (events[k].kind === 'shot') start(events[k]);
    camera.getWorldPosition(eye);
    trails.begin();

    for (let n = 0; n < EFFECTS; n++) {
      const e = effects[n];
      if (!e.active) continue;
      e.age += dt;
      const q = n * 3, light = e.light >= 0 ? lights[e.light] : null;
      const flick = 0.55 + 0.45 * Math.sin(e.age * 170 + n * 1.7);
      if (e.result === 'blocked') {
        if (light) {
          light.position.copy(e.from);
          light.color.setRGB(0.6, 0.75, 0.9);
          light.intensity = e.age < 0.14 ? 0.5 * flick : 0;
        }
        if (e.age > 0.3) release(e);
        continue;
      }
      const placed = e.result === 'placed';
      const t = e.age / e.travel, trailLen = Math.min(1, 4 / (e.dist || 1));
      if (t < 1) {
        a.lerpVectors(e.from, e.to, t);
        const length = Math.min(1.4, e.dist * 0.3);
        b.copy(a).addScaledVector(e.dir, -length * 0.3);
        setStreak(q, b, e.dir, length * 0.7, 0.24, e.color, 0.1, 1.3);
        b.copy(a).addScaledVector(e.dir, -length * 0.15);
        setStreak(q + 1, b, e.dir, length * 0.4, 0.06, e.color, 0.85, 1.6);
        setFacing(q + 2, a, 0.38, e.color, 1.0);
        trail(e, Math.max(0, t - trailLen), t, 1.4);
        if (dt > 0) sparkle(e, Math.max(0, t - trailLen), t);
        if (light) {
          light.position.copy(a);
          light.color.copy(e.color);
          light.intensity = 3;
        }
      } else {
        if (!e.impacted) impact(e);
        const after = e.age - e.travel;
        hide(q); hide(q + 1);
        // the trail retracts into the impact point
        const tail = Math.max(0, 1 - trailLen) + Math.min(1, after / 0.1) * Math.min(1, trailLen);
        if (tail < 1) trail(e, tail, 1, 1.4 * (1 - after / 0.1));
        a.copy(e.to);
        if (e.hasNormal) a.addScaledVector(e.normal, 0.05);
        const flare = placed ? Math.exp(-after / 0.07) : Math.exp(-after / 0.09) * flick;
        setFacing(q + 2, a, (placed ? 0.7 : 0.5) + after * 3, e.color, 1.9 * flare);
        if (light) {
          light.position.copy(e.to);
          if (e.hasNormal) light.position.addScaledVector(e.normal, 0.35);
          light.color.copy(e.color);
          light.intensity = (placed ? 11 : 5) * Math.exp(-after / (placed ? 0.1 : 0.07)) * (placed ? 1 : flick);
        }
        if (after > LINGER) release(e);
      }
    }
    trails.end();
    quads.instanceMatrix.needsUpdate = true;
    quads.instanceColor.needsUpdate = true;
    sparks.update(st.time);
    rings.update(st.time);
  }

  const stats = {
    get started() { return st.started; },
    get active() { return effects.filter(e => e.active).length; },
    get alive() { return sparks.alive(); },
    effectCap: EFFECTS, particleCap: sparks.capacity, lightCount: LIGHTS,
    effects, lights, quads, sparks, rings, trails,
  };

  function dispose() {
    scene.remove(quads, trails.mesh, sparks.mesh, rings.mesh, ...lights);
    quads.geometry.dispose();
    quads.dispose();
    quadMaterial.dispose();
    trails.dispose();
    trailMaterial.dispose();
    sparks.dispose();
    rings.dispose();
    glow.dispose();
    for (const light of lights) light.dispose();
  }
  return {update, dispose, stats};
}
