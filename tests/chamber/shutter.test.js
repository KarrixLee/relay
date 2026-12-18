import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { level } from '../../src/level2.js';
import { createShutter } from '../../src/chamber/shutter.js';

test('the shutter covers its host shut and clears it open', () => {
  const scene = new THREE.Scene(), s = createShutter(scene, level, {});
  const host = level.hosts.find((h) => h.id === level.shutter.host);
  const leaves = () => s.root.children.filter((g) => g.name.startsWith('shutter.leaf.'));
  const span = () => { // leaf extent along the host's right axis, relative to its centre
    const b = new THREE.Box3(); for (const g of leaves()) { g.updateMatrixWorld(true); b.expandByObject(g); }
    const r = new THREE.Vector3(...host.right), c = new THREE.Vector3(...host.center);
    return [b.min.clone().sub(c).dot(r), b.max.clone().sub(c).dot(r)].sort((a, b) => a - b);
  };
  s.update({ shutterFraction: 0 });
  const shut = span();
  assert.ok(shut[0] <= -host.width / 2 && shut[1] >= host.width / 2, `shut covers the panel (${shut})`);
  s.update({ shutterFraction: 1 });
  for (const g of leaves()) {
    g.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(g), c = new THREE.Vector3(...host.center), r = new THREE.Vector3(...host.right);
    const lo = b.min.clone().sub(c).dot(r), hi = b.max.clone().sub(c).dot(r);
    assert.ok(Math.min(Math.abs(lo), Math.abs(hi)) >= host.width / 2 - 0.01 || Math.sign(lo) === Math.sign(hi) && Math.min(Math.abs(lo), Math.abs(hi)) >= host.width / 2 - 0.01, `open leaf clear of the panel (${lo.toFixed(2)}..${hi.toFixed(2)})`);
  }
  s.dispose();
});

test('the pad trail in Breach runs straight: every leg along one axis', async () => {
  const { level } = await import('../../src/level2.js');
  for (const { path } of level.shutter.trail)
    for (let i = 1; i < path.length; i++)
      assert.equal(path[i].filter((v, k) => Math.abs(v - path[i - 1][k]) > 1e-9).length, 1, `leg ${i} of ${JSON.stringify(path)}`);
});
