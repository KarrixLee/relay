import * as THREE from 'three';
import { rand } from './common.js';
import { CAB, LIFT, liftPose } from '../sim/lift.js';
import { cabPoint, shaftLayout, shoePoints, ventPoints } from '../chamber/lift.js';

// Lift ride effects: dust motes in the cab light, guide-rail sparks while moving, pneumatic
// steam at the stop and at the doors, a dust puff from the deck seam, motion streaks on the
// shaft's guide-light bands, a chime glow, and a gentle camera vibration while riding.
// createLiftEffects(scene, {level, low}) → {root, update(snapshot, frame, camera), stats(), dispose()}
// One pooled particle draw (motion in the shader from seed and time) and one streak draw, both
// additive with depthWrite off and faded near the camera, which rides inside the cab. The
// effect clock advances by frame.dt, so everything freezes while paused. No lights here.

const KIND = { spark: 0, steam: 1, dust: 2, glow: 3, mote: 4, grit: 5 };
const SPARK = [1.5, 0.62, 0.18], STEAM = [0.6, 0.63, 0.66], DUST = [0.36, 0.34, 0.31];
const TEAL = [0.15, 0.75, 0.7], MOTE = [0.55, 0.6, 0.58];

const PARTICLE_VS = /* glsl */ `
// uFrame: xyz = velocity of the cab the camera rides in, w = effect clock (one Vector4, so the
// per-frame writes land in plain number fields and allocate nothing)
uniform vec4 uFrame; uniform vec3 uCab[2]; uniform float uMote[2]; uniform float uPass;
#define uTime uFrame.w
attribute vec4 aP0, aV, aC, aS; // origin+start, velocity+life, rgb+kind, size/gravity/drag/aux
varying vec2 vUv; varying vec3 vCol; varying float vK; varying float vKind; varying float vA; varying float vSeed;
void main() {
  float kind = aC.w, size = aS.x, a = 1.0, k;
  // pass 0 (additive): sparks, glows, motes, grit; pass 1 (alpha): steam and dust haze
  if ((kind > 0.5 && kind < 2.5) != (uPass > 0.5)) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  vec3 p, vel = vec3(0.0);
  if (kind > 3.5 && kind < 4.5) {
    // mote: loops forever inside its cab (aux = cab index), drifting and slowly rising
    float ph = fract((uTime + aP0.w * 13.0) / aV.w);
    p = mix(uCab[0], uCab[1], aS.w) + aP0.xyz
      + vec3(sin(uTime * 0.37 + aP0.w * 7.0) * 0.07, (ph - 0.5) * aV.y, cos(uTime * 0.29 + aP0.w * 5.0) * 0.07);
    a = mix(uMote[0], uMote[1], aS.w) * sin(3.14159 * ph) * (0.35 + 0.65 * smoothstep(0.4, 2.3, aP0.y));
    k = 0.5;
  } else {
    float age = uTime - aP0.w;
    k = age / aV.w;
    if (age < 0.0 || k > 1.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
    float drag = aS.z, gy = aS.y;
    float sd = drag > 0.0 ? (1.0 - exp(-drag * age)) / drag : age;
    p = aP0.xyz + aV.xyz * sd - vec3(0.0, 0.5 * gy * age * age, 0.0);
    vel = aV.xyz * exp(-drag * age) - vec3(0.0, gy * age, 0.0);
    if (kind > 0.5 && kind < 2.5) size *= 1.0 + aS.w * sqrt(k); // steam and dust billow
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float dist = -mv.z;
  // near-camera fade (the camera rides inside the cab): vapour fades out from 1.8 m, glows
  // from 1.3 m, specks from 0.35 m, and no sprite grows past ~10 degrees of view
  a *= kind > 0.5 && kind < 2.5 ? smoothstep(0.6, 1.8, dist) : kind > 2.5 && kind < 3.5 ? smoothstep(0.45, 1.3, dist) : smoothstep(0.12, 0.35, dist);
  if (a <= 0.002) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  size = min(size, dist * 0.18);
  vec2 c = position.xy, off = c * size;
  if (kind < 0.5) { // spark: stretched along its velocity relative to the (riding) camera
    vec2 d = (modelViewMatrix * vec4(vel - uFrame.xyz, 0.0)).xy; float L = length(d);
    vec2 dir = L > 1e-4 ? d / L : vec2(0.0, 1.0);
    off = dir * c.y * (size + L * 0.016) + vec2(dir.y, -dir.x) * c.x * size;
  }
  mv.xy += off;
  gl_Position = projectionMatrix * mv;
  vUv = c; vCol = aC.rgb; vK = k; vKind = kind; vA = a; vSeed = fract(aP0.w * 7.31 + aP0.x * 3.7);
}`;

