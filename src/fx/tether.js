import * as THREE from 'three';
import { SLOT_COLORS, additive, createRibbons, glowTexture, jaggedArc, rand, springStep } from './common.js';
import { muzzleWorld } from '../tool.js';

// Grab tether: filaments from the emitter muzzle to the carried cell, a few arcs, a halo behind the
// cell and one permanently allocated PointLight (intensity 0 when idle). The cell lags the view in
// the sim, so its position is read from the snapshot every frame. snapshot.cell may be null.
const FILAMENT_SEGMENTS = 14;

export function createTether(scene, opts = {}) {
  const low = !!opts.low;
  const FILAMENTS = low ? 2 : 3, ARCS = low ? 0 : 2;
  const glow = glowTexture();
  const ribbonMaterial = additive(glow, {vertexColors: true});
  const ribbons = createRibbons(FILAMENTS * FILAMENT_SEGMENTS + ARCS * 6, ribbonMaterial);
  const haloMaterial = additive(glow, {color: 0});
  // Drawn through the cell centre with depth test on: the cell hides the middle, so it reads as a rim.
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), haloMaterial);
  halo.frustumCulled = false;
  const light = new THREE.PointLight(SLOT_COLORS[0], 0, 3.5, 2);
  light.castShadow = false;
  scene.add(ribbons.mesh, halo, light);

  const teal = new THREE.Color(SLOT_COLORS[0]), white = new THREE.Color(1, 1, 1);
  const tint = teal.clone().lerp(white, 0.25), arcTint = teal.clone().lerp(white, 0.5).multiplyScalar(0.9);
  const from = new THREE.Vector3(), to = new THREE.Vector3(), dir = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), eye = new THREE.Vector3();
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const arcPoints = Array.from({length: 7}, () => new THREE.Vector3());
  const strength = {x: 0, v: 0};
  // Mutable scalars live on one object: V8 updates double fields in place, closure slots would box.
  // Doubles are also handed to helpers through fields rather than arguments, for the same reason.
  const st = {flash: 0, time: 0, arcClock: 0, arcSeed: 0, u: 0, spread: 1};
  const style = ribbons.style;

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

  function update(snapshot, frame, camera) {
    const dt = Math.min(Math.max(frame.dt || 0, 0), 0.1);
    st.time += dt;
    const events = frame.events || [];
    for (let k = 0; k < events.length; k++) {
      if (events[k].kind === 'pickup') st.flash = 1;
      else if (events[k].kind === 'drop') st.flash = 0;
    }
    const cell = snapshot.cell;
    const on = !!(snapshot.held && cell && cell.position);
    // Fade in on a spring close to the carry attraction; dissipate quickly on release.
    if (on) springStep(strength, 1, 12, 1, dt);
    else { strength.x *= Math.exp(-dt / 0.06); strength.v = 0; }
    st.flash *= Math.exp(-dt / 0.12);
    const s = Math.min(1, Math.max(0, strength.x));
    ribbons.begin();
    if (s < 0.004 || !cell?.position) {
      ribbons.end();
      haloMaterial.color.setRGB(0, 0, 0);
      light.intensity = 0;
      return;
    }
    camera.getWorldPosition(eye);
    muzzleWorld(camera, 1, from);
    to.fromArray(cell.position);
    dir.subVectors(to, from);
    e1.crossVectors(dir, dir.y * dir.y < 0.9 * dir.lengthSq() ? up : e2.set(1, 0, 0));
    unit(e1);
    e2.crossVectors(dir, e1);
    unit(e2);
    // Released tethers spread out as they fade.
    const spread = on ? 1 : 1 + (1 - s) * 3;
    st.spread = spread;
    const k = s * (0.4 + 0.5 * st.flash);
    for (let f = 0; f < FILAMENTS; f++) {
      st.u = 0;
      filamentPoint(p0, f);
      for (let i = 1; i <= FILAMENT_SEGMENTS; i++) {
        const u = i / FILAMENT_SEGMENTS;
        st.u = u;
        filamentPoint(p1, f);
        const shimmer = k * (0.75 + 0.25 * Math.sin(st.time * 23 - u * 18 + f * 2));
        style.width = 0.003 + 0.005 * u;
        style.r = tint.r * shimmer; style.g = tint.g * shimmer; style.b = tint.b * shimmer;
        ribbons.segment(p0, p1, eye);
        p0.copy(p1);
      }
    }
    // Small arcs near the cell, crackling in and out.
    st.arcClock -= dt;
    if (st.arcClock <= 0) { st.arcClock = 0.05; st.arcSeed = rand(); }
    for (let a = 0; a < ARCS; a++) {
      if (((st.arcSeed * 7 + a * 0.37) % 1) < 0.45) continue;
      st.u = a ? 0.82 : 0.7;
      filamentPoint(p0, a);
      const side = a ? 0.22 : -0.22, lift = 0.15 * Math.sin(st.time * 11 + a);
      p1.x = to.x + e1.x * side + e2.x * lift;
      p1.y = to.y + e1.y * side + e2.y * lift;
      p1.z = to.z + e1.z * side + e2.z * lift;
      jaggedArc(arcPoints, 6, p0, p1, 0.06, e2, 0.03);
      style.width = 0.004;
      style.r = arcTint.r * s; style.g = arcTint.g * s; style.b = arcTint.b * s;
      for (let i = 0; i < 6; i++) ribbons.segment(arcPoints[i], arcPoints[i + 1], eye);
    }
    ribbons.end();

    const pulse = 0.8 + 0.2 * Math.sin(st.time * 6.5);
    halo.position.copy(to);
    halo.quaternion.copy(camera.quaternion);
    halo.scale.setScalar((1.25 + 0.08 * pulse) * (on ? 1 : spread * 0.6));
    haloMaterial.color.copy(teal).multiplyScalar(s * 0.22 * pulse + st.flash * 0.25);
    light.position.lerpVectors(to, from, 0.25);
    light.intensity = s * (1.4 + 1.5 * st.flash) * pulse;
  }

  function dispose() {
    scene.remove(ribbons.mesh, halo, light);
    ribbons.dispose();
    ribbonMaterial.dispose();
    halo.geometry.dispose();
    haloMaterial.dispose();
    glow.dispose();
    light.dispose();
  }
  return {update, dispose, light, ribbons};
}
