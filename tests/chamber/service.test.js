import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createService } from '../../src/chamber/service.js';
import { level } from '../../src/level.js';

function build() {
  const material = new THREE.MeshBasicMaterial();
  const root = new THREE.Group();
  const service = createService({root, materials: {machine: material, coated: material, seam: material, trim: material}}, level);
  const get = key => root.getObjectByName('service.' + key);
  return { service, root, get, material };
}

test('service linkage stays connected through repeated failed closures, above the trench', () => {
  const { service, root, get } = build();
  const limits = new THREE.Box3(new THREE.Vector3(-8.001, 4.4, -4), new THREE.Vector3(-6, 6.6, 2));
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < 900; i++) {
    service.update({}, 1 / 60);
    root.updateMatrixWorld(true);
    assert.ok(limits.containsBox(new THREE.Box3().setFromObject(root, true)));
    for (const [link, a, b] of [['upper','shoulder','elbow'], ['lower','elbow','wrist']]) {
      for (const [y, key] of [[0,a],[0.69,b]]) {
        const actual = get(link).localToWorld(new THREE.Vector3(0, y, 0));
        assert.ok(actual.distanceTo(get(key).getWorldPosition(new THREE.Vector3())) < 1e-6);
      }
    }
    min = Math.min(min, get('hinge').rotation.y);
    max = Math.max(max, get('hinge').rotation.y);
  }
  assert.ok(max - min > 0.5);
  service.dispose();
});

test('service pauses, remains framed from the south deck and releases only its geometry', () => {
  const { service, root, get, material } = build();
  service.update({}, 0.8);
  const angle = get('hinge').rotation.y;
  service.update({}, 0);
  assert.equal(get('hinge').rotation.y, angle);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.025, 100);
  camera.position.set(0, 1.62, 9);
  camera.updateMatrixWorld();
  const p = get('elbow').getWorldPosition(new THREE.Vector3()).project(camera);
  assert.ok(p.x > -1 && p.x < -0.4 && p.y > 0.3 && p.y < 1);
  let disposed = 0;
  material.addEventListener('dispose', () => assert.fail('shared material disposed'));
  get('wrist').geometry.addEventListener('dispose', () => disposed++);
  service.dispose();
  assert.equal(disposed, 1);
  assert.equal(root.children.length, 0);
});
