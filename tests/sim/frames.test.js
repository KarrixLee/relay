import test from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { level } from '../fixtures/spillway-box.js';
import { hostFrame, mapPose, mapVector } from '../../src/sim/frames.js';

const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
const pose = (position, quaternion = [0, 0, 0, 1]) => ({ position, quaternion });
const wall = pose([0, 0, 0]);
const side = hostFrame({ center: [5, 2, 0], right: [0, 0, -1], up: Y, normal: X });
const floor = hostFrame(level.hosts.find(h => h.id === 'C'));
const ceiling = hostFrame({ center: [0, 9, 0], right: X, up: Z, normal: [0, -1, 0] });

function near(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((x, i) => assert.ok(Math.abs(x - expected[i]) < 1e-10,
    `[${actual}] differs from [${expected}] at ${i}`));
}

test('host axes are world-space columns and returned poses are independent', () => {
  for (const host of level.hosts) {
    const frame = hostFrame(host);
    assert.notEqual(frame.position, host.center);
    near(frame.position, host.center);
    const q = new Quaternion().fromArray(frame.quaternion);
    const axes = [host.right, host.up, host.normal];
    [X, Y, Z].forEach((axis, i) => near(new Vector3(...axis).applyQuaternion(q).toArray(), axes[i]));
  }
});

test('wall to side fixture rotates without normalizing velocity or mirroring the camera', () => {
  const result = mapPose(wall, side, pose([0.2, 0.1, -0.3]));
  near(result.position, [5.3, 2.1, 0.2]);
  const velocity = mapVector(wall, side, [1, 2, -6]);
  near(velocity, [6, 2, 1]);
  near([Math.hypot(...velocity)], [Math.sqrt(41)]);
  const facing = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...result.quaternion));
  near(facing.toArray(), X);
});

test('floor to wall and ceiling redirect momentum', () => {
  const v = mapVector(floor, wall, [2, -8, -3]);
  near(v, [-2, 3, 8]);
  near([Math.hypot(...v)], [Math.sqrt(77)]);
  near(mapVector(floor, ceiling, [0, -8, 0]), [0, -8, 0]);
  near(mapVector(ceiling, wall, [0, 8, 0]), [0, 0, 8]);
  near(mapVector(side, floor, [0, 0, 0]), [0, 0, 0]);
});

test('all mappings preserve determinant, pose, and speed on round trip', () => {
  const frames = [wall, side, floor, ceiling, ...level.hosts.map(hostFrame)];
  const initial = pose([-0.5, 1.1, 7], [0.5, -0.5, 0.5, 0.5]);
  const original = structuredClone(initial);
  for (const a of frames) for (const b of frames) {
    const [x, y, z] = [X, Y, Z].map(v => new Vector3(...mapVector(a, b, v)));
    near([x.cross(y).dot(z)], [1]);
    const v = [2, -4, 12];
    near(mapVector(b, a, mapVector(a, b, v)), v);
    const mapped = mapPose(a, b, initial);
    const back = mapPose(b, a, mapped);
    near(back.position, initial.position);
    const alignment = new Quaternion(...back.quaternion).dot(new Quaternion(...initial.quaternion));
    near([Math.abs(alignment)], [1]);
    const front = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...initial.quaternion));
    near(new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...mapped.quaternion)).toArray(),
      mapVector(a, b, front.toArray()));
  }
  assert.deepEqual(initial, original);
});

test('submillimeter offsets retain sign across the seam with zero added bias', () => {
  for (const dz of [-1e-7, 0, 1e-7]) {
    near(mapPose(wall, side, pose([0.1, 0.3, dz])).position, [5 - dz, 2.3, 0.1]);
  }
});
