import * as THREE from 'three';
import { loadGun } from './gun.js';
import {
  SLOT_COLORS, additive, createMotes, createRibbons, createSparkPool, glowTexture, jaggedArc, rand, springIntegral, springStep,
} from './fx/common.js';

const clamp = THREE.MathUtils.clamp;
const FOV = 48;
// Muzzle tip in instrument space (local -Z points down the barrel).
const MUZZLE = new THREE.Vector3(0, 0, -0.39);

// Calibrated relative to the original overlay pose. The firing ray stays centered.
const pitch = 0.184 - THREE.MathUtils.degToRad(10);
const yaw = 0.44 - THREE.MathUtils.degToRad(18);
function basePose(object, aspect, dip) {
  object.scale.setScalar(1.11 * Math.min(1, aspect / 1.45));
  object.position.set(0.253 * aspect - 0.20, -0.291 - 0.096 * dip, -0.71);
  object.rotation.set(pitch - dip * 0.13, yaw, -0.07);
}

// World point that sits on screen where the viewmodel muzzle is drawn, `depth` metres in front of
// the main camera. Shot tracers and the tether start here; the firing ray itself never changes.
const pose = new THREE.Object3D(), view = new THREE.Vector3();
const ndc = {aspect: NaN, dip: NaN, x: 0, y: 0}; // cached per aspect and dip
export function muzzleWorld(camera, dip, out, depth = 0.5) {
  const aspect = camera.aspect || 16 / 9;
  if (aspect !== ndc.aspect || dip !== ndc.dip) {
    basePose(pose, aspect, dip);
    pose.updateMatrix();
    view.copy(MUZZLE).applyMatrix4(pose.matrix);
    const t = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    ndc.x = view.x / (-view.z * t * aspect);
    ndc.y = view.y / (-view.z * t);
    ndc.aspect = aspect;
    ndc.dip = dip;
  }
  const m = Math.tan(THREE.MathUtils.degToRad((camera.fov || 70) / 2)) * depth;
  out.x = ndc.x * m * aspect;
  out.y = ndc.y * m;
  out.z = -depth;
  return out.applyMatrix4(camera.matrixWorld);
}

