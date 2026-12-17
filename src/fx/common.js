import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Shared pieces for the emitter, shot and tether effects. Nothing here allocates per frame.

export const SLOT_COLORS = [0x22ffe1, 0xff942b];

// Exact damped-spring step toward target, valid for any dt (zeta <= 1). s = {x, v}.
// Closed form, so 30, 60 and 144 Hz frame steps land on the same curve.
export function springStep(s, target, omega, zeta, dt) {
  const x0 = s.x - target, v0 = s.v;
  if (zeta >= 1) {
    const e = Math.exp(-omega * dt), t = (v0 + omega * x0) * dt;
    s.x = target + (x0 + t) * e;
    s.v = (v0 - omega * t) * e;
    return s;
  }
  const a = zeta * omega, wd = omega * Math.sqrt(1 - zeta * zeta);
  const e = Math.exp(-a * dt), c = Math.cos(wd * dt), sn = Math.sin(wd * dt);
  const b = (v0 + a * x0) / wd;
  s.x = target + e * (x0 * c + b * sn);
  s.v = e * (v0 * c - (a * b + x0 * wd) * sn);
  return s;
}

// Exact integral of a critically damped spring's value over the next dt (call before springStep).
// Lets a spring drive a rate (e.g. spin speed) and the phase stay exact for any dt.
export function springIntegral(s, target, omega, dt) {
  const x0 = s.x - target, b = s.v + omega * x0, e = Math.exp(-omega * dt);
  return target * dt + x0 * (1 - e) / omega + b * (1 - e * (1 + omega * dt)) / (omega * omega);
}

// Procedural soft dot: white RGB, radial alpha. Used by every additive sprite, so no image loads.
export function glowTexture(size = 64) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (x + 0.5) / size * 2 - 1, dy = (y + 0.5) / size * 2 - 1;
    const r = Math.min(1, Math.hypot(dx, dy));
    const i = (y * size + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = 255;
    data[i + 3] = Math.round(255 * (1 - r) * (1 - r) * (0.35 + 0.65 * Math.exp(-r * r * 9)));
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function additive(map, extra = {}) {
  return new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    toneMapped: false, side: THREE.DoubleSide, ...extra,
  });
}

// Camera-facing ribbon segments in one preallocated draw. Per-vertex colour carries intensity.
// Width and colour come from ribbons.style, written in place by the caller: passing fresh doubles
// as call arguments makes V8 box them, which would allocate for every segment.
export function createRibbons(maxSegments, material) {
  const position = new Float32Array(maxSegments * 12);
  const color = new Float32Array(maxSegments * 12);
  const uv = new Float32Array(maxSegments * 8);
  const index = new Uint16Array(maxSegments * 6);
  for (let i = 0; i < maxSegments; i++) {
    uv.set([0, 0.5, 1, 0.5, 0, 0.5, 1, 0.5], i * 8);
    const v = i * 4;
    index.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], i * 6);
  }
  const geometry = new THREE.BufferGeometry();
  const positionAttr = new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage);
  const colorAttr = new THREE.BufferAttribute(color, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positionAttr);
  geometry.setAttribute('color', colorAttr);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.setDrawRange(0, 0);
  // Stays visible with an empty draw range so its program compiles on the first frame, not the first shot.
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const d = new THREE.Vector3(), side = new THREE.Vector3(), mid = new THREE.Vector3();
  let count = 0;
  const style = {width: 0.01, r: 1, g: 1, b: 1};
  return {
    mesh,
    style,
    begin() { count = 0; },
    // a, b and eye share the mesh's local space.
    segment(a, b, eye) {
      const width = style.width, r = style.r, g = style.g, bl = style.b;
      if (count >= maxSegments) return;
      d.subVectors(b, a);
      mid.addVectors(a, b).multiplyScalar(0.5).sub(eye);
      side.crossVectors(d, mid);
      const len = side.length();
      if (len < 1e-9) return;
      side.multiplyScalar(width / 2 / len);
      const p = count * 12;
      position[p] = a.x - side.x; position[p + 1] = a.y - side.y; position[p + 2] = a.z - side.z;
      position[p + 3] = a.x + side.x; position[p + 4] = a.y + side.y; position[p + 5] = a.z + side.z;
      position[p + 6] = b.x - side.x; position[p + 7] = b.y - side.y; position[p + 8] = b.z - side.z;
      position[p + 9] = b.x + side.x; position[p + 10] = b.y + side.y; position[p + 11] = b.z + side.z;
      for (let k = 0; k < 12; k += 3) { color[p + k] = r; color[p + k + 1] = g; color[p + k + 2] = bl; }
      count++;
    },
    end() {
      geometry.setDrawRange(0, count * 6);
      if (count) { positionAttr.needsUpdate = true; colorAttr.needsUpdate = true; }
    },
    get count() { return count; },
    dispose() { geometry.dispose(); },
  };
}

