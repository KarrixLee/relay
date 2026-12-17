import * as THREE from 'three';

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
