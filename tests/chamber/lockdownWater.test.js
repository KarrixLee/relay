import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLockdownWater } from '../../src/chamber/lockdownWater.js';
import { level } from '../../src/level3.js';
import { controls } from '../sim/rig.js';

test('atrium water and impact decals share the hazard plane at both settings', () => {
  const hazard = level.triggers.find(t => t.kind === 'hazard');
  const root = new THREE.Group();
  const normalMap = new THREE.Texture();
  for (const low of [true, false]) {
    const pool = createLockdownWater(root, level, { trench: { normalMap } }, low);
    pool.update(0.2);
    const water = root.getObjectByName('trench.water');
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(water);
    assert.deepEqual(box.min.toArray(), [hazard.min[0], hazard.max[1], hazard.min[2]]);
    assert.deepEqual(box.max.toArray(), hazard.max);
    assert.equal(normalMap.offset.x, 0);
    pool.dispose();
    assert.equal(root.children.length, 0);
  }
  normalMap.dispose();
});

test('falling into the atrium trench returns the player and dissolves a free cell', () => {
  const c = controls({ ...level, robots: [], spawn: { ...level.spawn, position: [-24, -2, -14] },
    cell: { ...level.cell, position: [-27, -1, -16], stocked: false } });
  c.tick({ moveZ: 1 }, 52);
  const s = c.tick({}, 70);
  assert.ok(c.events.some(e => e.kind === 'dissolve' && e.reason === 'water'));
  assert.ok(c.events.some(e => e.kind === 'fall' && e.cause === 'water'));
  assert.ok(s.player.position[1] > -2 && s.player.position[2] > -15);
});
