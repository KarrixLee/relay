import * as THREE from 'three';
import { SLOT_COLORS, additive, glowTexture } from './common.js';
import { muzzleWorld } from '../tool.js';

// World-space shot effects: pulse, impact flare, surface splash, sparks and coloured light.
// They live in the main scene, so portal views show them too. Everything is pooled up front:
// a fixed effect ring, one instanced quad draw, one Points draw and a fixed PointLight pool that
// never leaves the scene (adding lights at runtime recompiles every lit shader).
// update(snapshot, frame, camera): frame = {events, dt, time}; events arrive exactly once.
const PULSE_SPEED = 180;   // m/s
const MIN_TRAVEL = 0.08;   // s
const LINGER = 0.55;       // s after impact

export function createShotEffects(scene, camera, opts = {}) {
  const low = !!opts.low;
  const EFFECTS = low ? 4 : 8, PARTICLES = low ? 96 : 320, LIGHTS = low ? 1 : 2;
  const QUADS = EFFECTS * 4; // pulse head, pulse trail, impact flare, surface splash
  const glow = glowTexture();

  const quadMaterial = additive(glow);
  const quads = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), quadMaterial, QUADS);
  quads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  quads.frustumCulled = false;
  const zero = new THREE.Matrix4().makeScale(0, 0, 0), black = new THREE.Color(0, 0, 0);
  for (let i = 0; i < QUADS; i++) { quads.setMatrixAt(i, zero); quads.setColorAt(i, black); }
  quads.instanceColor.setUsage(THREE.DynamicDrawUsage);

  const pos = new Float32Array(PARTICLES * 3), vel = new Float32Array(PARTICLES * 3);
  const col = new Float32Array(PARTICLES * 3), base = new Float32Array(PARTICLES * 3);
  const life = new Float32Array(PARTICLES), span = new Float32Array(PARTICLES);
  const sparkGeometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const colAttr = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage);
  sparkGeometry.setAttribute('position', posAttr);
  sparkGeometry.setAttribute('color', colAttr);
  const sparkMaterial = new THREE.PointsMaterial({
    size: low ? 0.09 : 0.07, map: glow, vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const sparks = new THREE.Points(sparkGeometry, sparkMaterial);
  sparks.frustumCulled = false;
  let sparkCursor = 0;

  const lights = Array.from({length: LIGHTS}, () => {
    const light = new THREE.PointLight(0xffffff, 0, 5, 2);
    light.castShadow = false;
    return light;
  });
  const owners = new Array(LIGHTS).fill(null);
  scene.add(quads, sparks, ...lights);

  const effects = Array.from({length: EFFECTS}, (_, index) => ({ index,
    active: false, result: 'placed', color: new THREE.Color(), from: new THREE.Vector3(),
    to: new THREE.Vector3(), dir: new THREE.Vector3(), normal: new THREE.Vector3(), hasNormal: false,
    travel: 0, age: 0, impacted: false, light: -1, serial: 0,
  }));
  let cursor = 0, started = 0;

  const m4 = new THREE.Matrix4(), c = new THREE.Color(), white = new THREE.Color(1, 1, 1);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), x = new THREE.Vector3(), y = new THREE.Vector3();
  const z = new THREE.Vector3(), eye = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3(1, 0, 0), size3 = new THREE.Vector3();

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
  function release(effect) {
    if (effect.light >= 0) { lights[effect.light].intensity = 0; owners[effect.light] = null; }
    effect.light = -1;
    effect.active = false;
    for (let q = 0; q < 4; q++) hide(effect.index * 4 + q);
  }
  function hide(i) { quads.setMatrixAt(i, zero); quads.setColorAt(i, black); }

  function start(event) {
    const e = effects[cursor];
    if (e.active) release(e); // the pool is full: recycle the oldest
    cursor = (cursor + 1) % EFFECTS;
    started++;
    e.active = true;
    e.serial = started;
    e.result = event.result || 'rejected';
    e.color.setHex(SLOT_COLORS[event.slot === 1 ? 1 : 0]);
    e.age = 0;
    e.impacted = false;
    muzzleWorld(camera, 0, e.from);
    if (e.result === 'blocked' || !event.position) {
      e.result = 'blocked';
      e.to.copy(e.from);
      e.travel = 0;
      e.hasNormal = false;
    } else {
      e.to.fromArray(event.position);
      e.hasNormal = !!event.normal;
      if (e.hasNormal) e.normal.fromArray(event.normal).normalize();
      const d = e.from.distanceTo(e.to);
      e.dir.subVectors(e.to, e.from).divideScalar(d || 1);
      e.travel = Math.max(MIN_TRAVEL, d / PULSE_SPEED);
    }
    takeLight(e);
  }

  function spawnSparks(count, at, normal, color, speedLo, speedHi, lifeLo, lifeHi, whiteMix) {
    for (let n = 0; n < count; n++) {
      const i = sparkCursor, p = i * 3;
      sparkCursor = (sparkCursor + 1) % PARTICLES;
      a.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
      if (a.lengthSq() < 1e-4) a.set(0, 1, 0);
      a.normalize();
      if (normal) {
        if (a.dot(normal) < 0) a.addScaledVector(normal, -2 * a.dot(normal));
        a.addScaledVector(normal, 0.6).normalize();
      }
      const s = speedLo + Math.random() * (speedHi - speedLo);
      pos[p] = at.x; pos[p + 1] = at.y; pos[p + 2] = at.z;
      vel[p] = a.x * s; vel[p + 1] = a.y * s; vel[p + 2] = a.z * s;
      c.copy(color).lerp(white, whiteMix * Math.random());
      base[p] = c.r; base[p + 1] = c.g; base[p + 2] = c.b;
      span[i] = life[i] = lifeLo + Math.random() * (lifeHi - lifeLo);
    }
  }

  function impact(e) {
    e.impacted = true;
    const placed = e.result === 'placed';
    a.copy(e.to);
    if (e.hasNormal) a.addScaledVector(e.normal, 0.02);
    b.copy(a); // spawnSparks reuses a
    const scale = low ? 0.35 : 1;
    spawnSparks(Math.round((placed ? 22 : 40) * scale), b, e.hasNormal ? e.normal : null, e.color,
      placed ? 1.2 : 2, placed ? 3.5 : 5.5, 0.2, placed ? 0.5 : 0.6, placed ? 0.4 : 0.75);
  }

  // Axis-aligned billboard: stretched along `axis`, turned to face the eye.
  function setStreak(i, center, axis, length, width, color, k) {
    z.subVectors(eye, center);
    x.crossVectors(axis, z);
    if (x.lengthSq() < 1e-10) x.set(1, 0, 0);
    x.normalize();
    z.crossVectors(x, axis);
    y.copy(axis).multiplyScalar(length);
    x.multiplyScalar(width);
    m4.makeBasis(x, y, z).setPosition(center);
    quads.setMatrixAt(i, m4);
    quads.setColorAt(i, c.copy(color).lerp(white, 0.12).multiplyScalar(k));
  }
  function setFacing(i, center, size, color, k) {
    m4.makeRotationFromQuaternion(camera.quaternion).scale(size3.set(size, size, size)).setPosition(center);
    quads.setMatrixAt(i, m4);
    quads.setColorAt(i, c.copy(color).lerp(white, 0.25).multiplyScalar(k));
  }
  function setDisc(i, center, normal, size, color, k) {
    x.crossVectors(Math.abs(normal.y) < 0.9 ? up : side, normal).normalize();
    y.crossVectors(normal, x);
    m4.makeBasis(x.multiplyScalar(size), y.multiplyScalar(size), z.copy(normal)).setPosition(center);
    quads.setMatrixAt(i, m4);
    quads.setColorAt(i, c.copy(color).multiplyScalar(k));
  }

  function update(snapshot, frame, cam = camera) {
    camera = cam || camera;
    const dt = Math.min(Math.max(frame.dt || 0, 0), 0.1);
    const events = frame.events || [];
    for (let k = 0; k < events.length; k++) if (events[k].kind === 'shot') start(events[k]);
    camera.getWorldPosition(eye);

    for (let n = 0; n < EFFECTS; n++) {
      const e = effects[n];
      if (!e.active) continue;
      e.age += dt;
      const q = n * 4, light = e.light >= 0 ? lights[e.light] : null;
      const flick = 0.6 + 0.4 * Math.sin(e.age * 170 + n * 1.7);
      if (e.result === 'blocked') {
        // Dry fizzle: no projectile. The sparks belong to the viewmodel; the world only gets a weak
        // flicker on nearby surfaces (world sparks this close to the eye read as a white blob).
        if (light) {
          light.position.copy(e.from);
          light.color.setRGB(0.6, 0.75, 0.9);
          light.intensity = e.age < 0.14 ? 0.5 * flick : 0;
        }
        if (e.age > 0.3) release(e);
        continue;
      }
      const placed = e.result === 'placed';
      const t = e.age / e.travel;
      if (t < 1) {
        a.lerpVectors(e.from, e.to, t);
        const length = Math.min(1.2, e.from.distanceTo(e.to) * 0.3);
        b.copy(a).addScaledVector(e.dir, -length * 0.3);
        setStreak(q, b, e.dir, length * 0.6, 0.16, e.color, 1.4);
        setFacing(q + 2, a, 0.3, e.color, 1.1);
        // the trail fades in behind the head
        const tail = Math.max(0, t - 0.35);
        b.lerpVectors(e.from, e.to, tail).add(a).multiplyScalar(0.5);
        setStreak(q + 1, b, e.dir, e.from.distanceTo(e.to) * (t - tail), 0.035, e.color, 0.55);
        if (light) {
          light.position.copy(a);
          light.color.copy(e.color);
          light.intensity = 2.5;
        }
      } else {
        if (!e.impacted) impact(e);
        const after = e.age - e.travel;
        hide(q);
        // tail catches up with the impact point
        const tail = Math.min(1, 0.65 + after / 0.08);
        if (tail < 1) {
          b.lerpVectors(e.from, e.to, tail).add(e.to).multiplyScalar(0.5);
          setStreak(q + 1, b, e.dir, e.from.distanceTo(e.to) * (1 - tail), 0.035, e.color, 0.55 * (1 - tail) / 0.35);
        } else hide(q + 1);
        a.copy(e.to);
        if (e.hasNormal) a.addScaledVector(e.normal, 0.05);
        const flare = placed ? Math.exp(-after / 0.06) : Math.exp(-after / 0.09) * flick;
        setFacing(q + 2, a, (placed ? 0.55 : 0.45) + after * 2.5, e.color, 1.8 * flare);
        if (e.hasNormal) {
          a.copy(e.to).addScaledVector(e.normal, 0.02);
          const grow = 1 - Math.exp(-after / 0.08);
          const fade = Math.max(0, 1 - after / (placed ? 0.35 : 0.25));
          setDisc(q + 3, a, e.normal, (placed ? 1.1 : 0.8) * (0.2 + grow), e.color,
            (placed ? 0.7 : 0.9 * flick) * fade * fade);
        } else hide(q + 3);
        if (light) {
          light.position.copy(e.to);
          if (e.hasNormal) light.position.addScaledVector(e.normal, 0.35);
          light.color.copy(e.color);
          if (!placed) light.color.lerp(white, 0.3);
          light.intensity = (placed ? 9 : 5) * Math.exp(-after / (placed ? 0.09 : 0.07)) * (placed ? 1 : flick);
        }
        if (after > LINGER) release(e);
      }
    }
    quads.instanceMatrix.needsUpdate = true;
    quads.instanceColor.needsUpdate = true;

    const drag = Math.exp(-2.2 * dt);
    let alive = 0;
    for (let i = 0; i < PARTICLES; i++) {
      const p = i * 3;
      if (life[i] <= 0) { col[p] = col[p + 1] = col[p + 2] = 0; continue; }
      life[i] -= dt;
      vel[p] *= drag; vel[p + 2] *= drag;
      vel[p + 1] = vel[p + 1] * drag - 7 * dt;
      pos[p] += vel[p] * dt; pos[p + 1] += vel[p + 1] * dt; pos[p + 2] += vel[p + 2] * dt;
      const f = Math.max(0, life[i] / span[i]);
      const k = f * f * 1.6;
      col[p] = base[p] * k; col[p + 1] = base[p + 1] * k; col[p + 2] = base[p + 2] * k;
      alive++;
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    stats.alive = alive;
  }

  const stats = {
    get started() { return started; },
    get active() { return effects.filter(e => e.active).length; },
    effectCap: EFFECTS, particleCap: PARTICLES, lightCount: LIGHTS, alive: 0,
    effects, lights, quads, sparks,
  };

  function dispose() {
    scene.remove(quads, sparks, ...lights);
    quads.geometry.dispose();
    quads.dispose();
    quadMaterial.dispose();
    sparkGeometry.dispose();
    sparkMaterial.dispose();
    glow.dispose();
    for (const light of lights) light.dispose();
  }
  return {update, dispose, stats};
}