// xorshift32 on an int32 field. Math.random() returns a fresh heap number per call in V8.
const rng = {s: 0x2f6b4e1d};
export function rand() {
  let x = rng.s;
  x ^= x << 13; x ^= x >> 17; x ^= x << 5;
  rng.s = x | 0;
  return (x >>> 8) / 16777216;
}

// Jagged arc from a to b into out[0..n], displaced along bulgeDir and jittered. Raw field math:
// no doubles cross a call boundary per point.
export function jaggedArc(out, n, a, b, jitter, bulgeDir, bulge) {
  for (let i = 0; i <= n; i++) {
    const u = i / n, env = Math.sin(Math.PI * u), bend = bulge * env;
    const j = i > 0 && i < n ? jitter * env : 0, p = out[i];
    p.x = a.x + (b.x - a.x) * u + bulgeDir.x * bend + (rand() - 0.5) * j;
    p.y = a.y + (b.y - a.y) * u + bulgeDir.y * bend + (rand() - 0.5) * j;
    p.z = a.z + (b.z - a.z) * u + bulgeDir.z * bend + (rand() - 0.5) * j;
  }
}

// ---------------------------------------------------------------------------------------------
// GPU particles. Motion is evaluated in the vertex shader from per-instance seeds and a clock the
// owner advances with frame.dt (so pause freezes them). The CPU writes instance data only when it
// emits, into fixed ring buffers, and uploads just the touched range. All draws are additive soft
// sprites: depthWrite off, world-space size, faded out near the camera so nothing blobs the screen.

// Scalar uniforms get their own class: plain {value} literals share one hidden class with texture
// and vector uniforms, so V8 would box every float written to them (an allocation per write).
class Float1 { constructor(value) { this.value = value; } }
const f1 = value => new Float1(value);

const SOFT_FRAGMENT = /* glsl */`
  varying vec3 vColor;
  varying vec2 vUv;
  #include <clipping_planes_pars_fragment>
  void main() {
    #include <clipping_planes_fragment>
    float d = length(vUv * 2.0 - 1.0);
    float a = max(0.0, 1.0 - d);
    a *= a * (0.45 + 0.55 * exp(-d * d * 10.0));
    gl_FragColor = vec4(vColor * a, 1.0);
    #include <colorspace_fragment>
  }`;

function gpuMaterial(vertexShader, uniforms, fragmentShader = SOFT_FRAGMENT) {
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false,
  });
  material.clipping = true; // honour the portal pass's clipping plane
  return material;
}

function instancedQuads(count, attributes) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.getAttribute('position'));
  geometry.setAttribute('uv', quad.getAttribute('uv'));
  geometry.instanceCount = count;
  const out = {};
  for (const [name, size, dynamic] of attributes) {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
    if (dynamic) attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attr);
    out[name] = attr;
  }
  return {geometry, attrs: out};
}

