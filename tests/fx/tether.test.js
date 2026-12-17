import test from 'node:test';
import assert from 'node:assert/strict';
import inspector from 'node:inspector/promises';
import { PerspectiveCamera, Scene } from 'three';
import { createTether } from '../../src/fx/tether.js';


function setup(opts) {
  const scene = new Scene(), camera = new PerspectiveCamera(70, 16 / 9, 0.025, 100);
  camera.position.set(0, 1.62, 9);
  camera.updateMatrixWorld();
  return { scene, camera, tether: createTether(scene, opts) };
}

test('tether fades in while held, handles a null cell and fades out on drop', () => {
  const { tether, camera } = setup();
  const frame = events => ({ events, dt: 1 / 60, time: 0 });
  const held = i => ({ held: true, cell: { position: [0.1 * Math.sin(i), 1.5, 7.6] } });
  tether.update({ held: false, cell: { position: [0, 0.3, 7] } }, frame([]), camera);
  assert.equal(tether.light.intensity, 0);
  assert.equal(tether.ribbons.count, 0);
  tether.update(held(0), frame([{ kind: 'pickup' }]), camera);
  for (let i = 1; i < 30; i++) tether.update(held(i), frame([]), camera);
  assert.ok(tether.light.intensity > 0.5);
  assert.ok(tether.ribbons.count > 20);
  tether.update({ held: true, cell: null }, frame([]), camera);
  for (let i = 0; i < 15; i++) tether.update({ held: true, cell: null }, frame([]), camera);
  assert.equal(tether.light.intensity, 0, 'cell destroyed mid-carry: only a brief pop');
  assert.equal(tether.ribbons.count, 0);
  tether.update(held(31), frame([{ kind: 'pickup' }]), camera);
  tether.update({ held: false, cell: { position: [0, 1.5, 7.6] } }, frame([{ kind: 'drop' }]), camera);
  for (let i = 0; i < 40; i++) tether.update({ held: false, cell: { position: [0, 1.5, 7.6] } }, frame([]), camera);
  assert.equal(tether.light.intensity, 0, 'dissipated within half a second');
  assert.equal(tether.motes.uniforms.uStrength.value, 0, 'motes gone after the release burst');
});

test('pickup and drop fire their bursts once; pools stay fixed; dt 0 freezes everything', () => {
  const { tether, camera, scene } = setup();
  const children = scene.children.length;
  const frame = (events, dt = 1 / 60) => ({ events, dt, time: 0 });
  const held = { held: true, cell: { position: [0, 1.5, 7.6] } };
  const free = { held: false, cell: { position: [0, 1.5, 7.6] } };
  tether.update(free, frame([]), camera);
  assert.equal(tether.rings.emitted, 0);
  tether.update(held, frame([{ kind: 'pickup' }]), camera);
  assert.equal(tether.rings.emitted, 1, 'pickup ring');
  const pickupSparks = tether.sparks.emitted;
  assert.ok(pickupSparks >= 30, 'pickup sparks rush in');
  for (let i = 0; i < 600; i++) tether.update(held, frame([]), camera);
  assert.equal(tether.rings.emitted, 1);
  assert.ok(tether.sparks.alive() <= tether.sparks.capacity);
  tether.update(free, frame([{ kind: 'drop' }]), camera);
  assert.equal(tether.rings.emitted, 2, 'drop pop');
  // Paused: dt 0 leaves every clock and buffer where it was.
  const time = tether.motes.uniforms.uTime.value, emitted = tether.sparks.emitted, alive = tether.sparks.alive();
  for (let i = 0; i < 20; i++) tether.update(free, frame([], 0), camera);
  assert.equal(tether.motes.uniforms.uTime.value, time);
  assert.equal(tether.sparks.uniforms.uTime.value, time);
  assert.equal(tether.sparks.emitted, emitted);
  assert.equal(tether.sparks.alive(), alive);
  assert.equal(scene.children.length, children);
  assert.equal(scene.children.filter(o => o.isLight).length, 1, 'one permanent light');
});

test('tether allocates nothing per frame and releases everything on dispose', async () => {
  const { tether, camera, scene } = setup();
  const snapshot = { held: true, cell: { position: [0, 1.5, 7.6] } };
  const frame = { events: [], dt: 1 / 60, time: 0 };
  const position = tether.ribbons.mesh.geometry.attributes.position.array;
  for (let i = 0; i < 20000; i++) tether.update(snapshot, frame, camera); // warm up the JIT
  // V8's sampling heap profiler with a 32-byte interval, counting only allocations made under
  // tether.update (collected garbage included). One Vector3 per frame costs more than 40 bytes.
  const session = new inspector.Session();
  session.connect();
  await session.post('HeapProfiler.startSampling', {
    samplingInterval: 32, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  const FRAMES = 5000;
  for (let i = 0; i < FRAMES; i++) {
    snapshot.cell.position[0] = Math.sin(i * 0.01);
    tether.update(snapshot, frame, camera);
  }
  const { profile } = await session.post('HeapProfiler.stopSampling');
  session.disconnect();
  let bytes = 0;
  (function walk(node, inside) {
    const here = inside || (node.callFrame.functionName === 'update' && node.callFrame.url.endsWith('/fx/tether.js'));
    if (here) bytes += node.selfSize;
    for (const child of node.children) walk(child, here);
  })(profile.head, false);
  // Residual ~17-33 B/frame is V8 boxing a double or two inside update; no objects are allocated.
  assert.ok(bytes / FRAMES < 48, `${(bytes / FRAMES).toFixed(1)} bytes allocated per frame`);
  assert.equal(tether.ribbons.mesh.geometry.attributes.position.array, position);
  assert.equal(scene.children.filter(o => o.isLight).length, 1);

  const owned = new Set();
  scene.traverse(o => {
    if (o.geometry) owned.add(o.geometry);
    if (o.material) { owned.add(o.material); if (o.material.map) owned.add(o.material.map); }
  });
  const disposed = new Set();
  for (const r of owned) r.addEventListener('dispose', () => disposed.add(r));
  tether.dispose();
  assert.equal(scene.children.length, 0);
  assert.equal(disposed.size, owned.size, `${disposed.size} of ${owned.size} resources disposed`);
});