// Viewmodel motion: pure state, no rendering, so tests can drive it at any frame rate.
// Units: metres and radians in overlay-camera space. All springs use the closed-form step.
export function createToolMotion(opts = {}) {
  const reduced = opts.reducedMotion ?? !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const sway = reduced ? 0.08 : 1, heavy = reduced ? 0.5 : 1;
  const jumpGain = reduced ? 1 : 1.65;
  const S = () => ({x: 0, v: 0});
  const body = {x: S(), y: S(), z: S()}, look = {x: S(), y: S()};
  const land = S(), recoil = S(), dip = S(), walk = S();
  const lenses = [0, 1].map(() => ({kick: S(), flare: 0, flicker: 0, lit: 0}));
  // Articulated emitter: counter-rotating rib rings, a split shroud that flares open, a sliding core.
  const spinRate = {x: 0.7, v: 0}, spin = S(), shroud = S(), shroudLag = S(), core = S(), roll = S(), stutter = S();
  const out = {position: new THREE.Vector3(), rotation: new THREE.Vector3(), dip: 0, recoil: 0,
    muzzle: 0, muzzleColor: 0, arcs: 0, arcSlot: 0, shots: 0, lands: 0, lenses,
    ringA: 0, ringB: 0, shroudL: 0, shroudR: 0, core: 0, heat: 0, time: 0};
  let spinTarget = 0, ringPhase = 0, heat = 0;
  let phase = 0, time = 0, primed = false, sawLand = false;
  let yaw = 0, pitch = 0, vr = 0, vf = 0, vy = 0, speed = 0, held = 0, grounded = true;

  function shot(event) {
    const i = event.slot === 1 ? 1 : 0, lens = lenses[i];
    const blocked = event.result === 'blocked', rejected = event.result === 'rejected';
    const k = blocked ? 0.3 : rejected ? 0.75 : 1;
    recoil.v += 95 * k * heavy;                                   // punchier backward kick
    roll.v += (out.shots % 2 ? 1 : -1) * 1.1 * k * heavy;         // short secondary roll
    if (blocked) stutter.v += 0.9 * heavy;                        // dry stutter instead of a kick
    core.v += 1.5 * k;                                            // core slides back into the barrel
    shroud.v += blocked ? 3 : 13 * k;                             // shroud flares open
    spinTarget += blocked ? 0.5 : 2.6 * k;                        // rib rings whip round
    heat += blocked ? 0.04 : 0.3;
    lens.kick.v += blocked ? 0.25 : 0.66;
    lens.flare = Math.max(lens.flare, blocked ? 0.25 : rejected ? 0.7 : 1);
    lens.flicker = rejected || blocked ? 1 : 0;
    out.muzzle = blocked ? 0.3 : rejected ? 0.85 : 1;
    out.muzzleColor = blocked ? -1 : i;
    out.arcs = blocked ? 0.24 : rejected ? 0.18 : 0.12;
    out.arcSlot = i;
    out.shots++;
  }
  function landing(speed) {
    land.v -= Math.min(speed, 11) * 0.05 * heavy * jumpGain;
    shroud.v += Math.min(speed, 11) * 0.35 * sway;
    out.lands++;
  }

  function update(snapshot, frame) {
    const dt = clamp(frame.dt || 0, 0, 0.05);
    time += dt;
    const p = snapshot.player || {};
    const v = p.velocity || [0, 0, 0];
    // Integrate over the elapsed interval with the previous frame's inputs (zero-order hold),
    // then apply this frame's impulses. Impulses therefore land at the same time at any frame rate.
    springStep(walk, grounded ? Math.min(speed / 5, 1) : 0, 8, 1, dt);
    // Cap at two sway cycles per second, even on speed gel.
    phase += Math.min(speed, 5) * dt * Math.PI / 1.25;
    springStep(body.x, 0, 9, 0.75, dt);
    springStep(body.y, grounded ? 0 : clamp(-vy * 0.002, -0.012, 0.012) * sway * jumpGain, 6, 0.8, dt);
    springStep(body.z, 0, 9, 0.75, dt);
    springStep(look.x, 0, 11, 0.7, dt);
    springStep(look.y, 0, 11, 0.7, dt);
    springStep(land, 0, 14, 0.55, dt);
    springStep(recoil, 0, 40, 0.45, dt);
    springStep(dip, held, 13, 1, dt);
    ringPhase += springIntegral(spinRate, held ? 7 : 0.7, 4, dt);
    springStep(spinRate, held ? 7 : 0.7, 4, 1, dt);
    springStep(spin, spinTarget, 9, 1, dt);
    springStep(shroud, held ? 0.15 + 0.05 * Math.sin(time * 2.6) : 0, 22, 0.42, dt);
    springStep(shroudLag, 0, 12, 0.5, dt);
    springStep(core, 0, 35, 0.5, dt);
    springStep(roll, 0, 34, 0.5, dt);
    springStep(stutter, 0, 70, 0.2, dt);
    heat *= Math.exp(-dt / 1.2);
    for (let i = 0; i < 2; i++) {
      springStep(lenses[i].kick, 0, 30, 0.5, dt);
      lenses[i].flare *= Math.exp(-dt / 0.07);
      lenses[i].lit = snapshot.slots?.[i] ? 1 : 0;
    }
    out.muzzle *= Math.exp(-dt / 0.035);
    out.arcs = Math.max(0, out.arcs - dt);

    let teleported = !primed, landSpeed = 0;
    for (let k = 0; k < frame.events.length; k++) {
      const e = frame.events[k];
      if (e.kind === 'shot') shot(e);
      else if (e.kind === 'land') { sawLand = true; landSpeed = Math.max(landSpeed, e.speed || 0); }
      else if (e.kind === 'fall' || (e.kind === 'transfer' && e.sourceId === 'player')) teleported = true;
    }
    const nyaw = p.yaw ?? 0, npitch = p.pitch ?? 0, ngrounded = p.grounded ?? true;
    const nvr = v[0] * Math.cos(nyaw) - v[2] * Math.sin(nyaw);
    const nvf = -v[0] * Math.sin(nyaw) - v[2] * Math.cos(nyaw);
    if (!teleported) {
      // Look sway: the instrument trails the view. Deltas are wrapped and clamped against jumps.
      const dyaw = clamp(Math.atan2(Math.sin(nyaw - yaw), Math.cos(nyaw - yaw)), -0.25, 0.25);
      const dpitch = clamp(npitch - pitch, -0.25, 0.25);
      look.y.v -= dyaw * 2.4 * sway;
      look.x.v -= dpitch * 2.4 * sway;
      body.x.v += dyaw * 0.03 * sway;
      shroudLag.v -= dyaw * 3 * sway;
      // Inertia: velocity changes push the instrument the other way.
      body.x.v -= (nvr - vr) * 0.025 * sway;
      body.z.v += (nvf - vf) * 0.025 * sway;
      if (grounded && !ngrounded && v[1] > 1) body.y.v -= 0.1 * sway * jumpGain; // takeoff lag
      // Landing: the sim event wins; the grounded edge is only a fallback until the sim sends 'land'.
      if (landSpeed > 0) landing(landSpeed);
      else if (!sawLand && !grounded && ngrounded && vy < -2) landing(-vy);
    }
    primed = true;
    yaw = nyaw; pitch = npitch; vr = nvr; vf = nvf; grounded = ngrounded;
    vy = v[1];
    speed = Math.hypot(v[0], v[2]);
    held = snapshot.held || snapshot.holding || snapshot.won ? 1 : 0;

    const stride = clamp(walk.x, 0, 1) * sway, s = Math.sin(phase);
    const a = stride * 0.6;
    const breath = Math.sin(time * Math.PI * 2 / 4.5) * sway * (1 - stride);
    const r = recoil.x;
    out.position.set(
      clamp(body.x.x + a * 0.008 * s + stutter.x * 0.004, -0.05, 0.05),
      clamp(body.y.x + land.x - a * 0.0055 * Math.cos(2 * phase) + breath * 0.0012 + r * 0.012, -0.05, 0.05),
      clamp(body.z.x + r * 0.055, -0.05, 0.085));
    out.rotation.set(
      clamp(look.x.x + land.x * 1.5 + breath * 0.003 + r * 0.09 + stutter.x * 0.02, -0.12, 0.17),
      clamp(look.y.x, -0.1, 0.1),
      clamp(look.y.x * 0.5 + a * 0.01 * s - body.x.x * 0.6 + roll.x, -0.12, 0.12));
    out.dip = dip.x;
    out.recoil = r;
    out.ringA = ringPhase + spin.x;
    out.ringB = -0.7 * ringPhase - 0.8 * spin.x;
    const flutter = a * 0.03 * s + body.y.x * 2;
    out.shroudL = clamp(shroud.x + shroudLag.x + flutter, -0.05, 0.6);
    out.shroudR = clamp(shroud.x - shroudLag.x + flutter, -0.05, 0.6);
    out.core = clamp(core.x, -0.01, 0.04);
    out.heat = heat;
    out.time = time;
    return out;
  }
  return {update, state: out};
}

