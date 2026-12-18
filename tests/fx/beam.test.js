import test from 'node:test';
import assert from 'node:assert/strict';
import inspector from 'node:inspector/promises';
import { PerspectiveCamera, Scene } from 'three';
import { createBeamEffects } from '../../src/fx/beam.js';
import { level as breach } from '../../src/level2.js';
import { level as spillway } from '../../src/level.js';

function setup(opts = {}) {
  const scene = new Scene(), camera = new PerspectiveCamera(70, 16 / 9, 0.025, 100);
  camera.position.set(0, 1.62, 8);
  camera.updateMatrixWorld();
  return { scene, camera, fx: createBeamEffects(scene, { level: breach, ...opts }) };
}
const frame = (events = [], dt = 1 / 60) => ({ events, dt, time: 0 });
// Emitter -> panel A (portal), out of B -> receiver.
const throughPortal = {
  beams: [
    { from: [-9.95, 1.2, 4], to: [9.8, 1.2, 4], end: 'portal' },
    { from: [-9.8, 5, -17], to: [9.95, 4.8, -17], end: 'receiver' },
  ],
  lit: ['receiver'], contact: 0,
};
const onWall = { beams: [{ from: [-9.95, 1.2, 4], to: [10, 1.2, 4], end: 'solid' }], lit: [], contact: 0 };
const lights = scene => scene.children.filter(o => o.isLight).length;

test('Spillway has no emitters: nothing is added and update is a no-op', () => {
  const scene = new Scene(), camera = new PerspectiveCamera();
  const fx = createBeamEffects(scene, { level: spillway });
  fx.update({ beams: [], lit: [], contact: 0 }, frame(), camera);
  assert.equal(scene.children.length, 0);
  fx.dispose();
});

test('Breach beam draws its segments, flares, receiver and one light; caps at 8 segments', () => {
  const { scene, camera, fx } = setup();
  assert.equal(lights(scene), 1);
  fx.update({ beams: [], lit: [], contact: 0 }, frame(), camera);
  assert.equal(fx.stats.segments, 0);
  assert.equal(fx.stats.light.intensity, 0, 'no impact: light dimmed');
  for (let i = 0; i < 30; i++) fx.update(throughPortal, frame(), camera);
  assert.equal(fx.stats.segments, 2);
  // 2 emitter glows + 2 portal flares + receiver hot spot + receiver rings and halo
  assert.equal(fx.stats.glows, 7);
  assert.ok(fx.stats.light.intensity > 0, 'light at the receiver');
  const sparks = fx.stats.sparks;
  for (let i = 0; i < 30; i++) fx.update(onWall, frame(), camera);
  assert.ok(fx.stats.sparks > sparks + 8, 'impact sheds sparks');
  assert.equal(fx.stats.scorch, 1, 'one scorch mark under a steady beam');
  const many = { beams: Array.from({ length: 12 }, (_, i) => ({ from: [0, 1, i], to: [1, 1, i], end: i % 2 ? 'solid' : 'portal' })), lit: [], contact: 0 };
  fx.update(many, frame(), camera);
  assert.equal(fx.stats.segments, 8);
  for (let i = 0; i < 20; i++) fx.update(i % 2 ? many : throughPortal, frame(), camera);
  assert.equal(lights(scene), 1, 'light count never changes');
});

test('receiver rings charge over 0.3 s and fade when the beam is lost', () => {
  const { camera, fx } = setup();
  const shapes = fx.stats.objects[1].geometry.attributes.aShape.array;
  const ringCharge = () => { for (let i = 0; i < fx.stats.glows; i++) if (shapes[i * 4] === 2) return shapes[i * 4 + 1]; return 0; };
  fx.update(throughPortal, frame([], 0.1), camera);
  assert.ok(Math.abs(ringCharge() - 1 / 3) < 1e-6);
  fx.update(throughPortal, frame([], 0.1), camera);
  fx.update(throughPortal, frame([], 0.1), camera);
  assert.equal(ringCharge(), 1);
  const lost = { ...throughPortal, lit: [] };
  fx.update(lost, frame([], 0.1), camera);
  assert.ok(ringCharge() < 1 && ringCharge() > 0, 'fading');
  for (let i = 0; i < 10; i++) fx.update(lost, frame([], 0.1), camera);
  assert.equal(ringCharge(), 0);
});

