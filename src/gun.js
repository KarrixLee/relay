import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const URL = 'assets/relay/imports/gun.glb';
// In the supplied mesh's modelling coordinates the barrel points along +Z.
// These pins are the centres of the three existing cylindrical hinge fasteners.
const pins = [[-0.145, 0.16, 0], [2.49, -5.43, 0], [-2.595, -5.76, 0]];

// Weld coincident positions for connectivity only. Keep the original normal,
// tangent and UV seams, and distribute complete islands to rigid draw groups.
export function splitClaws(geometry) {
  const p = geometry.attributes.position, index = geometry.index.array;
  const parents = Uint32Array.from({length:p.count}, (_,i) => i);
  function root(i) {
    while (parents[i] !== i) i = parents[i] = parents[parents[i]];
    return i;
  }
  const seams = new Map();
  for (let i = 0; i < p.count; i++) {
    const k = [p.getX(i), p.getY(i), p.getZ(i)].map(x => Math.round(x * 1e4)).join(',');
    if (seams.has(k)) parents[i] = seams.get(k);
    else seams.set(k, i);
  }
  for (let i = 0; i < index.length; i += 3) {
    const r = root(index[i]);
    parents[root(index[i + 1])] = r;
    parents[root(index[i + 2])] = r;
  }
  const islands = new Map(), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const id = root(i);
    if (!islands.has(id)) islands.set(id, new THREE.Box3());
    islands.get(id).expandByPoint(v.fromBufferAttribute(p, i));
  }
  const groups = [[], [], [], []];
  const ids = new Uint8Array(p.count);
  for (const [id, box] of islands) {
    box.getCenter(v);
    // The three linkages start at the hinge plane. The centred aperture,
    // cables, fasteners and barrel sleeve stay on the rigid main body.
    if (box.min.z > -0.4 && Math.hypot(v.x + 0.145, v.y + 2.5) > 2) {
      ids[id] = v.y > -2.5 ? 1 : v.x > 0 ? 2 : 3;
    }
  }
  for (let i = 0; i < index.length; i++) groups[ids[root(index[i])]].push(index[i]);
  return groups;
}

export function rigGun(model) {
  let body, glass;
  model.traverse(o => {
    if (o.isMesh && o.material.name === 'portalgun') body = o;
    if (o.isMesh && o.material.name === 'portalgun_glass') glass = o;
  });
  if (!body || !glass) throw new Error('Missing gun body or glass');
  const original = body.geometry, [fixed, ...arms] = splitClaws(original);
  original.setIndex(fixed);
  const claws = arms.map((indices, i) => {
    const geometry = new THREE.BufferGeometry();
    for (const [key, attribute] of Object.entries(original.attributes)) geometry.setAttribute(key, attribute);
    geometry.setIndex(indices);
    const pin = new THREE.Group();
    pin.name = 'claw.' + i;
    pin.position.fromArray(pins[i]);
    const claw = new THREE.Mesh(geometry, body.material);
    claw.position.copy(pin.position).negate();
    pin.add(claw);
    body.add(pin);
    const axis = new THREE.Vector3(-pin.position.y - 2.5, pin.position.x + 0.145, 0).normalize();
    return {pin, axis};
  });
  // A separate viewmodel has no background to refract. Use tinted additive
  // emission in the original glass instead of a second transmission pass.
  const lens = glass.material;
  lens.transmission = 0;
  lens.color.setHex(0x333a42);
  lens.opacity = 0.52;
  lens.depthWrite = false;
  lens.side = THREE.FrontSide;
  const group = new THREE.Group();
  group.name = 'gun';
  group.rotation.y = Math.PI;
  group.scale.setScalar(1.45);
  group.position.set(0, -0.0175, 0.048);
  group.add(model);
  // Luminous filament inside the supplied transparent chamber. The clear
  // tube stays fixed while the discharge travels along its centre.
  const plasma = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 0.142, 24),
    new THREE.MeshBasicMaterial({color: 0xffffff}),
  );
  plasma.rotation.x = Math.PI / 2;
  group.add(plasma);
  function animate(state, color) {
    const {shroudL, shroudR} = state;
    for (let i = 0; i < 3; i++) {
      const {pin, axis} = claws[i];
      const amount = i === 0 ? (shroudL + shroudR) / 2 : i === 1 ? shroudL : shroudR;
      pin.quaternion.setFromAxisAngle(axis, amount * 0.76);
    }
    lens.emissive.setHex(color);
    lens.emissiveIntensity = 0.18 + state.muzzle * 1.1 + state.dip * 0.42;
    plasma.material.color.setHex(color).multiplyScalar(1.7 + state.muzzle * 4);
    plasma.position.set(0, 0.012, 0.126 - state.core * 0.4);
    plasma.scale.x = plasma.scale.z = 0.88 + 0.09 * Math.sin(state.ringA) + state.muzzle * 0.5;
  }
  return {group, animate};
}

export function loadGun(manager = THREE.DefaultLoadingManager) {
  return new GLTFLoader(manager).loadAsync(URL).then(gltf => rigGun(gltf.scene));
}
