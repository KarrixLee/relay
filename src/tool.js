import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Independent viewmodel pass. The simulation owns the firing ray and all hit tests.
export function createTool(renderer, opts = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, 1, 0.025, 3);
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
  // Bake fixed pieces into four draws. Local -Z points down the instrument.
  const parts = new Map();
  function add(material, geometry, x, y, z, rx = 0, ry = 0, rz = 0) {
    geometry.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
    if (!parts.has(material)) parts.set(material, []);
    parts.get(material).push(geometry.index ? geometry.toNonIndexed() : geometry);
    if (geometry.index) geometry.dispose();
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
  for (const [z, radius, length, material] of [
    [-0.257, 0.079, 0.205, rubber], [-0.19, 0.103, 0.047, metal],
    [-0.337, 0.088, 0.026, rail], [-0.359, 0.073, 0.024, body],
  ]) add(material, new THREE.CylinderGeometry(radius, radius, length, 8), 0, 0, z, Math.PI / 2, 0, Math.PI / 8);
  for (let i = 0; i < 6; i++) {
    add(body, new THREE.CylinderGeometry(0.092, 0.092, 0.012, 8), 0, 0, -0.225 - i * 0.018, Math.PI / 2, 0, Math.PI / 8);
  }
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
  const lenses = [0x22ffe1, 0xff942b].map((color, i) => {
    const material = finish(color, 0.18, 0.2);
    material.emissive.setHex(color);
    const lens = new THREE.Mesh(new RoundedBoxGeometry(0.039, 0.019, 0.144, 2, 0.009), material);
    lens.position.set((i ? 1 : -1) * 0.034, 0.1, 0);
    tool.add(lens);
    return lens;
  });
  for (const [material, pieces] of parts) {
    tool.add(new THREE.Mesh(mergeGeometries(pieces), material));
    pieces.forEach(piece => piece.dispose());
  }
  parts.clear();

  const size = new THREE.Vector2();
  const previous = [0, 0], pulse = [0, 0];
  let dip = 0, kick = 0, speed = 0;
  function render(snapshot, frame, active) {
    const delta = active ? THREE.MathUtils.clamp(frame.dt, 0, 0.08) : 0;
    for (let i = 0; i < 2; i++) {
      const revision = snapshot.slots[i]?.revision ?? 0;
      if (revision && revision !== previous[i]) {
        speed = 72;
        pulse[i] = 1;
      }
      previous[i] = revision;
      const lens = lenses[i];
      lens.position.z = THREE.MathUtils.damp(lens.position.z, revision ? -0.045 : 0.032, 21, delta);
      pulse[i] *= Math.exp(-14 * delta);
      lens.material.emissiveIntensity = (revision ? 1.35 : 0.055) + 2 * pulse[i];
      lens.material.color.copy(lens.material.emissive).multiplyScalar(revision ? 0.5 : 0.13);
    }
    // Closed-form critically damped spring keeps the recoil stable at low frame rates.
    const k = 28, t = (speed + k * kick) * delta, decay = Math.exp(-k * delta);
    kick = (kick + t) * decay;
    speed = (speed - k * t) * decay;
    dip = THREE.MathUtils.damp(dip, snapshot.held || snapshot.won ? 1 : 0, 15, delta);
    renderer.getDrawingBufferSize(size);
    if (!size.y || !size.x) return;
    const aspect = size.x / size.y;
    if (aspect !== camera.aspect) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    }
    const scale = Math.min(1, aspect / 1.45);
    tool.scale.setScalar(scale);
    tool.position.set(0.236 * aspect, -0.285 - 0.128 * dip, -0.8 + kick * 0.042);
    tool.rotation.set(0.165 + kick * 0.067 - dip * 0.18, 0.415, -0.12);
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
    for (const mesh of tool.children) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    scene.clear();
  }
  return {render, dispose};
}
