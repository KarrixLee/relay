import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import { rigGun } from '../../src/gun.js';

// Read only the mesh buffers. Node need not decode browser WebP textures.
function loadGeometry() {
  const bytes = readFileSync(new URL('../../game/assets/relay/imports/gun.glb', import.meta.url));
  const end = 20 + bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, end));
  const primitive = json.meshes.flatMap(m => m.primitives)
    .find(p => json.materials[p.material].name === 'portalgun');
  function attribute(i, size) {
    const a = json.accessors[i], view = json.bufferViews[a.bufferView];
    const Type = {5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array}[a.componentType];
    const offset = bytes.byteOffset + end + 8 + (view.byteOffset || 0) + (a.byteOffset || 0);
    return new THREE.BufferAttribute(new Type(bytes.buffer, offset, a.count * size), size);
  }
  return new THREE.BufferGeometry().setIndex(attribute(primitive.indices, 1))
    .setAttribute('position', attribute(primitive.attributes.POSITION, 3));
}

test('supplied gun keeps every face and three rigid claw hinges open away from the barrel', () => {
  const geometry = loadGeometry();
  const model = new THREE.Group();
  const body = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({name:'portalgun'}));
  const glass = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshPhysicalMaterial({name:'portalgun_glass'}));
  model.add(body, glass);
  const count = geometry.index.count;
  const rig = rigGun(model);
  assert.equal(body.children.length, 3);
  let sum = body.geometry.index.count;
  for (const pin of body.children) {
    const claw = pin.children[0];
    sum += claw.geometry.index.count;
    assert.ok(claw.geometry.index.count > 1000);
    assert.equal(claw.geometry.attributes.position, geometry.attributes.position);
    assert.ok(claw.position.clone().add(pin.position).length() < 1e-6);
  }
  assert.equal(sum, count);
  rig.animate({shroudL:0.2, shroudR:0.2, muzzle:1, core:0, dip:0, ringA:0}, 0xffa547);
  for (const pin of body.children) {
    const delta = new THREE.Vector3(0, 0, 1).applyQuaternion(pin.quaternion);
    const outward = pin.position.clone().sub(new THREE.Vector3(-0.145, -2.5, 0));
    assert.ok(delta.dot(outward) > 0.2);
  }
});
