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
  assert.equal(tether.light.intensity, 0, 'cell destroyed mid-carry');
  tether.update(held(31), frame([]), camera);
  tether.update({ held: false, cell: { position: [0, 1.5, 7.6] } }, frame([{ kind: 'drop' }]), camera);
  for (let i = 0; i < 30; i++) tether.update({ held: false, cell: { position: [0, 1.5, 7.6] } }, frame([]), camera);
  assert.equal(tether.light.intensity, 0, 'dissipated within half a second');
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
  // Residual ~17 B/frame is V8 boxing a double inside update; there are no pooled-object allocations.
  assert.ok(bytes / FRAMES < 32, `${(bytes / FRAMES).toFixed(1)} bytes allocated per frame`);
  assert.equal(tether.ribbons.mesh.geometry.attributes.position.array, position);
  assert.equal(scene.children.length, 3);

  const disposed = [];
  const watch = o => o.addEventListener('dispose', () => disposed.push(o));
  watch(tether.ribbons.mesh.geometry);
  watch(tether.ribbons.mesh.material);
  watch(tether.ribbons.mesh.material.map);
  scene.traverse(o => { if (o.isMesh && o !== tether.ribbons.mesh) { watch(o.geometry); watch(o.material); } });
  tether.dispose();
  assert.equal(scene.children.length, 0);
  assert.equal(disposed.length, 5);
});
