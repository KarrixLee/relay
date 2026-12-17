import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  SLOT_COLORS, additive, createMotes, createRibbons, createSparkPool, glowTexture, jaggedArc, rand, springIntegral, springStep,
} from './fx/common.js';

const clamp = THREE.MathUtils.clamp;
const FOV = 48;
// Muzzle tip in instrument space (local -Z points down the barrel).
const MUZZLE = new THREE.Vector3(0, 0, -0.39);

// Rest pose of the instrument in the overlay camera. Motion layers are added on top.
function basePose(object, aspect, dip) {
  object.scale.setScalar(Math.min(1, aspect / 1.45));
  object.position.set(0.236 * aspect, -0.285 - 0.128 * dip, -0.8);
  object.rotation.set(0.165 - dip * 0.18, 0.415, -0.12);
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
    land.v -= Math.min(speed, 11) * 0.05 * heavy;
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
    phase += speed * dt * Math.PI / 0.75; // one half-cycle per 0.75 m footstep
    springStep(body.x, 0, 9, 0.75, dt);
    springStep(body.y, grounded ? 0 : clamp(-vy * 0.002, -0.012, 0.012) * sway, 6, 0.8, dt);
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
      if (grounded && !ngrounded && v[1] > 1) body.y.v -= 0.1 * sway; // takeoff lag
      // Landing: the sim event wins; the grounded edge is only a fallback until the sim sends 'land'.
      if (landSpeed > 0) landing(landSpeed);
      else if (!sawLand && !grounded && ngrounded && vy < -2) landing(-vy);
    }
    primed = true;
    yaw = nyaw; pitch = npitch; vr = nvr; vf = nvf; grounded = ngrounded;
    vy = v[1];
    speed = Math.hypot(v[0], v[2]);
    held = snapshot.held || snapshot.won ? 1 : 0;

    const a = clamp(walk.x, 0, 1) * sway, s = Math.sin(phase);
    const breath = Math.sin(time * Math.PI * 2 / 4.5) * sway * (1 - a);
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

  const finish = (color, metalness, roughness) =>
    new THREE.MeshStandardMaterial({color, metalness, roughness});
  const body = finish(0x323b42, 0.44, 0.41);
  const metal = finish(0xb69e7e, 0.56, 0.34);
  const rubber = finish(0x10161a, 0.1, 0.66);
  const rail = finish(0x72828b, 0.61, 0.3);
  // Rib rings glow with heat after rapid fire and hum teal while carrying.
  const ribs = finish(0x3a454d, 0.5, 0.38);
  const shell = finish(0x5f6c74, 0.62, 0.3);
  shell.side = THREE.DoubleSide;
  // Bake fixed pieces into a few draws; moving parts go to their own baked groups.
  // Local -Z points down the instrument.
  let parts = new Map();
  function add(material, geometry, x, y, z, rx = 0, ry = 0, rz = 0) {
    geometry.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
    if (!parts.has(material)) parts.set(material, []);
    parts.get(material).push(geometry.index ? geometry.toNonIndexed() : geometry);
    if (geometry.index) geometry.dispose();
  }
  function bake(group) {
    for (const [material, pieces] of parts) {
      group.add(new THREE.Mesh(mergeGeometries(pieces), material));
      pieces.forEach(piece => piece.dispose());
    }
    parts = new Map();
    return group;
  }
  function block(material, size, radius, ...pose) {
    add(material, new RoundedBoxGeometry(...size, 1, radius), ...pose);
  }
  block(rubber, [0.16, 0.22, 0.25], 0.025, 0, -0.116, 0.13, -0.24);
  block(body, [0.212, 0.163, 0.427], 0.03, 0, 0, 0.027);
  block(rubber, [0.222, 0.17, 0.06], 0.026, 0, 0, 0.219);
  block(metal, [0.224, 0.174, 0.036], 0.022, 0, 0, 0.173);
  block(rail, [0.197, 0.145, 0.036], 0.023, 0, 0, 0.249);
  block(rubber, [0.175, 0.124, 0.025], 0.02, 0, 0, 0.262);
  // Short octagonal optical barrel with alternating heat sinks and locking collars.
  const cylinder = (material, z, radius, length) =>
    add(material, new THREE.CylinderGeometry(radius, radius, length, 8), 0, 0, z, Math.PI / 2, 0, Math.PI / 8);
  cylinder(rubber, -0.257, 0.079, 0.205);
  for (const side of [-1, 1]) {
    block(metal, [0.015, 0.089, 0.258], 0.007, side * 0.106, 0.004, -0.009);
    block(rubber, [0.012, 0.068, 0.192], 0.005, side * 0.111, 0.004, -0.011);
    for (let i = 0; i < 9; i++) {
      block(body, [0.012, 0.065, 0.012], 0.003, side * 0.116, 0.004, -0.093 + i * 0.02, -0.29);
    }
    for (const z of [-0.123, 0.103]) {
      add(rail, new THREE.CylinderGeometry(0.008, 0.008, 0.007, 6), side * 0.114, 0.004, z, 0, 0, Math.PI / 2);
    }
    block(rail, [0.013, 0.017, 0.24], 0.004, side * 0.077, 0.078, -0.03);
  }
  block(rubber, [0.139, 0.03, 0.276], 0.014, 0, 0.084, -0.009);
  block(metal, [0.009, 0.013, 0.246], 0.004, 0, 0.101, -0.009);
  const lenses = SLOT_COLORS.map((color, i) => {
    const material = finish(color, 0.18, 0.2);
    material.emissive.setHex(color);
    const lens = new THREE.Mesh(new RoundedBoxGeometry(0.039, 0.019, 0.144, 2, 0.009), material);
    lens.position.set((i ? 1 : -1) * 0.034, 0.1, 0);
    tool.add(lens);
    return lens;
  });
  bake(tool);
  // Counter-rotating rib rings round the barrel (front collar rides with set A).
  const ringA = new THREE.Group(), ringB = new THREE.Group();
  cylinder(metal, -0.19, 0.103, 0.047);
  for (let i = 0; i < 6; i += 2) cylinder(ribs, -0.225 - i * 0.018, 0.092, 0.012);
  tool.add(bake(ringA));
  for (let i = 1; i < 6; i += 2) cylinder(ribs, -0.225 - i * 0.018, 0.092, 0.012);
  tool.add(bake(ringB));
  // Sliding core: muzzle collar and tip kick back into the barrel on each shot.
  const core = new THREE.Group();
  cylinder(rail, -0.337, 0.088, 0.026);
  cylinder(body, -0.359, 0.073, 0.024);
  tool.add(bake(core));
  // Split nozzle shroud: two curved half-shells round the core, hinged at their rear edge just in
  // front of the rib rings, flaring open sideways to show the glowing core. Ribs stay visible.
  const shrouds = [-1, 1].map(side => {
    const span = 1.5, start = (side > 0 ? Math.PI / 2 : Math.PI * 1.5) - span / 2, R = 0.097;
    const geometry = new THREE.CylinderGeometry(R, R * 0.93, 0.084, 10, 1, true, start, span);
    geometry.rotateX(Math.PI / 2).translate(-side * R, 0, -0.042);
    const lip = new THREE.CylinderGeometry(R * 0.95, R * 0.95, 0.008, 10, 1, true, start, span);
    lip.rotateX(Math.PI / 2).translate(-side * R, 0, -0.082);
    const pivot = new THREE.Group();
    pivot.position.set(side * R, 0, -0.318);
    pivot.add(new THREE.Mesh(mergeGeometries([geometry, lip]), shell));
    geometry.dispose(); lip.dispose();
    tool.add(pivot);
    return pivot;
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
  // Anchor pairs for slot side s (-1 teal, +1 amber): [from, to] in instrument space.
  const anchors = [
    [[0.072, 0.07, -0.19], [0.077, 0.087, -0.148]],   // front collar to lens-rail tip
    [[0.06, 0.062, -0.337], [0.074, 0.07, -0.205]],   // muzzle collar to front collar
    [[0.077, 0.088, -0.06], [0.034, 0.11, -0.02]],    // lens rail to lens
    [[0.0, 0.088, -0.335], [-0.03, 0.1, -0.2]],       // across the top, spine side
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
        jaggedArc(points, 8, A, B, 0.022, out, 0.012);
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
  const lensZ = [0, 0];
  const size = new THREE.Vector2();
  function render(snapshot, frame, active) {
    const f = active ? frame : {...frame, dt: 0};
    const state = motion.update(snapshot, f);
    const delta = clamp(f.dt || 0, 0, 0.05);
    for (let i = 0; i < 2; i++) {
      const lens = lenses[i], ls = state.lenses[i];
      const flicker = ls.flicker ? 0.55 + 0.45 * Math.sin(frame.time * 140 + i) : 1;
      lensZ[i] = THREE.MathUtils.damp(lensZ[i], ls.lit ? -0.045 : 0.032, 21, delta);
      lens.position.z = lensZ[i] + ls.kick.x;
      lens.material.emissiveIntensity = (ls.lit ? 1.35 : 0.055) + 3.2 * ls.flare * flicker;
      lens.material.color.copy(lens.material.emissive).multiplyScalar(ls.lit ? 0.5 : 0.13);
    }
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
    // Articulation.
    const t = state.time, vib = state.dip * 0.0025 * Math.sin(t * 93);
    ringA.rotation.set(0.012 * Math.sin(t * 1.3) + vib, 0.01 * Math.cos(t * 1.1), state.ringA);
    ringB.rotation.set(-0.01 * Math.sin(t * 1.7), 0.012 * Math.cos(t * 0.9) + vib, state.ringB);
    shrouds[0].rotation.y = state.shroudL;   // left half: front swings to -x
    shrouds[1].rotation.y = -state.shroudR;  // right half: front swings to +x
    core.position.z = state.core;
    const heat = Math.min(1, state.heat);
    const hot = Math.max(0, heat - 0.35) * 0.07; // only sustained fire heats the ribs: a dull red-orange
    ribs.emissive.setRGB(hot + 0.005 * state.dip, 0.22 * hot + 0.05 * state.dip, 0.03 * hot + 0.045 * state.dip);
    ribs.emissiveIntensity = 1;
    lensMotes.uniforms.uTime.value = t;
    lensMotes.uniforms.uStrength.value = state.dip * 1.4;
    lensMotes.uniforms.uTo.value.set(0, 0.112, (lensZ[0] + lensZ[1]) / 2);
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
    vents.update(t);
    const autoClear = renderer.autoClear;
    try {
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(scene, camera);
    } finally {
      renderer.autoClear = autoClear;
    }
  }
  function dispose() {
    const owned = new Set();
    scene.traverse(o => { if (o.geometry) owned.add(o.geometry); if (o.material) owned.add(o.material); });
    for (const r of owned) r.dispose();
    glow.dispose();
    scene.clear();
  }
  return {render, dispose, motion, vents};
}
