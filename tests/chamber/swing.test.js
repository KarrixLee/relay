import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { level } from '../../src/level2.js';
import { createSwing } from '../../src/chamber/swing.js';

// The drawn slab's white faces sit on the sim's hosts: Bn at rest, B swung.
test('the swing slab lies on Bn at rest and on B swung', () => {
  const scene = new THREE.Scene(), s = createSwing(scene, level, {});
  const faces = () => { const m = s.root.getObjectByName('swing.faces'); s.root.updateMatrixWorld(true); return new THREE.Box3().setFromObject(m); };
  for (const [f, id] of [[0, 'Bn'], [1, 'B']]) {
    s.update({ swingFraction: f });
    const b = faces(), h = level.hosts.find((x) => x.id === id), solid = level.solids.find((x) => x.id === level.swing.solids[f]);
    const across = h.normal.findIndex((x) => x !== 0); // the solid runs deep along its normal: compare the rest
    for (let k = 0; k < 3; k++) if (k !== across) assert.ok(Math.abs(b.min.getComponent(k) - solid.min[k]) < 0.02 && Math.abs(b.max.getComponent(k) - solid.max[k]) < 0.02,
      `${id}: faces ${b.min.toArray().map((x) => x.toFixed(2))}..${b.max.toArray().map((x) => x.toFixed(2))} vs solid ${solid.min}..${solid.max}`);
    const c = new THREE.Vector3(...h.center), n = new THREE.Vector3(...h.normal);
    assert.ok(Math.abs(c.dot(n) - (n.dot(new THREE.Vector3(1, 1, 1)) > 0 ? b.max : b.min).dot(n)) < 0.01, `${id}: host plane on the face`);
  }
  s.dispose();
});

test('the pad trail in Breach runs straight: every leg along one axis', () => {
  for (const { path } of level.swing.trail)
    for (let i = 1; i < path.length; i++)
      assert.equal(path[i].filter((v, k) => Math.abs(v - path[i - 1][k]) > 1e-9).length, 1, `leg ${i} of ${JSON.stringify(path)}`);
});
