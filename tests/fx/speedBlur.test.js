import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { stepRush, focusOf } from '../../src/fx/speedBlur.js';

const run = (rush, speed, seconds) => { for (let t = 0; t < seconds; t += 1 / 60) rush = stepRush(rush, speed, 1 / 60); return rush; };

test('speed blur: none at a run, in at launch speed within 0.4 s, gone soon after stopping', () => {
  assert.equal(run(0, 5, 1), 0, 'a run is not fast');
  assert.ok(run(0, Math.hypot(8, 11), 0.4) > 0.9, 'thrown off the pad: full');
  assert.equal(run(1, 0, 2.5), 0, 'gone once stopped');
});

test('speed blur focus: where the motion points on screen; centred moving backward', () => {
  const camera = new THREE.PerspectiveCamera(70, 16 / 9);
  camera.updateMatrixWorld();
  assert.deepEqual(focusOf([0, 0, -10], camera).toArray(), [0.5, 0.5], 'straight ahead');
  const up = focusOf([0, 5, -10], camera);
  assert.ok(up.x === 0.5 && up.y > 0.6, 'heading up: above centre (uv y up)');
  assert.deepEqual(focusOf([0, 0, 10], camera).toArray(), [0.5, 0.5], 'backward: centred');
});
