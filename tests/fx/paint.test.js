import test from 'node:test';
import assert from 'node:assert/strict';
import inspector from 'node:inspector/promises';
import { Scene } from 'three';
import { createPaintEffects } from '../../src/fx/paint.js';
import { level as breach } from '../../src/level2.js';
import { level as spillway } from '../../src/level.js';

const frame = (events = []) => ({ events, dt: 1 / 60, time: 0 });
// Flat stride-4 cell list like the sim's paint event: key, x, y, z.
function cells(from, count) {
  const out = [];
  for (let i = from; i < from + count; i++) out.push(`0:${i}:0`, (i + 0.5) * 0.25, 0, 0.125);
  return out;
}
const paint = (coat, list) => ({ kind: 'paint', coat, cells: list, position: [0, 0, 0] });
const setup = (opts = {}) => {
  const scene = new Scene();
  return { scene, fx: createPaintEffects(scene, { level: breach, ...opts }) };
};

test('Spillway has no pourers: nothing is added', () => {
  const scene = new Scene(), fx = createPaintEffects(scene, { level: spillway });
  fx.update({ blobs: new Float32Array(0), paintEpoch: 1 }, frame([paint('bounce', cells(0, 3))]));
  assert.equal(scene.children.length, 0);
  assert.equal(fx.stats().total, 0);
});

test('one splat per unique cell; overwrite moves a cell between coats without growing', () => {
  const { fx } = setup();
  const state = { blobs: new Float32Array(0), paintEpoch: 1 };
  fx.update(state, frame([paint('bounce', cells(0, 10))]));
  assert.deepEqual(fx.stats().splats, { bounce: 10, speed: 0 });
  fx.update(state, frame([paint('bounce', cells(5, 10))])); // 5 repeats must not stack
  assert.deepEqual(fx.stats().splats, { bounce: 15, speed: 0 });
  fx.update(state, frame([paint('speed', cells(0, 4))]));
  assert.deepEqual(fx.stats().splats, { bounce: 11, speed: 4 });
  assert.equal(fx.stats().total, 15);
  assert.equal(fx.stats().cells, 15);
  fx.update(state, frame([paint('bounce', cells(0, 2))]));
  assert.deepEqual(fx.stats().splats, { bounce: 13, speed: 2 });
  // Every surviving splat still sits at its own cell after the swap-removes.
  const mesh = fx.meshes.splats[0], xs = new Set();
  for (let i = 0; i < mesh.count; i++) xs.add(Math.floor(mesh.instanceMatrix.array[i * 16 + 12] / 0.25));
  assert.deepEqual([...xs].sort((a, b) => a - b), [0, 1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
});

test('a full coat recycles its oldest splats; a new epoch clears everything', () => {
  const { fx } = setup();
  const state = { blobs: new Float32Array(0), paintEpoch: 1 };
  fx.update(state, frame([paint('speed', cells(0, 1000)), paint('speed', cells(1000, 100))]));
  assert.equal(fx.stats().splats.speed, fx.stats().cap);
  assert.equal(fx.stats().cells, fx.stats().cap);
  // Cell 0 was the oldest: repainting it is new again, the cap still holds.
  fx.update(state, frame([paint('speed', cells(0, 1))]));
  assert.equal(fx.stats().splats.speed, fx.stats().cap);
  fx.update({ ...state, paintEpoch: 2 }, frame());
  assert.deepEqual(fx.stats().splats, { bounce: 0, speed: 0 });
  assert.equal(fx.stats().cells, 0);
});

test('blobs split by coat and splash on paint and coat jumps; low drops splashes', () => {
  const { fx } = setup();
  const blobs = new Float32Array(10 * 7);
  for (let i = 0; i < 10; i++) blobs.set([i, 3, 8, 0, -4, 0, i < 7 ? 1 : 0], i * 7);
  fx.update({ blobs, paintEpoch: 1 }, frame([paint('bounce', cells(0, 2)), { kind: 'coatJump', coat: 'speed', position: [0, 0, 0] }]));
  assert.deepEqual(fx.stats().blobs, { bounce: 3, speed: 7 });
  assert.ok(fx.stats().splashes > 10);
  const low = setup({ low: true });
  low.fx.update({ blobs, paintEpoch: 1 }, frame([paint('bounce', cells(0, 2))]));
  assert.equal(low.fx.stats().blobs.speed + low.fx.stats().blobs.bounce, 5, 'low draws every second blob');
  assert.equal(low.fx.stats().splashes, 0);
});

test('paint allocates nothing per frame while blobs stream', async () => {
  const { scene, fx } = setup();
  const blobs = new Float32Array(128 * 7).map((_, i) => (i % 7 === 6 ? (i / 7 | 0) % 2 : Math.sin(i)));
  const state = { blobs, paintEpoch: 1 }, f = frame();
  for (let i = 0; i < 20000; i++) fx.update(state, f);
  const session = new inspector.Session();
  session.connect();
  await session.post('HeapProfiler.startSampling', {
    samplingInterval: 32, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  const FRAMES = 5000;
  for (let i = 0; i < FRAMES; i++) fx.update(state, f);
  const { profile } = await session.post('HeapProfiler.stopSampling');
  session.disconnect();
  let bytes = 0;
  (function walk(node, inside) {
    const here = inside || (node.callFrame.functionName === 'update' && node.callFrame.url.endsWith('/fx/paint.js'));
    if (here) bytes += node.selfSize;
    for (const child of node.children) walk(child, here);
  })(profile.head, false);
  assert.ok(bytes / FRAMES < 48, `${(bytes / FRAMES).toFixed(1)} bytes allocated per frame`);
  fx.dispose();
  assert.equal(scene.children.length, 0);
});