// Ring-buffer uploads: only the instances written since the last flush go to the GPU.
// The range objects are reused: addUpdateRange() would allocate one per attribute per flush.
function dirtyRange(attrs, capacity) {
  const r = {lo: capacity, hi: -1, plo: capacity, phi: -1};
  const ranges = attrs.map(() => ({start: 0, count: 0}));
  return {
    mark(i) { if (i < r.lo) r.lo = i; if (i > r.hi) r.hi = i; },
    flush() {
      if (r.hi < 0) return;
      // The renderer clears updateRanges once it uploads. If ours is still queued (a frame went by
      // without drawing this mesh), widen it rather than drop the earlier writes.
      const a0 = attrs[0];
      if (a0.updateRanges.length === 1 && a0.updateRanges[0] === ranges[0]) {
        if (r.plo < r.lo) r.lo = r.plo;
        if (r.phi > r.hi) r.hi = r.phi;
      }
      for (let k = 0; k < attrs.length; k++) {
        const a = attrs[k], range = ranges[k];
        range.start = r.lo * a.itemSize;
        range.count = (r.hi - r.lo + 1) * a.itemSize;
        if (a.updateRanges.length === 1) a.updateRanges[0] = range;
        else { a.updateRanges.length = 0; a.updateRanges.push(range); }
        a.needsUpdate = true;
      }
      r.plo = r.lo; r.phi = r.hi;
      r.lo = capacity; r.hi = -1;
    },
  };
}

const SPARK_VERTEX = /* glsl */`
  uniform float uTime, uNear;
  attribute vec4 aA; // origin.xyz, birth time
  attribute vec4 aB; // velocity.xyz, life
  attribute vec4 aC; // colour.rgb, size
  attribute vec4 aD; // drag, gravity scale, stretch (s), flicker
  varying vec3 vColor;
  varying vec2 vUv;
  #include <clipping_planes_pars_vertex>
  void main() {
    vUv = uv;
    float age = uTime - aA.w, k = age / aB.w;
    if (age < 0.0 || k >= 1.0) { vColor = vec3(0.0); gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
    float drag = aD.x, e = exp(-drag * age);
    float f = drag > 0.001 ? (1.0 - e) / drag : age;
    vec3 g = vec3(0.0, -9.8 * aD.y, 0.0);
    vec3 p = aA.xyz + aB.xyz * f + 0.5 * g * age * age;
    vec3 v = aB.xyz * e + g * age;
    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    vec2 dir = (mat3(modelViewMatrix) * v).xy;
    float sp = length(dir);
    dir = sp > 1e-4 ? dir / sp : vec2(0.0, 1.0);
    float size = aC.w * (1.0 - 0.5 * k);
    // (dir.y, -dir.x) keeps the quad front-facing: a mirrored basis would be back-face culled.
    mvPosition.xy += vec2(dir.y, -dir.x) * position.x * size + dir * position.y * (size + sp * aD.z);
    #include <clipping_planes_vertex>
    gl_Position = projectionMatrix * mvPosition;
    float flick = aD.w > 0.0 ? 1.0 - aD.w * (0.5 + 0.5 * sin(uTime * 70.0 + aA.x * 53.0 + aA.z * 31.0 + aB.x * 7.0)) : 1.0;
    float fade = 1.0 - k;
    vColor = aC.rgb * fade * fade * flick * smoothstep(uNear * 0.2, uNear, -mvPosition.z);
  }`;