// Independent viewmodel pass. The simulation owns the firing ray and all hit tests.
export function createTool(renderer, opts = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.025, 3);
  const tool = new THREE.Group();
  scene.add(tool, new THREE.HemisphereLight(0xe2f3ff, 0x8d745f, 1.25));
  const key = new THREE.DirectionalLight(0xfff4db, 3.4);
  key.position.set(-2, 4, 1);
  const rim = new THREE.DirectionalLight(0x9fdbff, 4);
  rim.position.set(2, 1, -3);
  scene.add(key, rim);

  const core = new THREE.Group();
  tool.add(core);
  let gun, disposed = false;
  const ready = typeof window === 'undefined' ? Promise.resolve() :
    loadGun(opts.manager).then(model => {
      if (disposed) return release(model.group);
      gun = model;
      tool.add(gun.group);
    });

  // Discharge: a flare at the muzzle and branching arcs between collars, rails and lenses.
  // Both stay in the scene from the first frame with zero intensity, so nothing compiles mid-fight.
  const glow = glowTexture();
  const flashMaterial = additive(glow, {color: 0, depthTest: false});
  const flash = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), flashMaterial);
  flash.position.copy(MUZZLE);
  flash.renderOrder = 2;
  flash.frustumCulled = false;
  core.add(flash);
  // Motes circling the lenses while carrying, and vent puffs from the shroud gap after rapid fire.
  const lensMotes = createMotes(0, opts.low ? 8 : 20, {orbitRadius: 0.05, size: 0.007, color: 0x9ffff2});
  lensMotes.uniforms.uRush.value = 100;
  tool.add(lensMotes.mesh);
  const vents = createSparkPool(opts.low ? 24 : 64, 0.15);
  scene.add(vents.mesh); // camera space: puffs drift free of the instrument's sway
  const ventAt = new THREE.Vector3();
  const ventState = {acc: 0};
  const arcMaterial = additive(glow, {vertexColors: true});
  const ribbons = opts.low ? null : createRibbons(48, arcMaterial);
  if (ribbons) tool.add(ribbons.mesh);
  const points = Array.from({length: 9}, () => new THREE.Vector3());
  const A = new THREE.Vector3(), B = new THREE.Vector3(), out = new THREE.Vector3();
  const eye = new THREE.Vector3(), tint = new THREE.Color(), white = new THREE.Color(1, 1, 1);
  // Link the corners of the actual central tube to its metal collars.
  const anchors = [
    [[0.024, 0.024, -0.218], [0.024, 0.024, -0.065]],
    [[0.032, 0.006, -0.212], [0.033, 0.006, -0.061]],
    [[0, 0.066, -0.279], [0.033, 0.035, -0.225]],
  ];
  let arcClock = 0;
  function drawArcs(state, dt) {
    ribbons.begin();
    arcClock -= dt;
    if (state.arcs > 0) {
      if (arcClock > 0) return; // hold the last shape until the next crackle tick
      arcClock = 1 / 45;
      const s = state.arcSlot ? 1 : -1, fade = Math.min(1, state.arcs / 0.06);
      tint.setHex(SLOT_COLORS[state.arcSlot]).lerp(white, 0.45).multiplyScalar(1.6 * fade);
      eye.set(0, 0, 0);
      tool.worldToLocal(eye);
      for (const [from, to] of anchors) {
        if (Math.random() < 0.25) continue; // crackle: arcs drop in and out
        A.fromArray(from); A.x *= s; A.x += (Math.random() - 0.5) * 0.01;
        B.fromArray(to); B.x *= s; B.y += (Math.random() - 0.5) * 0.008;
        out.set(A.x + B.x, 0.12, 0).normalize();
        jaggedArc(points, 8, A, B, 0.012, out, 0.005);
        Object.assign(ribbons.style, {width: 0.0035, r: tint.r, g: tint.g, b: tint.b});
        for (let i = 0; i < 8; i++) ribbons.segment(points[i], points[i + 1], eye);
        // one short branch off a midpoint
        const k = 2 + Math.floor(Math.random() * 4);
        A.copy(points[k]);
        B.set(A.x + s * 0.012, A.y + 0.016, A.z + (Math.random() - 0.5) * 0.03);
        jaggedArc(points, 3, A, B, 0.01, out, 0.003);
        Object.assign(ribbons.style, {width: 0.0016, r: tint.r * 0.7, g: tint.g * 0.7, b: tint.b * 0.7});
        for (let i = 0; i < 3; i++) ribbons.segment(points[i], points[i + 1], eye);
      }
    }
    ribbons.end();
  }

  const motion = createToolMotion(opts);

  const size = new THREE.Vector2();
  function render(snapshot, frame, active) {
    const f = active ? frame : {...frame, dt: 0};
    const state = motion.update(snapshot, f);
    const delta = clamp(f.dt || 0, 0, 0.05);
    scene.environment = opts.environment?.() ?? null;
    scene.environmentIntensity = 0.6;
    gun?.animate(state, SLOT_COLORS[state.muzzleColor === 1 ? 1 : 0]);
    const m = state.muzzle;
    if (m > 0.01) {
      const color = state.muzzleColor < 0 ? 0x9fb4c0 : SLOT_COLORS[state.muzzleColor];
      flashMaterial.color.setHex(color).lerp(white, 0.35).multiplyScalar(m * (0.75 + 0.5 * Math.random()) * 2);
      flash.scale.setScalar(0.07 + 0.2 * m);
    } else if (state.dip > 0.02) {
      // carrying: a soft teal glow breathes at the emitter
      const g = state.dip * (0.32 + 0.08 * Math.sin(state.time * 9) + 0.04 * Math.sin(state.time * 31));
      flashMaterial.color.setHex(SLOT_COLORS[0]).multiplyScalar(g);
      flash.scale.setScalar(0.16);
    } else flashMaterial.color.setRGB(0, 0, 0);
    const heat = Math.min(1, state.heat);
    core.position.z = state.core;
    lensMotes.uniforms.uTime.value = state.time;
    lensMotes.uniforms.uStrength.value = state.dip * 1.4;
    lensMotes.uniforms.uTo.value.set(0, 0.01, -0.14);
    renderer.getDrawingBufferSize(size);
    if (!size.y || !size.x) return;
    const aspect = size.x / size.y;
    if (aspect !== camera.aspect) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    }
    basePose(tool, aspect, state.dip);
    tool.position.add(state.position);
    tool.rotation.x += state.rotation.x;
    tool.rotation.y += state.rotation.y;
    tool.rotation.z += state.rotation.z;
    tool.updateMatrixWorld();
    // Billboard the muzzle flare toward the overlay camera.
    flash.quaternion.copy(tool.quaternion).invert();
    flash.rotateZ(Math.random() * Math.PI);
    if (ribbons) drawArcs(state, delta);
    // Vent puffs from the gap between the shroud halves once the ribs are hot.
    ventState.acc += Math.max(0, heat - 0.45) * delta * 60;
    while (ventState.acc >= 1) {
      ventState.acc -= 1;
      ventAt.set((rand() - 0.5) * 0.05, 0.1, -0.22 - rand() * 0.11);
      tool.localToWorld(ventAt);
      const p = vents.p;
      p.x = ventAt.x; p.y = ventAt.y; p.z = ventAt.z;
      p.vx = (rand() - 0.5) * 0.03; p.vy = 0.05 + rand() * 0.05; p.vz = (rand() - 0.5) * 0.03;
      const g = 0.16 + 0.14 * heat;
      p.r = g * 1.1; p.g = g; p.b = g * 0.9;
      p.life = 0.5 + rand() * 0.5; p.size = 0.012 + rand() * 0.012;
      p.drag = 1.2; p.gravity = -0.01; p.stretch = 0; p.flicker = 0.2;
      vents.emit();
    }
    vents.update(state.time);
    const autoClear = renderer.autoClear;
    try {
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(scene, camera);
    } finally {
      renderer.autoClear = autoClear;
    }
  }
  function release(root) {
    const owned = new Set();
    root.traverse(o => {
      if (o.geometry) owned.add(o.geometry);
      if (o.material) {
        owned.add(o.material);
        for (const v of Object.values(o.material)) if (v?.isTexture) owned.add(v);
      }
    });
    for (const r of owned) r.dispose();
  }
  function dispose() {
    disposed = true;
    if (!ribbons) arcMaterial.dispose();
    release(scene);
    scene.clear();
  }
  return {render, dispose, motion, vents, ready};
}