const PARTICLE_FS = /* glsl */ `
uniform float uPass;
varying vec2 vUv; varying vec3 vCol; varying float vK; varying float vKind; varying float vA; varying float vSeed;
float hz(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hz(i), hz(i + vec2(1, 0)), f.x), mix(hz(i + vec2(0, 1)), hz(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float r = length(vUv), win = max(0.0, 1.0 - r * r), a;
  if (vKind < 0.5) a = (1.0 - smoothstep(0.0, 1.0, abs(vUv.x))) * (1.0 - smoothstep(0.2, 1.0, abs(vUv.y))) * (1.0 - vK * vK);
  else if (vKind < 2.5) { // wispy: round falloff broken up by noise that drifts as the puff ages
    vec2 q = vUv * 1.7 + vSeed * 17.0;
    float w = 0.55 * vn(q + vK * 0.8) + 0.3 * vn(q * 2.3 - vK) + 0.15;
    a = max(0.0, exp(-r * r * 3.0) - 0.05) * w * w * 1.6 * smoothstep(0.0, 0.2, vK) * pow(1.0 - vK, 1.3);
  }
  else if (vKind < 3.5) a = win * win * win * pow(1.0 - vK, 2.0) * smoothstep(0.0, 0.05, vK);
  else if (vKind < 4.5) a = win * win;
  else a = win * (1.0 - vK);
  a *= vA;
  if (a < 0.003) discard;
  // haze: rgb is the vapour tone, alpha its density (premultiplied); others add light
  gl_FragColor = uPass > 0.5 ? vec4(vCol * a * 0.16, a * 0.16) : vec4(vCol * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Streaks: a quad over each guide-light band, stretched vertically by its cab's speed.
const STREAK_VS = /* glsl */ `
uniform float uSpeed[2];
attribute float aV; attribute float aLift; attribute float aBand;
varying float vV; varying float vA;
void main() {
  float s = abs(mix(uSpeed[0], uSpeed[1], aLift));
  vec3 p = position; p.y = aBand + aV * (0.02 + s * 0.07);
  vV = aV; vA = smoothstep(0.15, 2.0, s);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const STREAK_FS = /* glsl */ `
varying float vV; varying float vA;
void main() {
  float a = pow(1.0 - abs(vV), 2.0) * vA;
  if (a < 0.003) discard;
  // Retain a cool guide-light trail without flooding the dark window with cyan.
  gl_FragColor = vec4(vec3(0.055, 0.15, 0.14) * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createLiftEffects(scene, { level, low = false } = {}) {
  const root = new THREE.Group();
  root.name = 'fx.lift';
  const owned = [];
  const own = (x) => (owned.push(x), x);
  const defs = [level?.lifts?.arrival, level?.lifts?.exit].filter(Boolean);
  const n = (count) => Math.max(1, Math.round(count * (low ? 0.4 : 1)));
  const between = (a, b) => a + rand() * (b - a);
  const time = new Float64Array(1); // effect clock; a typed slot, since a closure `let` double boxes on every write

  // ---------- particle pool: motes first (static seeds), then a ring for emitted particles ----------
  const MOTES = low ? 24 : 64, CAP = MOTES + (low ? 320 : 900);
  const pgeo = own(new THREE.InstancedBufferGeometry());
  pgeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  pgeo.setIndex([0, 1, 2, 0, 2, 3]);
  const attr = {};
  for (const name of ['aP0', 'aV', 'aC', 'aS']) {
    attr[name] = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
    attr[name].setUsage(THREE.DynamicDrawUsage);
    pgeo.setAttribute(name, attr[name]);
  }
  for (let i = MOTES; i < CAP; i++) { attr.aP0.array[i * 4 + 3] = -1e6; attr.aV.array[i * 4 + 3] = 1; }
  for (let i = 0; i < MOTES; i++) {
    const cab = defs.length > 1 ? i % 2 : 0, def = defs[cab];
    const hx = def ? def.size[0] / 2 - 0.25 : 0.7, hz = def ? def.size[1] / 2 - 0.3 : 0.7, o = i * 4;
    attr.aP0.array.set([between(-hx, hx), between(0.3, 2.3), between(-hz, hz), rand()], o);
    attr.aV.array.set([0, between(0.15, 0.4), 0, between(5, 9)], o);
    const b = between(0.6, 1.2);
    attr.aC.array.set([MOTE[0] * b, MOTE[1] * b, MOTE[2] * b, KIND.mote], o);
    attr.aS.array.set([between(0.005, 0.011), 0, 0, cab], o);
  }
  pgeo.instanceCount = CAP;
  const attrList = Object.values(attr);
  const uCab = [new THREE.Vector3(), new THREE.Vector3()], uMote = [0, 0];
  const pmat = own(new THREE.ShaderMaterial({
    name: 'fx.liftParticles', vertexShader: PARTICLE_VS, fragmentShader: PARTICLE_FS,
    uniforms: { uFrame: { value: new THREE.Vector4() }, uCab: { value: uCab }, uMote: { value: uMote }, uPass: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  const particles = new THREE.Mesh(pgeo, pmat);
  particles.name = 'fx.liftParticles';
  particles.frustumCulled = false;
  particles.renderOrder = 3;
  root.add(particles);
  // second draw of the same buffers for steam and dust: alpha-blended so vapour shows over the
  // bright deck instead of vanishing (additive) or summing to white near the camera
  const hmat = own(pmat.clone());
  hmat.name = 'fx.liftHaze';
  hmat.uniforms = { ...pmat.uniforms, uPass: { value: 1 } };
  hmat.blending = THREE.CustomBlending;
  hmat.blendSrc = THREE.OneFactor;
  hmat.blendDst = THREE.OneMinusSrcAlphaFactor;
  const haze = new THREE.Mesh(pgeo, hmat);
  haze.name = 'fx.liftHaze';
  haze.frustumCulled = false;
  haze.renderOrder = 3;
  root.add(haze);
  let head = MOTES, dirty = false, alive = 0;
  const put = (a, o, x, y, z, w) => { const b = attr[a].array; b[o] = x; b[o + 1] = y; b[o + 2] = z; b[o + 3] = w; };
  // kind, position, velocity (scratch V), start delay, life, rgb (scratch C), size, gravity, drag, aux
  function emit(kind, p, v, delay, life, c, size, gravity, drag, aux) {
    const o = head * 4;
    put('aP0', o, p.x, p.y, p.z, time[0] + delay);
    put('aV', o, v.x, v.y, v.z, life);
    put('aC', o, c[0], c[1], c[2], kind);
    put('aS', o, size, gravity, drag, aux);
    head = head + 1 < CAP ? head + 1 : MOTES; // full ring: the oldest particle is recycled
    alive++;
    dirty = true;
  }

  // ---------- streaks over every shaft band ----------
  const sPos = [], sV = [], sLift = [], sBand = [], sIdx = [];
  defs.forEach((def, li) => {
    const { cx, cz, bands } = shaftLayout(def);
    for (const [y, x0, z0, x1, z1] of bands) {
      // 12 mm off the wall, toward the cab, over the band
      const ix = x0 === x1 ? Math.sign(cx - x0) * 0.012 : 0, iz = x0 === x1 ? 0 : Math.sign(cz - z0) * 0.012;
      const v = sPos.length / 3;
      for (const [x, z, vv] of [[x0, z0, -1], [x1, z1, -1], [x1, z1, 1], [x0, z0, 1]]) { sPos.push(x + ix, y, z + iz); sV.push(vv); sLift.push(li); sBand.push(y + 0.025); }
      sIdx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
  });
  const sgeo = own(new THREE.BufferGeometry());
  sgeo.setAttribute('position', new THREE.Float32BufferAttribute(sPos, 3));
  sgeo.setAttribute('aV', new THREE.Float32BufferAttribute(sV, 1));
  sgeo.setAttribute('aLift', new THREE.Float32BufferAttribute(sLift, 1));
  sgeo.setAttribute('aBand', new THREE.Float32BufferAttribute(sBand, 1));
  sgeo.setIndex(sIdx);
  const uSpeed = [0, 0];
  const smat = own(new THREE.ShaderMaterial({
    name: 'fx.liftStreaks', vertexShader: STREAK_VS, fragmentShader: STREAK_FS, uniforms: { uSpeed: { value: uSpeed } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }));
  const streaks = new THREE.Mesh(sgeo, smat);
  streaks.name = 'fx.liftStreaks';
  streaks.frustumCulled = false;
  streaks.renderOrder = 3;
  root.add(streaks);
  scene.add(root);

  // ---------- cues ----------
  const P = new THREE.Vector3(), V = new THREE.Vector3(), X = new THREE.Vector3();
  const C = [0, 0, 0];
  const rgb = (c, k) => ((C[0] = c[0] * k), (C[1] = c[1] * k), (C[2] = c[2] * k), C);
  const POSE = { offset: 0, doors: 1 };
  const lifts = defs.map((def) => ({
    def, key: def.id === 'lift.exit' ? 'exit' : 'arrival', shoes: shoePoints(def), vents: ventPoints(def),
    s: def.door < 0 ? 1 : -1,
    // per-frame numbers live in a typed array: [cue clock, offset, speed, phase t] (object fields box doubles)
    n: Float64Array.of(-1, 0, 0, 0),
  }));
  // cab-local direction → world (half turn for cabs whose doors face +z)
  const dir = (L, x, y, z) => V.set(L.s * x, y, L.s * z);

  function sparks(L) {
    // three in four from the front shoes, the ones seen through the door glass
    const p = L.shoes[Math.floor(rand() * 4) + (rand() < 0.75 ? 0 : 4)];
    cabPoint(L.def, L.n[1], p, P);
    const out = p[2] < 0 ? -1 : 1, count = n(8 + rand() * 12), up = L.n[2] > 0;
    for (let i = 0; i < count; i++) {
      // along the wall and away from the cab only, so none drift in through the glass
      dir(L, between(-1.2, 1.2), up ? between(-2.5, 0.2) : between(-0.5, 1.5), out * between(0, 0.3));
      emit(KIND.spark, P, V, rand() * 0.05, between(0.35, 0.9), rgb(SPARK, between(0.6, 1.4)), between(0.004, 0.008), 9.8, 0.6, 0);
    }
  }
  // A plume: fast out of the nozzle, dragged to a stop, billowing as it thins. (sx, sz) is the
  // cab-local jet direction; puffs start spread round the nozzle so no core stacks up.
  function steamJet(L, vent, k, sx, sy, sz) {
    for (let i = 0; i < n(k); i++) {
      cabPoint(L.def, L.n[1], vent, P);
      P.x += between(-0.04, 0.04); P.y += between(-0.03, 0.03); P.z += between(-0.04, 0.04);
      const sp = between(1.4, 3.2);
      dir(L, sx * sp + between(-0.4, 0.4), sy * sp + between(-0.15, 0.25), sz * sp + between(-0.4, 0.4));
      emit(KIND.steam, P, V, rand() * 0.35, between(1.0, 1.8), rgb(STEAM, between(0.8, 1.1)), between(0.035, 0.07), -0.4, 4, 6);
    }
  }
  function doorSteam(L, k) {
    for (let i = 0; i < n(k); i++) {
      cabPoint(L.def, L.n[1], [between(-0.04, 0.04), between(0.1, CAB.doorHeight - 0.1), -L.def.size[1] / 2], P);
      dir(L, between(-0.6, 0.6), between(-0.1, 0.4), -between(0.4, 1.1));
      emit(KIND.steam, P, V, rand() * 0.2, between(0.8, 1.3), rgb(STEAM, between(0.8, 1)), between(0.05, 0.09), -0.3, 3, 3);
    }
  }
  function seamPuff(L) {
    const [cx, fy, cz] = L.def.floor, hx = L.def.size[0] / 2, hz = L.def.size[1] / 2;
    for (let i = 0; i < n(56); i++) {
      // a point on the perimeter of the opening, pushed outward
      const u = rand() * 4, f = u % 1, side = Math.floor(u);
      const x = side < 2 ? cx - hx + 2 * hx * f : cx + (side === 2 ? -hx : hx);
      const z = side < 2 ? cz + (side === 0 ? -hz : hz) : cz - hz + 2 * hz * f;
      P.set(x, fy + 0.1, z); // off the deck: a billboard half sunk into it shows a hard edge
      V.set(side < 2 ? between(-0.2, 0.2) : (side === 2 ? -1 : 1) * between(0.6, 1.6), between(0.1, 0.4), side >= 2 ? between(-0.2, 0.2) : (side === 0 ? -1 : 1) * between(0.6, 1.6));
      emit(KIND.dust, P, V, rand() * 0.08, between(0.9, 1.5), rgb(DUST, between(0.7, 1.2)), between(0.05, 0.1), -0.05, 3, 3);
      if (i % 2) { V.y += between(0.3, 1); emit(KIND.grit, P, V, 0, between(0.4, 0.8), rgb(DUST, 0.5), 0.006, 9.8, 0.5, 0); }
    }
  }
  function chime(L) {
    cabPoint(L.def, L.n[1], [(CAB.door / 2 + L.def.size[0] / 2 - 0.13) / 2, 1.3, -L.def.size[1] / 2 + 0.2], P);
    emit(KIND.glow, P, V.set(0, 0, 0), 0, 0.8, rgb(TEAL, 0.35), 0.14, 0, 0, 0);
    cabPoint(L.def, L.n[1], [0, CAB.height - 0.05, 0], P);
    emit(KIND.glow, P, V, 0, 1.0, rgb(TEAL, 0.12), 0.4, 0, 0, 0);
  }
  // Cue times on each lift's own clock (arrival: phase t; exit: closing → departing → gone).
  const T = {
    stop: LIFT.ride, hiss: LIFT.ride + 0.05, doors: LIFT.ride + LIFT.settle, chime: LIFT.ride + LIFT.chime,
    shut: LIFT.close, depart: LIFT.close + LIFT.hold,
  };
  // any cue between clock a (exclusive) and b (inclusive)? Keeps the per-frame path closure-free.
  function crosses(L, a, b) {
    if (L.key === 'arrival') return (a < T.stop && b >= T.stop) || (a < T.hiss && b >= T.hiss) || (a < T.chime && b >= T.chime) || (a < T.doors && b >= T.doors);
    return (a < T.shut && b >= T.shut) || (a < T.depart && b >= T.depart);
  }
  function cues(L, a, b) {
    const hit = (x) => a < x && b >= x; // only on cue frames
    if (L.key === 'arrival') {
      if (hit(T.stop)) { seamPuff(L); for (let k = 0; k < 4; k++) sparks(L); }
      if (hit(T.hiss)) for (let k = 0; k < 4; k++) steamJet(L, L.vents[k], 14, Math.sign(L.vents[k][0]) * 0.7, 0.25, Math.sign(L.vents[k][2]) * 0.7);
      if (hit(T.chime)) chime(L);
      // door-head jets blow forward and down, away from the rider
      if (hit(T.doors)) { steamJet(L, L.vents[4], 7, -0.2, -0.5, -0.8); steamJet(L, L.vents[5], 7, 0.2, -0.5, -0.8); doorSteam(L, 12); }
    } else {
      if (hit(T.shut)) doorSteam(L, 16);
      if (hit(T.depart)) { for (let k = 0; k < 4; k++) steamJet(L, L.vents[k], 12, Math.sign(L.vents[k][0]) * 0.7, 0.25, Math.sign(L.vents[k][2]) * 0.7); chime(L); }
    }
  }

  // ---------- camera vibration while riding ----------
  const riding = (L, st) => (L.key === 'arrival' ? st.phase === 'arriving' : st.phase === 'closing' || st.phase === 'departing');
  function shake(L, st, camera) {
    if (!camera) return;
    const t = st.t, vmax = 2.8;
    let amp = 0.004 * Math.min(1, Math.abs(L.n[2]) / vmax);
    const sinceStop = L.key === 'arrival' ? t - LIFT.ride : L.key === 'exit' && st.phase === 'departing' ? t : -1;
    if (sinceStop >= 0) amp += 0.012 * Math.exp(-10 * sinceStop);
    if (amp < 1e-5) return;
    camera.position.y += amp * (0.6 * Math.sin(t * 81.7) + 0.4 * Math.sin(t * 131.9 + 1.3));
    camera.position.x += amp * 0.35 * Math.sin(t * 57.1 + 0.4);
    camera.rotateZ(amp * 0.5 * Math.sin(t * 43.3 + 2.1));
  }

  const IDLE = { phase: 'idle', t: 0 }, ORIGIN = [0, 0, 0];
  return {
    root,
    update(snapshot = {}, frame = {}, camera) {
      const dt = Math.max(0, frame.dt ?? 0);
      time[0] += dt;
      const states = snapshot.lifts ?? {};
      let rideSpeed = 0;
      for (let i = 0; i < lifts.length; i++) {
        const L = lifts[i], st = states[L.key] ?? IDLE;
        // the lift's cue clock, inline (a double returned from a call is boxed every frame)
        const ph = st.phase, c = L.key === 'arrival'
          ? (ph === 'arriving' ? st.t : ph === 'open' ? LIFT.arrive + 1 : -1)
          : (ph === 'closing' ? st.t : ph === 'departing' ? T.depart + st.t : ph === 'gone' ? 1e3 : -1);
        liftPose(st.phase, st.t, POSE);
        const offset = POSE.offset;
        // speed from the phase clock, not wall time: paused frames and phase/reset jumps keep it
        if (st.t > L.n[3]) L.n[2] = (offset - L.n[1]) / (st.t - L.n[3]);
        else if (st.t < L.n[3]) L.n[2] = 0;
        L.n[1] = offset; L.n[3] = st.t;
        uSpeed[i] = L.n[2];
        cabPoint(L.def, offset, ORIGIN, uCab[i]);
        uMote[i] = 1;
        if (c < L.n[0]) L.n[0] = c; // reset: replay cues from here on
        if (dt > 0 && c > L.n[0] && crosses(L, L.n[0], c)) cues(L, L.n[0], c);
        L.n[0] = c;
        // sporadic rail sparks, more the faster the cab runs
        if (dt > 0 && rand() < dt * 12 * Math.min(1, Math.abs(L.n[2]) / 1.2)) sparks(L);
        if (riding(L, st)) { rideSpeed = L.n[2]; shake(L, st, camera); }
      }
      // sparks streak against the cab the camera rides in
      pmat.uniforms.uFrame.value.set(0, rideSpeed, 0, time[0]);
      if (dirty) { for (let k = 0; k < attrList.length; k++) attrList[k].needsUpdate = true; dirty = false; }
    },
    stats() {
      let live = 0;
      const a = attr.aP0.array, v = attr.aV.array;
      for (let i = MOTES; i < CAP; i++) if (time[0] - a[i * 4 + 3] < v[i * 4 + 3]) live++;
      return { cap: CAP, motes: MOTES, live, emitted: alive };
    },
    dispose() {
      scene.remove(root);
      for (const x of owned) x.dispose();
    },
  };
}
