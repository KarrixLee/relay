import * as THREE from 'three';

// Cell lifecycle effects: energy dissolve (+ water splash), dispenser release, cell impacts.
// createLifecycleEffects(scene, {cellMesh, level, low}) → {root, update(snapshot, frame), stats(), dispose()}
// frame = {events, dt, time}. Everything is allocated here, once; events only write into fixed pools.
// Effect clock advances by frame.dt, so effects freeze while the game is paused (dt 0).

export const DISSOLVE_TIME = 0.6; // s, cube fully gone and slot free
export const SPLASH_TIME = 0.7; // s, droplets back in the water, surface glow gone
export const RIPPLE_TIME = 0.7; // s, per ring
const LIGHT_TIME = 0.5;

const ENERGY = new THREE.Color(0.62, 0.93, 1.0); // white-cyan: paler and bluer than portal teal 0x29e8f1
const HOT = [0.9, 0.98, 1.0];

const NOISE = /* glsl */ `
float fxHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float fxNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(fxHash(i), fxHash(i + vec3(1,0,0)), f.x), mix(fxHash(i + vec3(0,1,0)), fxHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(fxHash(i + vec3(0,0,1)), fxHash(i + vec3(1,0,1)), f.x), mix(fxHash(i + vec3(0,1,1)), fxHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fxFbm(vec3 p) { return (0.5 * fxNoise(p) + 0.25 * fxNoise(p * 2.03) + 0.125 * fxNoise(p * 4.07)) / 0.875; }
`;

// Clone of a cell material with a noise-threshold dissolve, burning edge band, glowing cube edges,
// crawling surface arcs and a hollow glowing interior seen through the holes.
function dissolveMaterial(src, u) {
  const m = new src.constructor().copy(src);
  m.name = `fx.dissolve.${src.name}`;
  m.side = THREE.DoubleSide;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uInv;\nvarying vec3 vFx;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFx = (uInv * modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uP, uRise, uSeam, uArc, uTime; uniform vec3 uSeed, uHalf, uEnergy; varying vec3 vFx;
${NOISE}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  vec3 fxA = abs(vFx) / uHalf;
  // burn order: stretched fbm plus a sweep away from a random point, so holes open on one side first
  float fxN = 0.7 * clamp((fxFbm(vFx * 7.0 + uSeed) - 0.25) * 2.0, 0.0, 1.0)
            + 0.3 * clamp(distance(vFx / uHalf, normalize(uSeed - 4.5)) / 2.6, 0.0, 1.0);
  if (fxN < uP) discard;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  // overload: the cell's own glow (core, windows) brightens and shifts to white-cyan
  totalEmissiveRadiance = mix(totalEmissiveRadiance, uEnergy * max(totalEmissiveRadiance.r, max(totalEmissiveRadiance.g, totalEmissiveRadiance.b)), uRise) * (1.0 + 3.0 * uRise);
  float fxOn = smoothstep(0.0, 0.04, uP);
  float fxBand = (1.0 - smoothstep(0.0, 0.06, fxN - uP)) * fxOn;
  diffuseColor.rgb *= 1.0 - 0.75 * (1.0 - smoothstep(0.0, 0.22, fxN - uP)) * fxOn; // scorched rim
  float fxMx = max(fxA.x, max(fxA.y, fxA.z)), fxMn = min(fxA.x, min(fxA.y, fxA.z));
  float fxSeam = smoothstep(0.92, 0.985, fxA.x + fxA.y + fxA.z - fxMx - fxMn);
  vec2 fxUv = fxA.x == fxMx ? vFx.yz : fxA.y == fxMx ? vFx.xz : vFx.xy;
  float fxArc = 0.0;
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float f = fxFbm(vec3(fxUv * 6.0 + vec2(uTime * (3.0 - 6.0 * fk), 0.0), uTime * 4.0 + fk * 5.0) + uSeed);
    float mask = smoothstep(0.5, 0.68, fxNoise(vec3(fxUv * 2.5, uTime * 6.0 + fk * 9.0) + uSeed.yzx));
    float flick = step(0.3, fxHash(vec3(floor(uTime * 30.0), fk, uSeed.x)));
    fxArc += (1.0 - smoothstep(0.003, 0.014, abs(f - 0.5))) * mask * flick;
  }
  vec3 fxHot = vec3(${HOT.join(', ')});
  totalEmissiveRadiance += uEnergy * (uRise * 0.08 + fxSeam * uSeam * 2.0) + mix(uEnergy, fxHot, 0.5) * fxArc * uArc * 3.0
    + mix(uEnergy, fxHot, fxBand * fxBand) * fxBand * 6.0;
  if (!gl_FrontFacing) totalEmissiveRadiance = uEnergy * (0.25 + 0.6 * uRise); // dim hollow interior`);
  };
  m.customProgramCacheKey = () => 'fx-dissolve';
  return m;
}

