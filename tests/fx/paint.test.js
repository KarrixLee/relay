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
  assert.equal(fx.stats().cells, 0);
});

test('painted cells grow into a pool on their floor height; a new epoch clears it', () => {
  const { scene, fx } = setup();
  const state = { blobs: new Float32Array(0), paintEpoch: 1 };
  assert.equal(fx.stats().layers, 1, 'deck layer exists up front');
  fx.update(state, frame([paint('bounce', cells(0, 10))]));
  assert.equal(fx.stats().cells, 10);
  const mid = fx.stats().coverage(0, 1.25, 0.125)[0];
  for (let i = 0; i < 60; i++) fx.update(state, frame());
  const full = fx.stats().coverage(0, 1.25, 0.125)[0];
  assert.ok(mid < full, `spreads over time (${mid} -> ${full})`);
  assert.ok(full > 0.5, 'centre is well inside the pool');
  assert.equal(fx.stats().drops, 0, 'grown drops leave the list');
  // neighbours melt together: the gap between two cell centres is covered too
  assert.ok(fx.stats().coverage(0, 1.375, 0.125)[0] > 0.5);
  // the other coat takes over a repainted cell
  fx.update(state, frame([paint('speed', cells(4, 2))]));
  for (let i = 0; i < 60; i++) fx.update(state, frame());
  const [b, s] = fx.stats().coverage(0, 1.25, 0.125);
  assert.ok(s > b, `speed over bounce (${s} vs ${b})`);
  // a new floor height gets its own pool
  fx.update(state, frame([paint('bounce', ['220:0:0', 0.125, 2.2, -15])]));
  assert.equal(fx.stats().layers, 2);
  fx.update({ ...state, paintEpoch: 2 }, frame());
  assert.deepEqual(fx.stats().coverage(0, 1.25, 0.125), [0, 0]);
  assert.equal(fx.stats().cells, 0);
  fx.dispose();
  assert.equal(scene.children.length, 0);
});

test('a pool never spills past the floor it landed on', () => {
  const { fx } = setup();
  const state = { blobs: new Float32Array(0), paintEpoch: 1 };
  // deck.start ends at z -4 (the pit edge): a cell at its edge must not paint over the pit
  fx.update(state, frame([{ kind: 'paint', coat: 'speed', sourceId: 'deck.start', position: [0, 0, -3.9], cells: ['0:0:-16', 0.125, 0, -3.875] }]));
  for (let i = 0; i < 60; i++) fx.update(state, frame());
  assert.ok(fx.stats().coverage(0, 0.125, -3.9)[1] > 0.3);
  assert.equal(fx.stats().coverage(0, 0.125, -4.1)[1], 0);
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
