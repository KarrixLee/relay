import test from 'node:test';
import assert from 'node:assert/strict';
import inspector from 'node:inspector/promises';
import * as THREE from 'three';
import { level } from '../../src/level.js';
import { createSimulation } from '../../src/sim/index.js';
import { createLiftEffects } from '../../src/fx/lift.js';
import { LIFT } from '../../src/sim/lift.js';

const setup = (low = false) => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const fx = createLiftEffects(scene, { level, low });
  return { scene, camera, fx };
};
const state = (phase, t, exit = { phase: 'open', t: 0 }) => ({ lifts: { arrival: { phase, t }, exit } });
// a full arrival in 60 Hz frames
function ride(fx, camera, from = 0) {
  for (let t = from; t < LIFT.arrive + 0.5; t += 1 / 60) fx.update(state(t < LIFT.arrive ? 'arriving' : 'open', t), { dt: 1 / 60 }, camera);
}
const arrays = (fx) => fx.root.children.find((o) => o.name === 'fx.liftParticles').geometry.attributes;

// First in the file: earlier tests feed update other shapes, and the JIT then boxes more.
test('update allocates nothing per frame during a ride', async () => {
  const { fx, camera } = setup();
  const s = state('arriving', 0), frame = { events: [], dt: 1 / 60 };
  // warm the JIT, and give the concurrent optimizing compile time to land under a busy test run
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 20000; i++) { s.lifts.arrival.t = (i % 180) / 60; fx.update(s, frame, camera); }
    await new Promise((r) => setTimeout(r, 60));
  }
  const session = new inspector.Session();
  session.connect();
  await session.post('HeapProfiler.startSampling', { samplingInterval: 32, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  const FRAMES = 5000;
  // mid-ride only (sparks every few frames); cue frames are one-offs and may allocate
  for (let i = 0; i < FRAMES; i++) { s.lifts.arrival.t = 0.5 + (i % 120) / 60; fx.update(s, frame, camera); }
  const { profile } = await session.post('HeapProfiler.stopSampling');
  session.disconnect();
  let bytes = 0;
  (function walk(node, inside) {
    const here = inside || (node.callFrame.functionName === 'update' && node.callFrame.url.endsWith('/fx/lift.js'));
    if (here) bytes += node.selfSize;
    for (const child of node.children) walk(child, here);
  })(profile.head, false);
  assert.ok(bytes / FRAMES < 32, `${(bytes / FRAMES).toFixed(1)} bytes allocated per frame`);
});

test('a ride emits sparks, the stop puffs and steams once, and every pool stays capped', () => {
  for (const low of [false, true]) {
    const { fx, camera } = setup(low);
    const cap = fx.stats().cap, buffers = Object.values(arrays(fx)).map((a) => a.array);
    fx.update(state('arriving', 0), { dt: 1 / 60 }, camera);
    assert.equal(fx.stats().emitted, 0);
    let t = 0;
    for (; t < LIFT.ride - 0.05; t += 1 / 60) fx.update(state('arriving', t), { dt: 1 / 60 }, camera);
    const sparks = fx.stats().emitted;
    assert.ok(sparks > 20, `rail sparks while riding: ${sparks}`);
    for (; t < LIFT.arrive; t += 1 / 60) fx.update(state('arriving', t), { dt: 1 / 60 }, camera);
    const cues = fx.stats().emitted - sparks;
    assert.ok(cues > 60, `stop, hiss, chime and door cues: ${cues}`);
    for (let i = 0; i < 120; i++) fx.update(state('open', 0), { dt: 1 / 60 }, camera);
    assert.ok(fx.stats().emitted - sparks - cues < 30, 'no further cues once open');
    for (let i = 0; i < 20; i++) ride(fx, camera);
    const s = fx.stats();
    assert.equal(s.cap, cap);
    assert.ok(s.live <= s.cap - s.motes);
    assert.deepEqual(Object.values(arrays(fx)).map((a) => a.array), buffers, 'same buffers, never grown');
  }
});

test('a reset replays the stop cues from the replay point', () => {
  const { fx, camera } = setup();
  ride(fx, camera);
  const before = fx.stats().emitted;
  fx.update(state('arriving', LIFT.resetFrom), { dt: 1 / 60 }, camera);
  ride(fx, camera, LIFT.resetFrom);
  assert.ok(fx.stats().emitted - before > 60);
});

test('effects freeze at dt 0: no emission, no motion, same camera offset', () => {
  const { fx, camera } = setup();
  for (let t = 0; t < 1.5; t += 1 / 60) fx.update(state('arriving', t), { dt: 1 / 60 }, camera);
  const s = state('arriving', 1.5);
  const snapshotOf = () => [fx.stats().emitted, ...Object.values(arrays(fx)).map((a) => Array.from(a.array).join())].join('|');
  const before = snapshotOf(), time = fx.root.children[0].material.uniforms.uFrame.value.w;
  const shaken = [];
  for (let i = 0; i < 200; i++) {
    camera.position.set(1, 2, 3); camera.quaternion.identity();
    fx.update(s, { dt: 0 }, camera);
    shaken.push(camera.position.toArray().join(), camera.quaternion.toArray().join());
  }
  assert.equal(snapshotOf(), before);
  assert.equal(fx.root.children[0].material.uniforms.uFrame.value.w, time);
  assert.equal(new Set(shaken).size, 2, 'the same vibration offset every paused frame');
});

test('the camera only vibrates while riding, by at most a couple of centimetres', () => {
  const { fx, camera } = setup();
  let worst = 0;
  for (let t = 0; t < LIFT.arrive; t += 1 / 60) {
    camera.position.set(0, 0, 0); camera.quaternion.identity();
    fx.update(state('arriving', t), { dt: 1 / 60 }, camera);
    worst = Math.max(worst, camera.position.length());
  }
  assert.ok(worst > 0.001 && worst < 0.02, `vibration ${worst}`);
  camera.position.set(0, 0, 0);
  fx.update(state('open', 0), { dt: 1 / 60 }, camera);
  assert.equal(camera.position.length(), 0);
});

test('runs against the real simulation and disposes everything it made', () => {
  const { fx, camera, scene } = setup();
  const sim = createSimulation(level, { arrival: true });
  for (let i = 0; i < 300; i++) { sim.step({}); const s = sim.step({}); fx.update(s, { events: s.events, dt: 1 / 60 }, camera); }
  assert.ok(fx.stats().emitted > 50);
  const owned = new Set();
  fx.root.traverse((o) => { if (o.geometry) owned.add(o.geometry); if (o.material) owned.add(o.material); });
  const disposed = new Set();
  for (const x of owned) x.addEventListener('dispose', () => disposed.add(x));
  fx.dispose();
  assert.equal(disposed.size, owned.size);
  assert.equal(scene.children.length, 0);
  const lights = [];
  fx.root.traverse((o) => o.isLight && lights.push(o));
  assert.equal(lights.length, 0, 'no lights in the effects');
});