const PARTICLE_VS = /* glsl */ `
uniform float uTime;
attribute vec4 aP0, aV, aC, aS; // origin+start, velocity+life, rgb+kind, size/gravity/drag/floorY
varying vec2 vUv; varying vec3 vCol; varying float vK; varying float vKind;
void main() {
  float age = uTime - aP0.w, k = age / aV.w;
  float drag = aS.z, gy = aS.y;
  float sd = drag > 0.0 ? (1.0 - exp(-drag * age)) / drag : age;
  vec3 p = aP0.xyz + aV.xyz * sd - vec3(0.0, 0.5 * gy * age * age, 0.0);
  vec3 vel = aV.xyz * exp(-drag * age) - vec3(0.0, gy * age, 0.0);
  if (age < 0.0 || k > 1.0 || (p.y < aS.w && vel.y < 0.0)) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  float kind = aC.w, size = aS.x, streak = 0.0;
  if (kind < 0.5) streak = 0.03;             // spark
  else if (kind < 1.5) size *= 1.0 - 0.6 * k; // mote
  else if (kind < 2.5) streak = 0.02;       // droplet
  else if (kind < 3.5) size *= 1.0 + 1.8 * k; // haze
  else if (kind < 4.5) size *= 0.2 + 0.8 * sqrt(k); // energy ripple ring
  else if (kind > 5.5) size *= 1.0 - 0.5 * k; // fragment
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vec2 c = position.xy, off = c * size;
  if (streak > 0.0) {
    vec2 d = (modelViewMatrix * vec4(vel, 0.0)).xy; float L = length(d);
    vec2 dir = L > 1e-4 ? d / L : vec2(0.0, 1.0);
    off = dir * c.y * (size + L * streak) + vec2(dir.y, -dir.x) * c.x * size; // a rotation: keeps the winding
  }
  mv.xy += off;
  gl_Position = projectionMatrix * mv;
  vUv = c; vCol = aC.rgb; vK = k; vKind = kind;
}`;

const PARTICLE_FS = /* glsl */ `
varying vec2 vUv; varying vec3 vCol; varying float vK; varying float vKind;
void main() {
  float r = length(vUv), win = max(0.0, 1.0 - r * r), a;
  if (vKind < 0.5 || (vKind > 1.5 && vKind < 2.5)) a = (1.0 - smoothstep(0.0, 1.0, abs(vUv.x))) * (1.0 - smoothstep(0.2, 1.0, abs(vUv.y))) * (1.0 - vK);
  else if (vKind < 1.5) a = win * win * sin(3.14159 * vK) * (0.6 + 0.4 * sin(vK * 40.0 + vCol.r * 50.0));
  else if (vKind < 3.5) a = win * win * sin(3.14159 * vK);
  else if (vKind < 4.5) a = exp(-pow((r - 0.8) / 0.05, 2.0)) * pow(1.0 - vK, 1.5);
  else if (vKind < 5.5) a = win * win * win * pow(1.0 - vK, 2.0);
  else a = (1.0 - smoothstep(0.45, 0.8, max(abs(vUv.x), abs(vUv.y)))) * (1.0 - vK * vK);
  if (a < 0.003) discard;
  gl_FragColor = vec4(vCol * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const RIPPLE_VS = /* glsl */ `
