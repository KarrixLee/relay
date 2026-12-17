import * as THREE from 'three';

// Cell lifecycle effects: energy dissolve (+ water short-circuit), dispenser release, cell impacts.
// createLifecycleEffects(scene, {cellMesh, level, low}) → {root, update(snapshot, frame), stats(), dispose()}
// frame = {events, dt, time}. Everything is allocated here, once; events only write into fixed pools.
// Effect clock advances by frame.dt, so effects freeze while the game is paused (dt 0).

export const DISSOLVE_TIME = 0.6; // s, cube fully gone and slot free
export const SPLASH_TIME = 1.2; // s, short-circuit glow, steam and fizzing droplets gone
export const RIPPLE_TIME = 0.9; // s, per ring
const BOLT_SEGMENTS = 24;

const ENERGY = new THREE.Color(0.62, 0.93, 1.0); // white-cyan: paler and bluer than portal teal 0x29e8f1
const HOT = [0.9, 0.98, 1.0];
const HOT_COLOR = new THREE.Color(...HOT);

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
varying vec2 vUv; varying vec3 vCol; varying float vK, vKind, vFizz;
void main() {
  float age = uTime - aP0.w, k = age / aV.w;
  float drag = aS.z, gy = aS.y, floorY = aS.w;
  float sd = drag > 0.0 ? (1.0 - exp(-drag * age)) / drag : age;
  vec3 p = aP0.xyz + aV.xyz * sd - vec3(0.0, 0.5 * gy * age * age, 0.0);
  vec3 vel = aV.xyz * exp(-drag * age) - vec3(0.0, gy * age, 0.0);
  float fizz = 0.0;
  // drag-free falling particles with a floor land analytically, then fizz out on the surface for 0.2 s
  if (drag == 0.0 && gy > 0.0 && floorY > -999.0) {
    float th = (aV.y + sqrt(max(aV.y * aV.y + 2.0 * gy * (aP0.y - floorY), 0.0))) / gy;
    if (age > th) { fizz = (age - th) / 0.2 + 1e-3; p = aP0.xyz + aV.xyz * th; p.y = floorY + 0.01; vel = vec3(0.0); }
  }
  if (age < 0.0 || k > 1.0 || fizz > 1.0 || (drag > 0.0 && p.y < floorY && vel.y < 0.0)) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  float kind = aC.w, size = aS.x, streak = 0.0;
  if (kind < 0.5) streak = 0.03;             // spark
  else if (kind < 1.5) { size *= 1.0 - 0.6 * k; p.xz += vec2(sin(age * 5.0 + aP0.x * 17.0), cos(age * 4.0 + aP0.z * 13.0)) * 0.07 * k; } // mote/ember, drifting
  else if (kind < 2.5) streak = 0.02;       // droplet
  else if (kind < 3.5) size *= 1.0 + 1.8 * k; // haze / steam
  else if (kind < 4.5) size *= 0.2 + 0.8 * sqrt(k); // energy ripple ring
  else if (kind > 5.5) size *= 1.0 - 0.5 * k; // fragment
  if (fizz > 0.0) { streak = 0.0; size *= 1.4 * (1.0 - 0.6 * fizz); }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vec2 c = position.xy, off = c * size;
  if (streak > 0.0) {
    vec2 d = (modelViewMatrix * vec4(vel, 0.0)).xy; float L = length(d);
    vec2 dir = L > 1e-4 ? d / L : vec2(0.0, 1.0);
    off = dir * c.y * (size + L * streak) + vec2(dir.y, -dir.x) * c.x * size; // a rotation: keeps the winding
  }
  mv.xy += off;
  gl_Position = projectionMatrix * mv;
  // near-camera fade, scaled by sprite size, so nothing blobs over the screen
  float fade = smoothstep(0.12 + size * 0.8, 0.35 + size * 2.0, -mv.z);
  vUv = c; vCol = aC.rgb * fade; vK = k; vKind = kind; vFizz = fizz;
}`;

const PARTICLE_FS = /* glsl */ `
varying vec2 vUv; varying vec3 vCol; varying float vK, vKind, vFizz;
void main() {
  float r = length(vUv), win = max(0.0, 1.0 - r * r), a;
  if (vFizz > 0.0) a = win * win * (1.0 - vFizz) * (0.55 + 0.45 * sin(vFizz * 70.0 + vCol.g * 40.0)) * 1.6;
  else if (vKind < 0.5 || (vKind > 1.5 && vKind < 2.5)) a = (1.0 - smoothstep(0.0, 1.0, abs(vUv.x))) * (1.0 - smoothstep(0.2, 1.0, abs(vUv.y))) * (1.0 - 0.7 * vK);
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

// Lightning: camera-facing ribbons whose jagged path is rebuilt in the vertex shader ~24 times a
// second (per-bolt phase), with endpoint wander, stutter and an optional parent bolt to branch from.
const BOLT_VS = /* glsl */ `
uniform float uTime;
attribute vec4 aA, aB, aP, aQ, aR;
// aA start+t0 | aB end+life | aP seed,width,intensity,wander | aQ parent start+tp (tp<0: none) | aR parent end+parent seed
varying float vX, vI, vCore;
float bh(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float bn(float x, float s) { float i = floor(x); return mix(bh(i + s), bh(i + 1.0 + s), fract(x)) * 2.0 - 1.0; } // linear: sharp kinks
vec3 wander(float fr, float seed, float w) { return vec3(bh(fr * 1.31 + seed * 5.3) - 0.5, 0.0, bh(fr * 1.73 + seed * 9.1) - 0.5) * 2.0 * w; }
vec3 boltAt(float t, vec3 A, vec3 B, float seed, float fr) {
  vec3 d = B - A; float L = max(length(d), 1e-4); vec3 dir = d / L;
  vec3 s1 = normalize(cross(dir, abs(dir.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0))), s2 = cross(dir, s1);
  float s = seed * 13.7 + fr * 3.17;
  float x = bn(t * 5.0, s) * 0.55 + bn(t * 11.0, s + 31.3) * 0.3 + bn(t * 23.0, s + 62.9) * 0.15;
  float y = bn(t * 5.0, s + 95.1) * 0.55 + bn(t * 11.0, s + 126.7) * 0.3 + bn(t * 23.0, s + 158.3) * 0.15;
  return A + d * t + (s1 * x + s2 * y) * sin(3.14159 * t) * L * 0.17;
}
void main() {
  float age = uTime - aA.w, k = age / aB.w, seed = aP.x;
  float fr = floor(uTime * 24.0 + seed * 3.0);
  float duty = mix(0.97, 0.35, k); // stutter: more dropouts as the discharge decays
  if (age < 0.0 || k > 1.0 || bh(fr * 0.37 + seed * 11.0) > duty) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  vec3 A = aA.xyz, B = aB.xyz + wander(fr, seed, aP.w);
  if (aQ.w >= 0.0) { float pf = floor(uTime * 24.0 + aR.w * 3.0); A = boltAt(aQ.w, aQ.xyz, aR.xyz + wander(pf, aR.w, aP.w), aR.w, pf); }
  float t = position.x;
  vec3 p = boltAt(t, A, B, seed, fr), p2 = boltAt(t + 0.02, A, B, seed, fr);
  vec4 mv = modelViewMatrix * vec4(p, 1.0), mv2 = modelViewMatrix * vec4(p2, 1.0);
  vec2 tg = mv2.xy - mv.xy; tg = length(tg) > 1e-6 ? normalize(tg) : vec2(0.0, 1.0);
  float w = aP.y * mix(1.0, 0.45, t) * (0.75 + 0.5 * bh(fr + seed * 2.0));
  mv.xy += vec2(tg.y, -tg.x) * position.y * w;
  gl_Position = projectionMatrix * mv;
  float env = k < 0.2 ? 1.0 : pow(1.0 - (k - 0.2) / 0.8, 1.6);
  vX = position.y;
  vI = aP.z * env * (0.7 + 0.6 * bh(fr * 2.1 + seed)) * smoothstep(0.2, 0.9, -mv.z);
  vCore = 18.0 + 60.0 * (1.0 - min(1.0, aP.y / 0.12)); // thinner ribbons keep a relatively wider core
}`;

const BOLT_FS = /* glsl */ `
uniform vec3 uEnergy, uHot;
varying float vX, vI, vCore;
void main() {
  float x2 = vX * vX, core = exp(-x2 * vCore), glow = exp(-x2 * 3.5) * (1.0 - x2);
  gl_FragColor = vec4(mix(uEnergy, uHot, core) * (core * 2.2 + glow * 0.4) * vI, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const RIPPLE_VS = /* glsl */ `
varying vec2 vXZ;
void main() { vec4 w = modelMatrix * vec4(position, 1.0); vXZ = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const RIPPLE_FS = /* glsl */ `
uniform float uTime, uFlick; uniform vec4 uRip[4]; uniform vec4 uGlow[2]; uniform vec3 uEnergy, uHot;
varying vec2 vXZ;
${NOISE}
void main() {
  vec3 col = vec3(0.0);
  float fr = floor(uTime * 25.0);
  for (int i = 0; i < 4; i++) {
    vec4 r = uRip[i]; float a = uTime - r.z;
    if (r.w <= 0.0 || a < 0.0 || a > ${RIPPLE_TIME.toFixed(3)}) continue;
    vec2 o = vXZ - r.xy; float d = length(o), ang = atan(o.y, o.x);
    float k = a / ${RIPPLE_TIME.toFixed(3)}, rad = (0.1 + 2.0 * (1.0 - exp(-2.6 * a))) * (1.0 + 0.04 * sin(ang * 5.0 + r.z * 9.0)), w = 0.03 + 0.05 * k;
    float ring = exp(-pow((d - rad) / w, 2.0)) + 0.45 * exp(-pow((d - rad * 0.6) / (w * 0.8), 2.0));
    float shimmer = 0.6 + 0.9 * smoothstep(0.4, 0.8, fxNoise(vec3(ang * 7.0, a * 3.0, fr * 0.53 + r.z))); // faint electric crawl
    col += mix(vec3(0.6, 0.85, 1.0), uHot, 0.3) * ring * shimmer * r.w * pow(1.0 - k, 1.6) * smoothstep(0.0, 0.05, a);
  }
  for (int i = 0; i < 2; i++) {
    vec4 g = uGlow[i]; float a = uTime - g.z;
    if (g.w <= 0.0 || a < 0.0 || a > ${SPLASH_TIME.toFixed(3)}) continue;
    float k = a / ${SPLASH_TIME.toFixed(3)};
    vec2 o = vXZ - g.xy; float d = length(o), ang = atan(o.y, o.x);
    // water lit from below: hot flickering core for the discharge, long cyan tail
    float under = exp(-d * d / (0.3 + 1.4 * k)) * smoothstep(0.0, 0.02, a) * (exp(-a * 4.0) * (0.5 + 0.5 * uFlick) + 0.22 * (1.0 - k) * (1.0 - k));
    col += uEnergy * vec3(0.22, 0.72, 0.85) * under * g.w;
    // electrified ring racing outward with a crackling edge
    float R = 0.35 + 2.3 * (1.0 - exp(-3.0 * a)), ew = 0.035 + 0.06 * k;
    float crack = fxNoise(vec3(ang * 6.0 + g.z, d * 2.0, fr * 0.71));
    float edge = exp(-pow((d - R) / ew, 2.0)) * (0.3 + 1.7 * smoothstep(0.45, 0.72, crack));
    col += mix(uEnergy * vec3(0.3, 0.8, 0.9), uHot, 0.15) * edge * g.w * 1.3 * smoothstep(0.0, 0.03, a) * (1.0 - smoothstep(0.1, 0.8, a));
#ifndef FX_LOW
    // crackling filaments across the lit water inside the ring
    if (a < 0.6 && d < R) {
      float fil = 1.0 - smoothstep(0.0, 0.03, abs(fxFbm(vec3(vXZ * 2.4, fr * 0.37 + g.z)) - 0.5));
      col += uHot * fil * exp(-d * 1.2) * g.w * 1.1 * (1.0 - smoothstep(0.05, 0.6, a)) * (0.35 + 0.65 * uFlick);
    }
#endif
  }
  // Bound additive energy where multiple ripples and discharges overlap.
  col /= 1.0 + max(col.r, max(col.g, col.b));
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
    dissolves.push({ group, u, mats: [...mats], t0: -Infinity, on: false, arcGain: 1 });
  }

  // ---------- particles: one instanced billboard ring buffer, ballistic motion in the shader ----------
  const CAP = low ? 384 : 1024;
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
  const attrList = Object.values(attr);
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

  // ---------- lightning: one instanced ribbon ring buffer, path rebuilt on the GPU ----------
  const BOLT_CAP = low ? 6 : 24;
  const bgeo = own(new THREE.InstancedBufferGeometry());
  const strip = [], idx = [];
  for (let i = 0; i <= BOLT_SEGMENTS; i++) strip.push(i / BOLT_SEGMENTS, -1, 0, i / BOLT_SEGMENTS, 1, 0);
  for (let i = 0; i < BOLT_SEGMENTS; i++) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  bgeo.setAttribute('position', new THREE.Float32BufferAttribute(strip, 3));
  bgeo.setIndex(idx);
  const battr = {};
  for (const name of ['aA', 'aB', 'aP', 'aQ', 'aR']) {
    battr[name] = new THREE.InstancedBufferAttribute(new Float32Array(BOLT_CAP * 4), 4);
    battr[name].setUsage(THREE.DynamicDrawUsage);
    bgeo.setAttribute(name, battr[name]);
  }
  for (let i = 0; i < BOLT_CAP; i++) { battr.aA.array[i * 4 + 3] = -1e6; battr.aB.array[i * 4 + 3] = 1; battr.aQ.array[i * 4 + 3] = -1; }
  bgeo.instanceCount = BOLT_CAP;
  const battrList = Object.values(battr);
  const bmat = own(new THREE.ShaderMaterial({
    name: 'fx.bolts', vertexShader: BOLT_VS, fragmentShader: BOLT_FS,
    uniforms: { uTime: { value: 0 }, uEnergy: { value: ENERGY }, uHot: { value: HOT_COLOR } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }));
  const bolts = new THREE.Mesh(bgeo, bmat);
  bolts.name = 'fx.bolts';
  bolts.frustumCulled = false;
  bolts.renderOrder = 4;
  bolts.visible = false;
  root.add(bolts);
  let bhead = 0, boltsEnd = -Infinity, bdirty = false;
  const bput = (a, o, x, y, z, w) => { const b = battr[a].array; b[o] = x; b[o + 1] = y; b[o + 2] = z; b[o + 3] = w; };
  // a → b; parent = slot index of a bolt to branch from at tp (its path start is then computed on the GPU)
  function bolt(a, b, delay, life, width, intensity, wanderR = 0, parent = -1, tp = 0) {
    const i = bhead, o = i * 4, t0 = clock + delay;
    bput('aA', o, a.x, a.y, a.z, t0);
    bput('aB', o, b.x, b.y, b.z, life);
    bput('aP', o, Math.random() * 100, width, intensity, wanderR);
    if (parent >= 0) {
      const po = parent * 4, pa = battr.aA.array, pb = battr.aB.array;
      bput('aQ', o, pa[po], pa[po + 1], pa[po + 2], tp);
      bput('aR', o, pb[po], pb[po + 1], pb[po + 2], battr.aP.array[po]);
    } else bput('aQ', o, 0, 0, 0, -1);
    bhead = (bhead + 1) % BOLT_CAP; // full ring: the oldest bolt is recycled
    boltsEnd = Math.max(boltsEnd, t0 + life);
    bdirty = true;
    return i;
  }

  // ---------- water surface: ripple rings + short-circuit glow in one decal on the trench ----------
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
      uniforms: { uTime: { value: 0 }, uFlick: { value: 1 }, uRip: { value: ripples }, uGlow: { value: glows }, uEnergy: { value: ENERGY }, uHot: { value: HOT_COLOR } },
      defines: low ? { FX_LOW: 1 } : {},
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
  // pulse: fast attack, hold, exponential decay, ends at `length`; `flick` blends in a 25 Hz stutter
  const pulse = { t0: -Infinity, peak: 0, hold: 0, rate: 1, length: 0, flick: 0 };
  let flicker = 1, flickFrame = -1;
  const pulseValue = (t) => {
    const a = t - pulse.t0;
    if (a < 0 || a > pulse.length) return 0;
    const v = pulse.peak * Math.min(1, a / 0.015) * Math.exp(-Math.max(0, a - pulse.hold) * pulse.rate) * (1 - a / pulse.length);
    return v * (1 - pulse.flick + pulse.flick * flicker);
  };
  function flash(p, peak, length, dy = 0, hold = 0, rate = 6, flick = 0) {
    if (peak < pulseValue(clock)) return; // a brighter pulse is still running
    pulse.t0 = clock; pulse.peak = peak; pulse.length = length; pulse.hold = hold; pulse.rate = rate; pulse.flick = flick;
    light.position.set(p.x, p.y + dy, p.z);
  }

  scene.add(root);

  // ---------- event handlers (scratch vectors only, no allocation) ----------
  const P = new THREE.Vector3(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), X = new THREE.Vector3(), N = new THREE.Vector3(), Y = new THREE.Vector3();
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

  // random point on the lower half of the cube (world Y), for discharges into the water
  function lowerPoint() { for (let i = 0; i < 6; i++) { surfacePoint(); if (X.y <= P.y) return; } }
  // short bolt crawling over one face, held 2 cm off it
  function crawler(delay, life, intensity) {
    surfacePoint(); Y.copy(X).addScaledVector(N, 0.02);
    const nx = N.x, ny = N.y, nz = N.z;
    for (let i = 0; i < 4; i++) { surfacePoint(); if (N.x === nx && N.y === ny && N.z === nz) break; }
    X.addScaledVector(N, 0.02);
    bolt(Y, X, delay, life, 0.035, intensity, 0);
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
    // A water hit already has its own flash and under-surface radiance.
    const wet = e.reason === 'water' && hazard;
    emit('glow', P, V.set(0, 0, 0), 0.02, 0.4, energy(wet ? 0.09 : 0.45), half.x * (wet ? 1.7 : 2.6));
    if (!low) emit('ring', P, V, 0.06, 0.35, energy(0.3), half.x * 1.9);
    slot.arcGain = wet ? 2 : 1.4;
    if (wet) return splash(P);
    // dry discharge: bolts crawl over the faces and snap out into the air, stuttering for ~0.4 s
    if (!low) {
      for (let i = 0; i < 3; i++) crawler(rand(0, 0.2), rand(0.3, 0.45), 1.1);
      for (let i = 0; i < 3; i++) {
        surfacePoint(); Y.copy(X);
        X.addScaledVector(N, rand(0.25, 0.5)).add(V.set(rand(-0.15, 0.15), rand(-0.05, 0.2), rand(-0.15, 0.15)));
        bolt(Y, X, rand(0, 0.25), rand(0.15, 0.3), 0.045, 1.0, 0.08);
      }
    }
    flash(P, 5, 0.6, 1.2, 0.05, 5, 0.45);
  }

  // Short circuit: violent discharge from the cube into the water and across it, electrified glow,
  // steam, hot sparks and droplets fizzing out on the surface. Peak in the first 0.15 s, tail to 1.2 s.
  function splash(at) {
    const x = THREE.MathUtils.clamp(at.x, wb.x0 + 0.3, wb.x1 - 0.3), z = THREE.MathUtils.clamp(at.z, wb.z0 + 0.3, wb.z1 - 0.3);
    const wy = waterY + 0.015;
    glows[glowHead].set(x, z, clock, 1); // ring order: a full pool recycles the oldest splash
    glowHead = (glowHead + 1) % MAX_SPLASHES;
    const perSplash = low ? 2 : 3;
    for (let i = 0; i < perSplash; i++) {
      ripples[ripHead].set(x, z, clock + 0.05 + i * 0.12, 0.32 * (1 - i * 0.25));
      ripHead = (ripHead + 1) % MAX_RIPPLES;
    }
    waterEnd = Math.max(waterEnd, clock + 0.3 + RIPPLE_TIME, clock + SPLASH_TIME);
    // flash: a hot white burst, then a cyan bloom that hangs on
    emit('glow', P, V.set(0, 0, 0), 0, 0.14, hot(0.19), 0.48);
    emit('glow', P, V, 0.02, 0.6, energy(0.12), 0.6);
    // lightning from the lower cube into the water, endpoints skittering, with branches
    const mains = low ? 3 : 6;
    let first = -1;
    for (let i = 0; i < mains; i++) {
      lowerPoint(); Y.copy(X);
      const a = (i / mains) * Math.PI * 2 + rand(-0.4, 0.4), r = rand(0.55, 1.4);
      X.set(x + Math.cos(a) * r, wy, z + Math.sin(a) * r);
      const k = bolt(Y, X, rand(0, 0.02), rand(0.5, 0.6), 0.07, 1.0, 0.3);
      if (first < 0) first = k;
    }
    if (!low) {
      for (let i = 0; i < 4; i++) {
        const parent = (first + (i % mains)) % BOLT_CAP, a = rand(0, Math.PI * 2), r = rand(0.9, 1.9);
        X.set(x + Math.cos(a) * r, wy, z + Math.sin(a) * r);
        bolt(X, X, rand(0.01, 0.12), rand(0.25, 0.4), 0.045, 0.8, 0.3, parent, rand(0.35, 0.75));
      }
      // arcs skittering outward over the surface
      for (let i = 0; i < 6; i++) {
        const a = rand(0, Math.PI * 2), r0 = rand(0.35, 0.6), r1 = rand(1.3, 2.5), a1 = a + rand(-0.5, 0.5);
        Y.set(x + Math.cos(a) * r0, wy, z + Math.sin(a) * r0);
        X.set(x + Math.cos(a1) * r1, wy, z + Math.sin(a1) * r1);
        bolt(Y, X, rand(0.02, 0.2), rand(0.3, 0.42), 0.05, 0.9, 0.35);
      }
      for (let i = 0; i < 3; i++) crawler(rand(0, 0.15), rand(0.35, 0.48), 1.0); // all bolts end by 0.63 s
    }
    // crown of droplets thrown up, falling back and fizzing on the surface
    for (let i = 0; i < n(120); i++) {
      const a = rand(0, Math.PI * 2), r = rand(0.15, 0.45), up = rand(1.5, 4.2), out = rand(0.4, 2.0);
      X.set(x + Math.cos(a) * r, waterY + 0.01, z + Math.sin(a) * r);
      V.set(Math.cos(a) * out, up, Math.sin(a) * out);
      const b = rand(0.3, 0.55);
      emit('droplet', X, V, rand(0, 0.06), 1.2, rgb(0.6 * b, 0.85 * b, 1.0 * b), rand(0.02, 0.032), 9.8, 0, waterY);
    }
    // hot sparks blown out of the cube, fizzing out where they land
    for (let i = 0; i < n(50); i++) {
      surfacePoint();
      V.copy(N).multiplyScalar(rand(1, 2.5)); V.x += rand(-1.2, 1.2); V.z += rand(-1.2, 1.2); V.y = Math.abs(V.y) + rand(1, 3.5);
      emit('spark', X, V, rand(0, 0.15), 1.1, hot(rand(2, 3.2)), rand(0.008, 0.012), 9.8, 0, waterY);
    }
    // electrical sparks skittering over the surface
    for (let i = 0; i < n(24); i++) {
      const a = rand(0, Math.PI * 2), r = rand(0.1, 0.6), s = rand(1, 3.5);
      X.set(x + Math.cos(a) * r, waterY + 0.03, z + Math.sin(a) * r);
      V.set(Math.cos(a) * s, rand(0.5, 2), Math.sin(a) * s);
      emit('spark', X, V, rand(0, 0.45), rand(0.1, 0.25), hot(2.4), 0.011, 9.8, 2, waterY);
    }
    // steam: soft puffs rising off the hot water, lit by the glow
    for (let i = 0; i < n(16); i++) {
      const a = rand(0, Math.PI * 2), r = rand(0.1, 0.7);
      X.set(x + Math.cos(a) * r, waterY + 0.05, z + Math.sin(a) * r);
      V.set(Math.cos(a) * 0.15, rand(0.35, 0.8), Math.sin(a) * 0.15);
      emit('haze', X, V, rand(0.04, 0.35), rand(0.8, 1.1), rgb(0.02, 0.026, 0.03), rand(0.22, 0.4), -0.2, 1.2);
    }
    // embers drifting up out of the discharge
    for (let i = 0; i < n(30); i++) {
      surfacePoint();
      V.set(rand(-0.3, 0.3), rand(0.3, 0.9), rand(-0.3, 0.3));
      emit('mote', X, V, rand(0.08, 0.4), rand(0.7, 0.8), hot(rand(0.9, 1.6)), rand(0.01, 0.018), -0.4, 1.2);
    }
    flash(X.set(x, waterY, z), 2.2, SPLASH_TIME, 1.1, 0.12, 4, 0.75);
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
      const fr = Math.floor(clock * 25);
      if (fr !== flickFrame) { flickFrame = fr; flicker = 0.15 + 0.85 * Math.sqrt(Math.random()); }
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
        d.u.uArc.value = low ? 0 : d.arcGain * smooth(t, 0, 0.04) * (1 - smooth(t, 0.35, 0.5));
        d.u.uP.value = smooth(t, 0.06, 0.52) * 1.08;
      }
      if (dirty) { for (const a of attrList) a.needsUpdate = true; dirty = false; }
      pmat.uniforms.uTime.value = clock;
      particles.visible = warm || clock < particlesEnd;
      if (bdirty) { for (const a of battrList) a.needsUpdate = true; bdirty = false; }
      bmat.uniforms.uTime.value = clock;
      bolts.visible = warm || clock < boltsEnd;
      if (water) { rmat.uniforms.uTime.value = clock; rmat.uniforms.uFlick.value = flicker; water.visible = warm || clock < waterEnd; }
      warm = false;
      light.intensity = pulseValue(clock);
    },
    stats() {
      return {
        dissolves: dissolves.filter((d) => d.on).length,
        splashes: glows.filter((g) => g.w > 0 && clock - g.z < SPLASH_TIME).length,
        ripples: ripples.filter((r) => r.w > 0 && clock - r.z < RIPPLE_TIME).length,
        bolts: Array.from({ length: BOLT_CAP }, (_, i) => clock < battr.aA.array[i * 4 + 3] + battr.aB.array[i * 4 + 3]).filter(Boolean).length,
        particleCap: CAP, boltCap: BOLT_CAP, rippleCap: MAX_RIPPLES, dissolveCap: MAX_DISSOLVES, splashCap: MAX_SPLASHES,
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