// Velocity-stretched spark streaks and embers. Fill pool.p, then call pool.emit().
export function createSparkPool(capacity, near = 0.55) {
  const {geometry, attrs} = instancedQuads(capacity, [['aA', 4, 1], ['aB', 4, 1], ['aC', 4, 1], ['aD', 4, 1]]);
  for (let i = 0; i < capacity; i++) attrs.aB.array[i * 4 + 3] = 1e-3; // born dead
  for (let i = 0; i < capacity; i++) attrs.aA.array[i * 4 + 3] = -1e3;
  const uniforms = {uTime: f1(0), uNear: f1(near)};
  const material = gpuMaterial(SPARK_VERTEX, uniforms);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const list = [attrs.aA, attrs.aB, attrs.aC, attrs.aD];
  const dirty = dirtyRange(list, capacity);
  const p = {x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 1, g: 1, b: 1, life: 0.5, size: 0.02,
    drag: 0, gravity: 0, stretch: 0, flicker: 0};
  const A = attrs.aA.array, B = attrs.aB.array, C = attrs.aC.array, D = attrs.aD.array;
  const st = {cursor: 0, emitted: 0, time: 0};
  return {
    mesh, p, capacity, uniforms,
    get emitted() { return st.emitted; },
    emit() {
      const i = st.cursor, o = i * 4;
      st.cursor = (i + 1) % capacity;
      st.emitted++;
      A[o] = p.x; A[o + 1] = p.y; A[o + 2] = p.z; A[o + 3] = st.time;
      B[o] = p.vx; B[o + 1] = p.vy; B[o + 2] = p.vz; B[o + 3] = p.life;
      C[o] = p.r; C[o + 1] = p.g; C[o + 2] = p.b; C[o + 3] = p.size;
      D[o] = p.drag; D[o + 1] = p.gravity; D[o + 2] = p.stretch; D[o + 3] = p.flicker;
      dirty.mark(i);
    },
    // Live particles, counted on the CPU for tests and stats only.
    alive() {
      let n = 0;
      for (let i = 0; i < capacity; i++) if (st.time - A[i * 4 + 3] < B[i * 4 + 3]) n++;
      return n;
    },
    update(time) { st.time = time; uniforms.uTime.value = time; dirty.flush(); },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}

const RING_VERTEX = /* glsl */`
  uniform float uTime;
  attribute vec4 aA; // centre.xyz, birth time
  attribute vec4 aB; // normal.xyz (zero = face the camera), life
  attribute vec4 aC; // colour.rgb, radius
  attribute vec4 aD; // width, kind (0 ring, 1 glow disc), flicker, unused
  varying vec3 vColor;
  varying vec2 vUv;
  varying vec3 vRing; // progress, width, kind
  #include <clipping_planes_pars_vertex>
  void main() {
    float age = uTime - aA.w, k = age / aB.w;
    vUv = uv;
    vRing = vec3(k, aD.x, aD.y);
    if (age < 0.0 || k >= 1.0) { vColor = vec3(0.0); gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
    float grow = aD.y > 0.5 ? 0.6 + 0.4 * (1.0 - exp(-k * 6.0)) : 0.1 + 0.9 * (1.0 - pow(1.0 - k, 3.0));
    float r = aC.w * grow * 1.35;
    vec4 mvPosition;
    if (dot(aB.xyz, aB.xyz) < 0.5) {
      mvPosition = modelViewMatrix * vec4(aA.xyz, 1.0);
      mvPosition.xy += position.xy * 2.0 * r;
    } else {
      vec3 n = normalize(aB.xyz);
      vec3 t1 = normalize(cross(abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), n));
      vec3 t2 = cross(n, t1);
      mvPosition = modelViewMatrix * vec4(aA.xyz + (t1 * position.x + t2 * position.y) * 2.0 * r, 1.0);
    }
    #include <clipping_planes_vertex>
    gl_Position = projectionMatrix * mvPosition;
    float flick = aD.z > 0.0 ? 1.0 - aD.z * (0.5 + 0.5 * sin(uTime * 95.0 + aA.x * 13.0)) : 1.0;
    vColor = aC.rgb * flick * smoothstep(0.12, 0.55, -mvPosition.z);
  }`;
const RING_FRAGMENT = /* glsl */`
  varying vec3 vColor;
  varying vec2 vUv;
  varying vec3 vRing;
  #include <clipping_planes_pars_fragment>
  void main() {
    #include <clipping_planes_fragment>
    float d = length(vUv * 2.0 - 1.0) * 1.35, k = vRing.x, a;
    if (vRing.z > 0.5) { // soft glow disc that cools slowly
      a = max(0.0, 1.0 - d);
      a *= a * exp(-k * 3.0) * (1.0 - k);
    } else {             // thin bright ring with a soft inner wake
      float w = vRing.y;
      a = exp(-pow((d - 1.0) / w, 2.0)) + 0.25 * smoothstep(1.0, 0.0, d) * smoothstep(0.0, 1.0, d);
      a *= (1.0 - k) * (1.0 - k);
    }
    gl_FragColor = vec4(vColor * a, 1.0);
    #include <colorspace_fragment>
  }`;

// Expanding rings and cooling glow discs, oriented to a surface normal or facing the camera.
export function createRingPool(capacity) {
  const {geometry, attrs} = instancedQuads(capacity, [['aA', 4, 1], ['aB', 4, 1], ['aC', 4, 1], ['aD', 4, 1]]);
  for (let i = 0; i < capacity; i++) { attrs.aB.array[i * 4 + 3] = 1e-3; attrs.aA.array[i * 4 + 3] = -1e3; }
  const uniforms = {uTime: f1(0)};
  const material = gpuMaterial(RING_VERTEX, uniforms, RING_FRAGMENT);
  material.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const dirty = dirtyRange([attrs.aA, attrs.aB, attrs.aC, attrs.aD], capacity);
  const p = {x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, life: 0.4, r: 1, g: 1, b: 1, radius: 1, width: 0.08, kind: 0, flicker: 0};
  const A = attrs.aA.array, B = attrs.aB.array, C = attrs.aC.array, D = attrs.aD.array;
  const st = {cursor: 0, emitted: 0, time: 0};
  return {
    mesh, p, capacity, uniforms,
    get emitted() { return st.emitted; },
    emit() {
      const i = st.cursor, o = i * 4;
      st.cursor = (i + 1) % capacity;
      st.emitted++;
      A[o] = p.x; A[o + 1] = p.y; A[o + 2] = p.z; A[o + 3] = st.time;
      B[o] = p.nx; B[o + 1] = p.ny; B[o + 2] = p.nz; B[o + 3] = p.life;
      C[o] = p.r; C[o + 1] = p.g; C[o + 2] = p.b; C[o + 3] = p.radius;
      D[o] = p.width; D[o + 1] = p.kind; D[o + 2] = p.flicker; D[o + 3] = 0;
      dirty.mark(i);
    },
    update(time) { st.time = time; uniforms.uTime.value = time; dirty.flush(); },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}

const MOTE_VERTEX = /* glsl */`
  uniform float uTime, uStrength, uRush, uRelease, uStreamRadius, uOrbitRadius, uSize;
  uniform vec3 uFrom, uTo, uE1, uE2, uColor;
  attribute vec4 aSeed;  // phase, speed, radius jitter, angle
  attribute vec4 aSeed2; // kind (0 stream, 1 orbit), size jitter, orbit axis seeds
  varying vec3 vColor;
  varying vec2 vUv;
  #include <clipping_planes_pars_vertex>
  const float PI = 3.14159265;
  void main() {
    vUv = uv;
    if (uStrength <= 0.0) { vColor = vec3(0.0); gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
    vec3 p;
    float glow;
    vec3 axisLine = uTo - uFrom;
    if (aSeed2.x < 0.5) {
      // Stream: flows from uFrom to uTo, accelerating on arrival, spiralling round the beam.
      float u = fract(aSeed.x + uTime * aSeed.y * (1.0 + 2.0 * exp(-uRush * 6.0)));
      float s = mix(u, u * u, 0.65);
      float ang = aSeed.w + uTime * (3.0 + 2.0 * aSeed.z) + s * 11.0;
      float r = uStreamRadius * (0.35 + aSeed.z) * (0.25 + sin(PI * min(s * 1.15, 1.0)));
      vec3 off = uE1 * cos(ang) + uE2 * sin(ang);
      p = uFrom + axisLine * s + off * r;
      glow = smoothstep(0.0, 0.12, s) * (0.55 + 0.75 * s);
      if (uRelease >= 0.0) p += (off * (1.0 + aSeed.z) + vec3(0.0, 0.3 - uRelease, 0.0)) * uRelease * 2.2;
    } else {
      // Orbit: rings of motes round uTo on random axes; rush in on pickup, scatter on release.
      vec3 ax = normalize(aSeed2.yzw * 2.0 - 1.0 + vec3(0.0, 0.001, 0.0));
      vec3 t1 = normalize(cross(abs(ax.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), ax));
      vec3 t2 = cross(ax, t1);
      float ang = aSeed.w + uTime * aSeed.y * 4.0;
      float r = uOrbitRadius * (1.0 + 0.35 * aSeed.z) * (1.0 + 2.5 * exp(-uRush * 7.0));
      vec3 off = t1 * cos(ang) + t2 * sin(ang);
      p = uTo + off * r;
      glow = 0.7 + 0.3 * sin(uTime * 5.0 + aSeed.x * 20.0);
      if (uRelease >= 0.0) p += off * uRelease * (2.5 + 2.0 * aSeed.z) + vec3(0.0, -2.0 * uRelease * uRelease, 0.0);
    }
    float fade = uRelease >= 0.0 ? max(0.0, 1.0 - uRelease / 0.45) : 1.0;
    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    float size = uSize * (0.6 + 0.8 * aSeed2.y);
    mvPosition.xy += position.xy * size;
    #include <clipping_planes_vertex>
    gl_Position = projectionMatrix * mvPosition;
    float twinkle = 0.75 + 0.25 * sin(uTime * 17.0 + aSeed.x * 40.0);
    vColor = uColor * uStrength * glow * twinkle * fade * smoothstep(0.1, 0.45, -mvPosition.z);
  }`;

// Motes that stream along a line and orbit its end. Driven entirely by uniforms.
export function createMotes(streamCount, orbitCount, opts = {}) {
  const count = streamCount + orbitCount;
  const {geometry, attrs} = instancedQuads(count, [['aSeed', 4, 0], ['aSeed2', 4, 0]]);
  const a = attrs.aSeed.array, b = attrs.aSeed2.array;
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    a[o] = Math.random(); a[o + 1] = 0.55 + Math.random() * 0.6; a[o + 2] = Math.random(); a[o + 3] = Math.random() * Math.PI * 2;
    b[o] = i < streamCount ? 0 : 1; b[o + 1] = Math.random(); b[o + 2] = Math.random(); b[o + 3] = Math.random();
  }
  const uniforms = {
    uTime: f1(0), uStrength: f1(0), uRush: f1(10), uRelease: f1(-1),
    uStreamRadius: f1(opts.streamRadius ?? 0.05), uOrbitRadius: f1(opts.orbitRadius ?? 0.45),
    uSize: f1(opts.size ?? 0.025), uColor: {value: new THREE.Color(opts.color ?? 0xffffff)},
    uFrom: {value: new THREE.Vector3()}, uTo: {value: new THREE.Vector3()},
    uE1: {value: new THREE.Vector3(1, 0, 0)}, uE2: {value: new THREE.Vector3(0, 1, 0)},
  };
  const material = gpuMaterial(MOTE_VERTEX, uniforms);
  if (opts.depthTest === false) material.depthTest = false;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return {mesh, uniforms, count, dispose() { geometry.dispose(); material.dispose(); }};
}

const SHELL_VERTEX = /* glsl */`
  varying vec3 vNormalV;
  varying vec3 vViewV;
  varying vec3 vLocal;
  #include <clipping_planes_pars_vertex>
  void main() {
    vLocal = position;
    vNormalV = normalize(normalMatrix * normal);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vViewV = -mvPosition.xyz;
    #include <clipping_planes_vertex>
    gl_Position = projectionMatrix * mvPosition;
  }`;
const SHELL_FRAGMENT = /* glsl */`
  uniform float uTime, uStrength, uFlash;
  uniform vec3 uColor;
  varying vec3 vNormalV;
  varying vec3 vViewV;
  varying vec3 vLocal;
  #include <clipping_planes_pars_fragment>
  void main() {
    #include <clipping_planes_fragment>
    float facing = abs(dot(normalize(vNormalV), normalize(vViewV)));
    float fres = pow(1.0 - facing, 4.0);
    float bands = 0.5 + 0.5 * sin(vLocal.y * 38.0 - uTime * 7.0 + sin(vLocal.x * 9.0 + uTime * 2.0) * 2.0);
    float sweep = smoothstep(0.96, 1.0, sin(vLocal.y * 4.0 - uTime * 3.5));
    // Mostly a silhouette rim; faces stay clear so the cell itself reads through the field.
    // Additive output is sRGB-encoded, so even small linear values read strongly: keep faces near 0.
    float a = fres * (0.6 + 0.4 * bands) + sweep * 0.5 * fres;
    a = a * uStrength + uFlash * 1.1 * fres;
    gl_FragColor = vec4(uColor * a, 1.0);
    #include <colorspace_fragment>
  }`;

// Pulsing fresnel energy field for a box of the given edge length.
export function createFieldShell(edge, color) {
  const geometry = new RoundedBoxGeometry(edge, edge, edge, 3, edge * 0.18);
  const uniforms = {uTime: f1(0), uStrength: f1(0), uFlash: f1(0), uColor: {value: new THREE.Color(color)}};
  const material = gpuMaterial(SHELL_VERTEX, uniforms, SHELL_FRAGMENT);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return {mesh, uniforms, dispose() { geometry.dispose(); material.dispose(); }};
}