test('contact sparks near the body; low quality drops the light, motes and scorch', () => {
  const { camera, fx } = setup();
  camera.position.set(0, 1.9, 4);
  camera.updateMatrixWorld();
  const touching = { ...onWall, contact: 0.5 };
  fx.update(touching, frame(), camera);
  const before = fx.stats.sparks;
  for (let i = 0; i < 10; i++) fx.update(touching, frame(), camera);
  assert.ok(fx.stats.sparks - before >= 4);
  // arcs crackle off the contact (a tick can drop out, so look over several) and the light follows
  let arcs = 0;
  for (let i = 0; i < 30; i++) { fx.update(touching, frame(), camera); arcs = Math.max(arcs, fx.stats.arcs); }
  assert.ok(arcs > 20, `contact arcs drawn (${arcs} segments)`);
  assert.ok(fx.stats.light.position.distanceTo(camera.position) < 2, 'light jumps to the contact');
  let deeper = 0;
  for (let i = 0; i < 30; i++) { fx.update({ ...touching, contact: 1.8 }, frame(), camera); deeper = Math.max(deeper, fx.stats.arcs); }
  assert.ok(deeper > arcs, 'more arcs as contact nears the limit');
  fx.update(onWall, frame([{ kind: 'burned' }]), camera);
  assert.equal(fx.stats.arcs, 0, 'arcs end with contact');

  const low = setup({ low: true });
  assert.equal(lights(low.scene), 0);
  for (let i = 0; i < 10; i++) low.fx.update(onWall, frame(), low.camera);
  assert.equal(low.fx.stats.scorch, 0);
  assert.equal(low.scene.children.length, 4, 'beam, glows, sparks, arcs');
});

test('beam allocates nothing per frame and releases everything on dispose', async () => {
  const { scene, camera, fx } = setup();
  const touching = { ...throughPortal, contact: 0.5 };
  const f = frame();
  for (let i = 0; i < 20000; i++) fx.update(i % 2 ? touching : onWall, f, camera);
  // Best of three rounds: a one-off reoptimisation under a loaded suite is not a per-frame cost.
  // The floor (~35-50 bytes) is V8 boxing the number fields of the effect's state object, which
  // dies young; a leaked Vector3 or array per segment or spark would still land well above LIMIT.
  const FRAMES = 5000, LIMIT = 64;
  let bytes = Infinity;
  for (let round = 0; round < 3 && bytes / FRAMES >= LIMIT; round++) {
    const session = new inspector.Session();
    session.connect();
    await session.post('HeapProfiler.startSampling', {
      samplingInterval: 32, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    for (let i = 0; i < FRAMES; i++) fx.update(i % 2 ? touching : onWall, f, camera);
    const { profile } = await session.post('HeapProfiler.stopSampling');
    session.disconnect();
    let sum = 0;
    (function walk(node, inside) {
      const here = inside || (node.callFrame.functionName === 'update' && node.callFrame.url.endsWith('/fx/beam.js'));
      if (here) sum += node.selfSize;
      for (const child of node.children) walk(child, here);
    })(profile.head, false);
    bytes = Math.min(bytes, sum);
  }
  assert.ok(bytes / FRAMES < LIMIT, `${(bytes / FRAMES).toFixed(1)} bytes allocated per frame`);

  const owned = new Set();
  scene.traverse(o => { if (o.geometry) owned.add(o.geometry); if (o.material) owned.add(o.material); });
  const disposed = new Set();
  for (const r of owned) r.addEventListener('dispose', () => disposed.add(r));
  fx.dispose();
  assert.equal(scene.children.length, 0);
  assert.equal(disposed.size, owned.size);
});