varying vec2 vXZ;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vXZ = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const RIPPLE_FS = /* glsl */ `
uniform float uTime; uniform vec4 uRip[4]; uniform vec4 uGlow[2]; uniform vec3 uEnergy;
varying vec2 vXZ;
void main() {
  vec3 col = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec4 r = uRip[i]; float a = uTime - r.z;
    if (r.w <= 0.0 || a < 0.0 || a > ${RIPPLE_TIME.toFixed(3)}) continue;
    vec2 o = vXZ - r.xy; float d = length(o);
    float k = a / ${RIPPLE_TIME.toFixed(3)}, rad = (0.1 + 1.7 * (1.0 - exp(-2.8 * a))) * (1.0 + 0.04 * sin(atan(o.y, o.x) * 5.0 + r.z * 9.0)), w = 0.03 + 0.05 * k;
    float ring = exp(-pow((d - rad) / w, 2.0)) + 0.45 * exp(-pow((d - rad * 0.6) / (w * 0.8), 2.0));
    col += vec3(0.6, 0.85, 1.0) * ring * r.w * pow(1.0 - k, 1.6) * smoothstep(0.0, 0.05, a);
  }
  for (int i = 0; i < 2; i++) {
    vec4 g = uGlow[i]; float a = uTime - g.z;
    if (g.w <= 0.0 || a < 0.0 || a > ${SPLASH_TIME.toFixed(3)}) continue;
    float k = a / ${SPLASH_TIME.toFixed(3)}, d = distance(vXZ, g.xy);
    col += uEnergy * exp(-d * d / 0.3) * g.w * smoothstep(0.0, 0.04, a) * pow(1.0 - k, 2.0);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const KIND = { spark: 0, mote: 1, droplet: 2, haze: 3, ring: 4, glow: 5, fragment: 6 };

export function createLifecycleEffects(scene, { cellMesh, level, low = false } = {}) {
  const root = new THREE.Group();
  root.name = 'fx.lifecycle';
  const owned = []; // geometries and materials created here
  const own = (x) => (owned.push(x), x);
  const rand = (a, b) => a + Math.random() * (b - a);
  const n = (count) => Math.max(1, Math.round(count * (low ? 0.35 : 1)));
  let clock = 0;

  // ---------- dissolve slots: clones of the live cell, own geometry and dissolve materials ----------
  const MAX_DISSOLVES = 2;
  const geoms = new Map();
  const cloneGeo = (g) => geoms.get(g) ?? geoms.set(g, own(g.clone())).get(g);
  const half = new THREE.Vector3(0.3, 0.3, 0.3); // cube half extents, from the shell clone's bounds
  const shell = cellMesh?.children.find((c) => c.isMesh && c.name.endsWith('shell'));
  if (shell) {
    const g = cloneGeo(shell.geometry); // bounds on our clone: the live geometry stays untouched
    g.computeBoundingBox();
    g.boundingBox.getSize(half).multiplyScalar(0.5);
  }
  const dissolves = [];
  for (let i = 0; i < MAX_DISSOLVES; i++) {
    const u = {
      uP: { value: 0 }, uRise: { value: 0 }, uSeam: { value: 0 }, uArc: { value: 0 }, uTime: { value: 0 },
      uInv: { value: new THREE.Matrix4() }, uSeed: { value: new THREE.Vector3() }, uHalf: { value: half }, uEnergy: { value: ENERGY },
    };
    const group = new THREE.Group();
    group.name = `fx.dissolve${i}`;
    group.visible = false;
    const mats = new Map(); // live material → clone
    for (const c of cellMesh?.children ?? []) {
      if (!c.isMesh) continue;
      if (!mats.has(c.material)) mats.set(c.material, own(dissolveMaterial(c.material, u)));
      const m = new THREE.Mesh(cloneGeo(c.geometry), mats.get(c.material));
      m.name = `fx.${c.name}`;
      m.position.copy(c.position); m.quaternion.copy(c.quaternion); m.scale.copy(c.scale);
      group.add(m);
    }
    root.add(group);
    dissolves.push({ group, u, mats: [...mats], t0: -Infinity, on: false });
  }

  // ---------- particles: one instanced billboard ring buffer, ballistic motion in the shader ----------
  const CAP = low ? 256 : 768;
  const pgeo = own(new THREE.InstancedBufferGeometry());
  pgeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  pgeo.setIndex([0, 1, 2, 0, 2, 3]);
  const attr = {};
  for (const name of ['aP0', 'aV', 'aC', 'aS']) {
    attr[name] = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
    attr[name].setUsage(THREE.DynamicDrawUsage);
    pgeo.setAttribute(name, attr[name]);
  }
  // all start dead: life 1, started long ago
  for (let i = 0; i < CAP; i++) { attr.aP0.array[i * 4 + 3] = -1e6; attr.aV.array[i * 4 + 3] = 1; }
  pgeo.instanceCount = CAP;
  const pmat = own(new THREE.ShaderMaterial({
    name: 'fx.particles', vertexShader: PARTICLE_VS, fragmentShader: PARTICLE_FS,
    uniforms: { uTime: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  const particles = new THREE.Mesh(pgeo, pmat);
  particles.name = 'fx.particles';
  particles.frustumCulled = false;
  particles.renderOrder = 3;
  particles.visible = false;
  root.add(particles);
  let head = 0, particlesEnd = -Infinity, dirty = false;
  // kind, position, velocity, start delay, life, rgb, size, gravity, drag, floorY
  const put = (a, o, x, y, z, w) => { const b = attr[a].array; b[o] = x; b[o + 1] = y; b[o + 2] = z; b[o + 3] = w; };
  function emit(kind, p, v, delay, life, c, size, gravity = 0, drag = 0, floorY = -1e3) {
    const o = head * 4, t0 = clock + delay;
    put('aP0', o, p.x, p.y, p.z, t0);
    put('aV', o, v.x, v.y, v.z, life);
    put('aC', o, c[0], c[1], c[2], KIND[kind]);
    put('aS', o, size, gravity, drag, floorY);
    head = (head + 1) % CAP; // full ring: the oldest particle is recycled
    particlesEnd = Math.max(particlesEnd, t0 + life);
    dirty = true;
  }

  // ---------- water surface: ripple rings + splash glow discs in one decal on the trench ----------
  const hazard = level?.triggers?.find((t) => t.kind === 'hazard');
  const MAX_RIPPLES = low ? 2 : 4, MAX_SPLASHES = 2;
  const ripples = Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0)); // x, z, t0, strength (0 = unused)
  const glows = Array.from({ length: MAX_SPLASHES }, () => new THREE.Vector4(0, 0, 0, 0)); // splash slots: x, z, t0, strength
  let water = null, waterY = -1.5, waterEnd = -Infinity;
  const wb = hazard ? { x0: hazard.min[0], x1: hazard.max[0], z0: hazard.min[2], z1: hazard.max[2] } : null;
  let rmat = null;
  if (hazard) {
    waterY = hazard.max[1];
    const g = own(new THREE.PlaneGeometry(wb.x1 - wb.x0, wb.z1 - wb.z0).rotateX(-Math.PI / 2));
    rmat = own(new THREE.ShaderMaterial({
      name: 'fx.ripples', vertexShader: RIPPLE_VS, fragmentShader: RIPPLE_FS,
      uniforms: { uTime: { value: 0 }, uRip: { value: ripples }, uGlow: { value: glows }, uEnergy: { value: ENERGY } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    water = new THREE.Mesh(g, rmat);
    water.name = 'fx.waterDecal';
    water.position.set((wb.x0 + wb.x1) / 2, waterY + 0.002, (wb.z0 + wb.z1) / 2);
    water.renderOrder = 2; // after the water surface (renderOrder 1)
    water.visible = false;
    root.add(water);
  }
  let ripHead = 0, glowHead = 0;

  // ---------- the one light: permanent, intensity 0 when idle ----------
  const light = new THREE.PointLight(ENERGY, 0, 6, 2);
  light.name = 'fx.light';
  root.add(light);
  const pulse = { t0: -Infinity, peak: 0, length: LIGHT_TIME };
  const pulseValue = (t) => {
    const a = t - pulse.t0;
    return a < 0 || a > pulse.length ? 0 : pulse.peak * Math.min(1, a / 0.03) * (1 - a / pulse.length) ** 2;
  };
  function flash(p, peak, length, dy = 0) {
    if (peak < pulseValue(clock)) return; // a brighter pulse is still running
    pulse.t0 = clock; pulse.peak = peak; pulse.length = length;
    light.position.set(p.x, p.y + dy, p.z);
  }

  scene.add(root);

  // ---------- event handlers (scratch vectors only, no allocation) ----------
  const P = new THREE.Vector3(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), X = new THREE.Vector3(), N = new THREE.Vector3();
  const ONE = new THREE.Vector3(1, 1, 1);
  const C = [0, 0, 0]; // scratch colour, consumed immediately by emit
  const rgb = (r, g, b) => ((C[0] = r), (C[1] = g), (C[2] = b), C);
  const hot = (k) => rgb(HOT[0] * k, HOT[1] * k, HOT[2] * k);
  const energy = (k) => rgb(ENERGY.r * k, ENERGY.g * k, ENERGY.b * k);
  const vec = (out, p) => (Array.isArray(p) ? out.fromArray(p) : p ? out.set(p.x, p.y, p.z) : out.set(0, 0, 0));
  const quat = (p) => (Array.isArray(p) ? Q.fromArray(p) : p ? Q.set(p.x, p.y, p.z, p.w) : Q.identity());

  // random point on the cube surface (world) in X with outward normal in N
  function surfacePoint() {
    const a = Math.floor(Math.random() * 3), s = Math.random() < 0.5 ? -1 : 1;
    X.set(rand(-1, 1) * half.x, rand(-1, 1) * half.y, rand(-1, 1) * half.z).setComponent(a, s * half.getComponent(a));
    N.set(0, 0, 0).setComponent(a, s).applyQuaternion(Q);
    X.applyQuaternion(Q).add(P);
  }

  function dissolve(e) {
    vec(P, e.position); quat(e.quaternion);
    const slot = dissolves.reduce((a, b) => (!b.on && a.on ? b : !a.on && b.on ? a : a.t0 <= b.t0 ? a : b));
    slot.on = true; slot.t0 = clock;
    slot.group.position.copy(P); slot.group.quaternion.copy(Q); slot.group.visible = true;
    slot.u.uInv.value.compose(P, Q, ONE).invert();
    slot.u.uSeed.value.set(rand(0, 9), rand(0, 9), rand(0, 9));
    slot.u.uArc.value = 0;
    for (const [src, m] of slot.mats) {
      // the cell's current power state, read only
      m.color.copy(src.color);
      if (src.emissive) { m.emissive.copy(src.emissive); m.emissiveIntensity = src.emissiveIntensity; }
    }
    // luminous fragments peel off the surface as the burn front passes, then motes drift and fade
    for (let i = 0; i < n(70); i++) {
      surfacePoint();
      V.copy(N).multiplyScalar(rand(0.3, 1.1)); V.y += rand(0.1, 0.5);
      emit('fragment', X, V, rand(0.1, 0.4), rand(0.2, 0.3), hot(rand(1.0, 1.8)), rand(0.012, 0.022), -0.6, 2.5);
    }
    for (let i = 0; i < n(36); i++) {
      surfacePoint();
      V.copy(N).multiplyScalar(rand(0.1, 0.45)); V.y += rand(0.15, 0.5);
      emit('mote', X, V, rand(0.12, 0.35), rand(0.3, 0.35), energy(rand(0.6, 1.2)), rand(0.02, 0.04), -0.3, 1.5);
    }
    // arc sparks snapping off the edges
    if (!low) for (let i = 0; i < 18; i++) {
      surfacePoint();
      V.copy(N).multiplyScalar(rand(1.5, 3.5)); V.x += rand(-1, 1); V.z += rand(-1, 1); V.y += rand(0, 1.5);
      emit('spark', X, V, rand(0, 0.3), rand(0.12, 0.25), hot(2), 0.01, 9.8, 1.5);
    }
    emit('glow', P, V.set(0, 0, 0), 0.02, 0.4, energy(0.45), half.x * 2.6);
    if (!low) emit('ring', P, V, 0.06, 0.35, energy(0.3), half.x * 1.9);
    flash(P, 4, LIGHT_TIME, 1.2);
    if (e.reason === 'water' && hazard) splash(P);
  }

  function splash(at) {
    const x = THREE.MathUtils.clamp(at.x, wb.x0 + 0.3, wb.x1 - 0.3), z = THREE.MathUtils.clamp(at.z, wb.z0 + 0.3, wb.z1 - 0.3);
    glows[glowHead].set(x, z, clock, 0.45); // ring order: a full pool recycles the oldest splash
    glowHead = (glowHead + 1) % MAX_SPLASHES;
    const perSplash = low ? 2 : 3;
    for (let i = 0; i < perSplash; i++) {
      ripples[ripHead].set(x, z, clock + i * 0.11, 0.3 * (1 - i * 0.25));
      ripHead = (ripHead + 1) % MAX_RIPPLES;
    }
    waterEnd = Math.max(waterEnd, clock + 0.25 + RIPPLE_TIME, clock + SPLASH_TIME);
    // crown of droplets thrown up and falling back to the surface
    for (let i = 0; i < n(100); i++) {
      const a = rand(0, Math.PI * 2), r = rand(0.15, 0.42), up = rand(1.5, 3.8), out = rand(0.4, 1.8);
      X.set(x + Math.cos(a) * r, waterY + 0.01, z + Math.sin(a) * r);
      V.set(Math.cos(a) * out, up, Math.sin(a) * out);
      const b = rand(0.25, 0.45);
      emit('droplet', X, V, rand(0, 0.06), 0.68, rgb(0.7 * b, 0.85 * b, 0.9 * b), rand(0.02, 0.032), 9.8, 0, waterY);
    }
    // electrical sparks skittering over the surface
    for (let i = 0; i < n(20); i++) {
      const a = rand(0, Math.PI * 2), r = rand(0.1, 0.5), s = rand(1, 3);
      X.set(x + Math.cos(a) * r, waterY + 0.03, z + Math.sin(a) * r);
      V.set(Math.cos(a) * s, rand(0.5, 2), Math.sin(a) * s);
      emit('spark', X, V, rand(0, 0.35), rand(0.1, 0.25), hot(2.2), 0.011, 9.8, 2, waterY);
    }
    flash(X.set(x, waterY, z), 6, SPLASH_TIME, 1.2);
  }

  const hatch = level?.dispenser?.position ?? [-1, 3, 4.5];
  function release(e) {
    vec(P, e.position ?? hatch);
    const R = Math.min(0.35, (level?.dispenser?.radius ?? 0.45) * 0.8);
    for (let i = 0; i < n(50); i++) {
      const a = rand(0, Math.PI * 2), r = R * rand(0.6, 1.05), out = rand(0.4, 1.6);
      X.set(P.x + Math.cos(a) * r, P.y - 0.02, P.z + Math.sin(a) * r);
      V.set(Math.cos(a) * out, -rand(2.5, 5.5), Math.sin(a) * out);
      emit('spark', X, V, rand(0, 0.1), rand(0.18, 0.35), rgb(0.5, 0.55, 0.6), 0.009, 0, 4);
    }
    for (let i = 0; i < n(10); i++) {
      const a = rand(0, Math.PI * 2), r = R * rand(0.5, 1.1);
      X.set(P.x + Math.cos(a) * r, P.y - rand(0.05, 0.2), P.z + Math.sin(a) * r);
      V.set(Math.cos(a) * rand(0.5, 1.1), -rand(0.6, 1.4), Math.sin(a) * rand(0.5, 1.1));
      emit('haze', X, V, rand(0, 0.12), rand(0.6, 0.9), rgb(0.035, 0.04, 0.045), rand(0.22, 0.35), 0, 2);
    }
  }

  function impact(e) {
    const s = THREE.MathUtils.clamp(((e.speed ?? 0) - 0.8) / 5, 0, 1);
    if (s <= 0) return; // resting ticks stay silent
    vec(P, e.position);
    for (let i = 0; i < n(2 + 6 * s); i++) {
      const a = rand(0, Math.PI * 2), sp = rand(0.4, 1.2) * (0.5 + s);
      V.set(Math.cos(a) * sp, rand(0.05, 0.3), Math.sin(a) * sp);
      emit('haze', P, V, 0, rand(0.4, 0.7), rgb(0.02 + 0.02 * s, 0.021 + 0.02 * s, 0.022 + 0.02 * s), rand(0.08, 0.14), 0, 4); // faint: additive dust must not glow
    }
    for (let i = 0; i < n(1 + 7 * s); i++) {
      const a = rand(0, Math.PI * 2), sp = rand(1, 3) * (0.4 + s);
      V.set(Math.cos(a) * sp, rand(0.5, 2) * (0.4 + s), Math.sin(a) * sp);
      emit('spark', P, V, 0, rand(0.08, 0.2), hot(1.5), 0.008, 9.8, 1, P.y - 0.4);
    }
    emit('glow', P, V.set(0, 0, 0), 0, 0.12, energy(0.15 * s), 0.06 + 0.06 * s);
    flash(P, 1.0 * s, 0.15, 0.5); // 0.5 m up: a closer light hot-spots the metal deck
  }

  const handlers = { dissolve, release, cellImpact: impact };
  // First rendered frame draws every pooled mesh with nothing visible (dissolve fully discarded,
  // particles dead, decal black), so shaders compile at startup instead of on the first event.
  // Repeated when scene.environment changes (the HDRI arrives late and changes the lit programs).
  let warm = true, env = scene.environment;
  const smooth = THREE.MathUtils.smoothstep;

  return {
    root,
    update(snapshot, frame = {}) {
      clock += Math.max(0, frame.dt ?? 0);
      if (scene.environment !== env) { env = scene.environment; warm = true; }
      for (const e of frame.events ?? []) handlers[e.kind]?.(e);
      for (const d of dissolves) {
        if (warm && !d.on) { d.group.visible = true; d.u.uP.value = 2; continue; }
        if (!d.on) { d.group.visible = false; continue; }
        const t = clock - d.t0;
        if (t >= DISSOLVE_TIME) { d.on = false; d.group.visible = false; continue; }
        d.u.uTime.value = clock;
        d.u.uRise.value = smooth(t, 0, 0.08) * (1 - smooth(t, 0.3, 0.55));
        d.u.uSeam.value = smooth(t, 0.02, 0.12) * (1 - smooth(t, 0.3, 0.5));
        d.u.uArc.value = low ? 0 : smooth(t, 0, 0.05) * (1 - smooth(t, 0.3, 0.45));
        d.u.uP.value = smooth(t, 0.06, 0.52) * 1.08;
      }
      if (dirty) { for (const a of Object.values(attr)) a.needsUpdate = true; dirty = false; }
      pmat.uniforms.uTime.value = clock;
      particles.visible = warm || clock < particlesEnd;
      if (water) { rmat.uniforms.uTime.value = clock; water.visible = warm || clock < waterEnd; }
      warm = false;
      light.intensity = pulseValue(clock);
    },
    stats() {
      return {
        dissolves: dissolves.filter((d) => d.on).length,
        splashes: glows.filter((g) => g.w > 0 && clock - g.z < SPLASH_TIME).length,
        ripples: ripples.filter((r) => r.w > 0 && clock - r.z < RIPPLE_TIME).length,
        particleCap: CAP, rippleCap: MAX_RIPPLES, dissolveCap: MAX_DISSOLVES, splashCap: MAX_SPLASHES,
        light: light.intensity,
      };
    },
    dispose() {
      scene.remove(root);
      light.dispose();
      for (const x of owned) x.dispose();
    },
  };
}
