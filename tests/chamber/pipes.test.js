import test from 'node:test';
import assert from 'node:assert/strict';
import { Euler, Vector3 } from 'three';
import { level } from '../../src/level.js';
import { dressingPlacements } from '../../src/chamber/dressing.js';

const items = dressingPlacements(level);
const world = (item, ...xyz) => new Vector3(...xyz).applyEuler(new Euler(...item.rotation)).add(new Vector3(...item.position));
const close = (a, b) => assert.ok(a.distanceTo(b) < 1e-6, `${a.toArray()} != ${b.toArray()}`);

test('each two-metre span passes through a wall-mounted clamp from side to side', () => {
  const pipes = items.filter(p => p.node === 'pipe_200cm_metal');
  const mounts = items.filter(p => p.node === 'pipe_support_metal');
  assert.equal(pipes.length, 32);
  assert.equal(mounts.length, 32);
  for (const [wall, z] of [[-4, -3.9], [2, 1.9]]) {
    for (const y of [-0.55, -0.95]) {
      for (let x = -8; x < 8; x += 2) {
        const pipe = pipes.find(p => p.position[0] === x && p.position[1] === y && p.position[2] === z);
        const mount = mounts.find(p => p.position[0] === x + 1 && p.position[1] === y && p.position[2] === wall);
        assert.ok(pipe && mount, `missing pair at ${x}, ${y}, ${wall}`);
        close(world(pipe, 0, 2, 0), new Vector3(x + 2, y, z));
        close(world(mount, 0, 0, 0.1), world(pipe, 0, 1, 0));
        close(world(mount, 0, 1, 0.1), world(pipe, 0, 2, 0));
      }
    }
  }
});

test('trench battens retain their original offsets and orientation on both walls', () => {
  const lights = items.filter(p => p.node === 'mounted_fluorescent_lights_a');
  assert.equal(lights.length, 6);
  for (const [z, angle] of [[-3.98, -Math.PI / 2], [1.98, Math.PI / 2]]) {
    for (const x of [-5, 0, 5]) {
      const light = lights.find(p => p.position[0] === x && Math.abs(p.position[2] - z) < 1e-6);
      assert.ok(light);
      assert.equal(light.position[1], -0.25);
      assert.deepEqual(light.rotation, [angle, 0, 0]);
    }
  }
});
