import * as THREE from 'three';
import {
  SLOT_COLORS, additive, createFieldShell, createMotes, createRibbons, createRingPool, createSparkPool,
  glowTexture, jaggedArc, rand, springStep,
} from './common.js';
import { muzzleWorld } from '../tool.js';

// Grab tether from the emitter muzzle to the carried cell:
// - a bright core beam inside a wide soft sheath, plus twisting filaments (camera-facing ribbons);
// - GPU motes streaming along the beam into the cell and orbiting it;
// - crackling arcs that shed sparks;
// - a pulsing fresnel field round the cell, and a halo behind it;
// - one permanently allocated PointLight that flickers with the arcs (intensity 0 when idle).
// Pickup snaps the field on with a ring shockwave while motes rush in; drop pops the field, motes
// scatter. The cell lags the view in the sim, so its pose is read from the snapshot every frame.
// snapshot.cell may be null (cell being destroyed). Nothing here allocates per frame.
const FILAMENT_SEGMENTS = 14, BEAM_SEGMENTS = 12;

export function createTether(scene, opts = {}) {
  const low = !!opts.low, edge = opts.cellSize ?? 0.6;
  const FILAMENTS = low ? 2 : 3, ARCS = low ? 1 : 3;
  const glow = glowTexture();
  const ribbonMaterial = additive(glow, {vertexColors: true});
  const ribbons = createRibbons(FILAMENTS * FILAMENT_SEGMENTS + 2 * BEAM_SEGMENTS + ARCS * 6, ribbonMaterial);
  const motes = createMotes(low ? 36 : 110, low ? 14 : 44, {streamRadius: 0.06, orbitRadius: edge * 0.78,
    size: 0.03, color: 0x8ffff0});
  const sparks = createSparkPool(low ? 48 : 160);
  const rings = createRingPool(4);
  const shell = createFieldShell(edge * 1.1, SLOT_COLORS[0]);
  const haloMaterial = additive(glow, {color: 0});
  // Drawn through the cell centre with depth test on: the cell hides the middle, so it reads as a rim.
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), haloMaterial);
  halo.frustumCulled = false;
  const light = new THREE.PointLight(SLOT_COLORS[0], 0, 4.5, 2);
  light.castShadow = false;
  scene.add(ribbons.mesh, motes.mesh, sparks.mesh, rings.mesh, shell.mesh, halo, light);

  const teal = new THREE.Color(SLOT_COLORS[0]), white = new THREE.Color(1, 1, 1);
  const tint = teal.clone().lerp(white, 0.25), arcTint = teal.clone().lerp(white, 0.6);
  const core = teal.clone().lerp(white, 0.7).multiplyScalar(1.6), sheath = teal.clone().multiplyScalar(0.36);
  const from = new THREE.Vector3(), to = new THREE.Vector3(), dir = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), eye = new THREE.Vector3();
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const arcPoints = Array.from({length: 7}, () => new THREE.Vector3());
  const strength = {x: 0, v: 0}, pop = {x: 0, v: 0};
  // Mutable scalars live on one object and doubles reach helpers through fields: V8 boxes doubles
  // stored in closure slots or passed as call arguments, which would allocate every frame.
  const st = {flash: 0, time: 0, arcClock: 0, arcSeed: 0, u: 0, spread: 1, rush: 10, release: -1,
    releaseStrength: 0, wasOn: false, arcsLit: 0, s: 0, on: false, dt: 0};
  const style = ribbons.style, sp = sparks.p, rp = rings.p, mu = motes.uniforms;

  function unit(v) { // Vector3.normalize() passes its length through a call, which boxes it
    const l = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) || 1;
    v.x /= l; v.y /= l; v.z /= l;
  }
  // Point at st.u along filament k, twisting around the muzzle-to-cell line.
  function filamentPoint(out, k) {
    const u = st.u, angle = k * Math.PI * 2 / FILAMENTS + st.time * 5 + u * 7;
    const r = (0.025 + 0.02 * Math.sin(st.time * 3 + k * 2.1 + u * 9)) * Math.sin(Math.PI * u) * st.spread;
    const ca = Math.cos(angle) * r, sa = Math.sin(angle) * r;
    out.x = from.x + dir.x * u + e1.x * ca + e2.x * sa;
    out.y = from.y + dir.y * u + e1.y * ca + e2.y * sa;
    out.z = from.z + dir.z * u + e1.z * ca + e2.z * sa;
  }
  // Core and sheath follow a gentle travelling wave.
  function beamPoint(out) {
    const u = st.u, w = Math.sin(Math.PI * u) * 0.012 * Math.sin(st.time * 9 - u * 12);
    out.x = from.x + dir.x * u + e2.x * w;
    out.y = from.y + dir.y * u + e2.y * w;
    out.z = from.z + dir.z * u + e2.z * w;
  }
  // Burst of sparks round the cell; inward = -1 rushes them in, +1 scatters them.
  function burst(count, inward, speed, life) {
    for (let i = 0; i < count; i++) {
      let x = rand() * 2 - 1, y = rand() * 2 - 1, z = rand() * 2 - 1;
      const l = Math.sqrt(x * x + y * y + z * z) || 1;
      x /= l; y /= l; z /= l;
      const start = inward < 0 ? edge * 2.2 : edge * 0.55, v = speed * (0.6 + 0.8 * rand());
      sp.x = to.x + x * start; sp.y = to.y + y * start; sp.z = to.z + z * start;
      sp.vx = x * v * inward; sp.vy = y * v * inward; sp.vz = z * v * inward;
      sp.r = arcTint.r; sp.g = arcTint.g; sp.b = arcTint.b;
      sp.life = life * (0.6 + 0.6 * rand()); sp.size = 0.022;
      sp.drag = inward < 0 ? 0.5 : 2.2; sp.gravity = inward < 0 ? 0 : 0.35; sp.stretch = 0.035; sp.flicker = 0.4;
      sparks.emit();
    }
  }
  function ring(radius, life, width) {
    rp.x = to.x; rp.y = to.y; rp.z = to.z; rp.nx = rp.ny = rp.nz = 0;
    rp.r = core.r * 1.4; rp.g = core.g * 1.4; rp.b = core.b * 1.4;
    rp.radius = radius; rp.life = life; rp.width = width; rp.kind = 0; rp.flicker = 0;
    rings.emit();
  }

  function update(snapshot, frame, camera) {
    const dt = Math.min(Math.max(frame.dt || 0, 0), 0.1);
    st.dt = dt;
    st.time += dt;
    st.rush += dt;
    if (st.release >= 0) st.release += dt;
    const cell = snapshot.cell;
    const on = !!(snapshot.held && cell && cell.position);
    let picked = false, dropped = false;
    const events = frame.events || [];
    for (let k = 0; k < events.length; k++) {
      if (events[k].kind === 'pickup') picked = true;
      else if (events[k].kind === 'drop') dropped = true;
    }
    camera.getWorldPosition(eye);
    if (on || st.release < 0 || st.release > 0.5) { // a release burst stays where it happened
      muzzleWorld(camera, 1, from);
      if (cell?.position) to.fromArray(cell.position);
    }
    dir.subVectors(to, from);
    e1.crossVectors(dir, dir.y * dir.y < 0.9 * dir.lengthSq() ? up : e2.set(1, 0, 0));
    unit(e1);
    e2.crossVectors(dir, e1);
    unit(e2);

    if (on && (picked || !st.wasOn)) {
      st.flash = 1; st.rush = 0; st.release = -1;
      pop.x = 0.35; pop.v = 0;
      ring(edge * 1.9, 0.45, 0.07);
      burst(low ? 10 : 34, -1, 3.2, 0.32);
    }
    if (!on && st.wasOn) {
      st.release = 0;
      st.releaseStrength = Math.max(0.3, strength.x);
      if (dropped && cell?.position) {
        ring(edge * 1.5, 0.3, 0.12);
        burst(low ? 12 : 40, 1, 3, 0.45);
      }
    }
    st.wasOn = on;

    // Fade in on a spring close to the carry attraction; dissipate quickly on release.
    if (on) springStep(strength, 1, 12, 1, dt);
    else { strength.x *= Math.exp(-dt / 0.06); strength.v = 0; }
    springStep(pop, 0, 22, 0.35, dt);
    st.flash *= Math.exp(-dt / 0.15);
    const s = Math.min(1, Math.max(0, strength.x));
    const released = st.release >= 0 && st.release < 0.5;

    // GPU systems: uniforms only.
    mu.uTime.value = st.time;
    mu.uRush.value = st.rush;
    mu.uRelease.value = released ? st.release : -1;
    mu.uStrength.value = on ? s * (1 + 0.8 * st.flash) : released ? st.releaseStrength : 0;
    mu.uFrom.value.copy(from);
    mu.uTo.value.copy(to);
    mu.uE1.value.copy(e1);
    mu.uE2.value.copy(e2);
    sparks.update(st.time);
    rings.update(st.time);
    const shellPop = released ? st.release / 0.25 : 0;
    shell.uniforms.uTime.value = st.time;
    shell.uniforms.uStrength.value = on ? s * (0.75 + 0.25 * Math.sin(st.time * 6.5)) : 0;
    shell.uniforms.uFlash.value = on ? st.flash * 0.7 : released ? Math.max(0, 1 - shellPop) * 0.7 * st.releaseStrength : 0;
    shell.mesh.position.copy(to);
    if (cell?.quaternion) shell.mesh.quaternion.fromArray(cell.quaternion);
    const sc = 1 + pop.x + (released ? Math.min(1, shellPop) * 0.3 : 0);
    shell.mesh.scale.x = shell.mesh.scale.y = shell.mesh.scale.z = sc;

    ribbons.begin();
    if (s < 0.004 || !cell?.position) {
      ribbons.end();
      haloMaterial.color.setRGB(0, 0, 0);
      light.intensity = released && st.release < 0.2 ? st.releaseStrength * 5 * Math.exp(-st.release / 0.06) : 0;
      light.position.copy(to);
      return;
    }
    // Released tethers spread out as they fade.
    st.spread = on ? 1 : 1 + (1 - s) * 3;
    st.s = s;
    st.on = on;
    drawBeam();
    drawArcs();
    ribbons.end();
    sparks.update(st.time); // flush sparks shed this frame

    const pulse = 0.8 + 0.2 * Math.sin(st.time * 6.5);
    halo.position.copy(to);
    halo.quaternion.copy(camera.quaternion);
    const hs = (1.35 + 0.1 * pulse) * (on ? 1 : st.spread * 0.6) * edge / 0.6;
    halo.scale.x = halo.scale.y = halo.scale.z = hs;
    const hk = s * 0.26 * pulse + st.flash * 0.35;
    haloMaterial.color.r = teal.r * hk; haloMaterial.color.g = teal.g * hk; haloMaterial.color.b = teal.b * hk;
    light.position.copy(to); // inside the cell: lights the room, not a hot spot on the near face
    light.intensity = s * (2.6 + 3 * st.flash + 0.7 * st.arcsLit * (0.6 + 0.4 * rand())) * pulse;
  }

  function drawBeam() {
    const s = st.s, spread = st.spread, k = s * (0.45 + 0.6 * st.flash);
    // Sheath then core: wide and dim, then thin and hot. Both taper toward the muzzle.
    for (let pass = 0; pass < 2; pass++) {
      const c = pass ? core : sheath, w = pass ? 0.016 : 0.12;
      st.u = 0;
      beamPoint(p0);
      for (let i = 1; i <= BEAM_SEGMENTS; i++) {
        const u = i / BEAM_SEGMENTS;
        st.u = u;
        beamPoint(p1);
        const pulse = k * (0.8 + 0.2 * Math.sin(st.time * 30 - u * 25));
        style.width = w * (0.22 + 0.78 * u) * spread;
        style.r = c.r * pulse; style.g = c.g * pulse; style.b = c.b * pulse;
        ribbons.segment(p0, p1, eye);
        p0.copy(p1);
      }
    }
    for (let f = 0; f < FILAMENTS; f++) {
      st.u = 0;
      filamentPoint(p0, f);
      for (let i = 1; i <= FILAMENT_SEGMENTS; i++) {
        const u = i / FILAMENT_SEGMENTS;
        st.u = u;
        filamentPoint(p1, f);
        const shimmer = k * 0.8 * (0.7 + 0.3 * Math.sin(st.time * 23 - u * 18 + f * 2));
        style.width = 0.003 + 0.005 * u;
        style.r = tint.r * shimmer; style.g = tint.g * shimmer; style.b = tint.b * shimmer;
        ribbons.segment(p0, p1, eye);
        p0.copy(p1);
      }
    }
  }

  // Arcs crackle in and out near the cell; each new shape sheds a few sparks.
  function drawArcs() {
    const s = st.s, on = st.on;
    st.arcClock -= st.dt;
    const reshape = st.arcClock <= 0;
    if (reshape) { st.arcClock = 0.045; st.arcSeed = rand(); }
    st.arcsLit = 0;
    for (let a = 0; a < ARCS; a++) {
      if (((st.arcSeed * 7 + a * 0.37) % 1) < 0.4) continue;
      st.arcsLit++;
      st.u = 0.62 + 0.11 * a;
      filamentPoint(p0, a % FILAMENTS);
      const side = (a % 2 ? 1 : -1) * edge * 0.38, lift = edge * 0.3 * Math.sin(st.time * 11 + a * 2);
      p1.x = to.x + e1.x * side + e2.x * lift;
      p1.y = to.y + e1.y * side + e2.y * lift;
      p1.z = to.z + e1.z * side + e2.z * lift;
      jaggedArc(arcPoints, 6, p0, p1, 0.07, e2, 0.03);
      style.width = 0.005;
      style.r = arcTint.r * s * 1.3; style.g = arcTint.g * s * 1.3; style.b = arcTint.b * s * 1.3;
      for (let i = 0; i < 6; i++) ribbons.segment(arcPoints[i], arcPoints[i + 1], eye);
      if (reshape && on) {
        const n = low ? 1 : 3;
        for (let j = 0; j < n; j++) {
          const q = arcPoints[1 + Math.floor(rand() * 5)];
          sp.x = q.x; sp.y = q.y; sp.z = q.z;
          sp.vx = (rand() - 0.5) * 2.4; sp.vy = rand() * 1.6 - 0.3; sp.vz = (rand() - 0.5) * 2.4;
          sp.r = arcTint.r; sp.g = arcTint.g; sp.b = arcTint.b;
          sp.life = 0.25 + rand() * 0.3; sp.size = 0.016; sp.drag = 1.5; sp.gravity = 0.5; sp.stretch = 0.03; sp.flicker = 0.5;
          sparks.emit();
        }
      }
    }
  }

  function dispose() {
    scene.remove(ribbons.mesh, motes.mesh, sparks.mesh, rings.mesh, shell.mesh, halo, light);
    ribbons.dispose();
    ribbonMaterial.dispose();
    motes.dispose();
    sparks.dispose();
    rings.dispose();
    shell.dispose();
    halo.geometry.dispose();
    haloMaterial.dispose();
    glow.dispose();
    light.dispose();
  }
  return {update, dispose, light, ribbons, motes, sparks, rings, shell};
}
