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

test('a linked portal on C fades the sump pool; unlinked, it stays', () => {
  const { fx } = setup();
  const sump = [];
  for (let i = 18; i < 30; i++) for (let j = 26; j < 38; j++) sump.push(`-50:${i}:${j}`, (i + 0.5) * 0.25, -0.5, (j + 0.5) * 0.25);
  const ev = { kind: 'paint', coat: 'speed', cells: sump, position: [6, -0.5, 8], sourceId: 'sump.C' };
  const open = { blobs: new Float32Array(0), paintEpoch: 1, slots: [null, null] };
  fx.update(open, frame([ev]));
  for (let i = 0; i < 60; i++) fx.update(open, frame());
  const pool = () => fx.stats().coverage(-0.5, 6, 8)[1];
  const full = pool();
  assert.ok(full > 0.5, `pooled (${full})`);
  for (let i = 0; i < 60; i++) fx.update(open, frame());
  assert.equal(pool(), full, 'no portal: nothing drains');
  const linked = { ...open, slots: [{ host: { id: 'C' } }, { host: { id: 'W' } }] };
  for (let i = 0; i < 60; i++) fx.update(linked, frame());
  const after1 = pool();
  assert.ok(after1 < full * 0.5 && after1 > 0.01, `drains slowly (${full} -> ${after1} in 1 s)`);
  const half = { ...open, slots: [{ host: { id: 'C' } }, null] };
  for (let i = 0; i < 60; i++) fx.update(half, frame());
  assert.equal(pool(), after1, 'unlinked: the rest stays');
  for (let i = 0; i < 300; i++) fx.update(linked, frame());
  assert.ok(pool() < 0.05, `gone after a few seconds (${pool()})`);
});

test('separate pours share one sparse draw and skip unchanged texture uploads', () => {
  const { fx } = setup();
  const pool = fx.meshes.pools[0], geo = pool.geometry;
  const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
  pool.material.onBeforeCompile(shader);
  const texture = shader.uniforms.uField.value;
  const before = texture.version;
  const state = { paintEpoch: 1 };
  const event = paint('speed', ['a', -6, 0, -8, 'b', 6, 0, 8]);
  fx.update(state, { dt: .1, events: [event] });
  assert.equal(texture.version, before + 1);
  const quads = geo.drawRange.count / 6;
  assert.ok(quads >= 2 && quads <= 8);
  const pos = geo.attributes.position;
  const centers = [];
  for (let i = 0; i < geo.drawRange.count; i += 6) {
    const first = geo.index.getX(i);
    centers.push([pos.getX(first) + pool.position.x + .5, pos.getZ(first) + pool.position.z + .5]);
  }
  for (const sign of [-1, 1]) {
    assert.ok(centers.some(([x, z]) => Math.abs(x - sign*6) <= .5 && Math.abs(z - sign*8) <= .5));
  }
  fx.update(state, { dt: 0, events: [] });
  assert.equal(texture.version, before + 1);
  fx.update({ paintEpoch: 2 }, frame());
  assert.equal(geo.drawRange.count, 0);
  fx.dispose();
});
