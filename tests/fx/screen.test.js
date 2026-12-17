import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createScreenEffects, DIE, HOLD, FADE } from '../../src/fx/screen.js';

const from = { position: [1, 2, 3], quaternion: [0, 0.38268, 0, 0.92388] };
const fall = (cause = 'water') => ({ kind: 'fall', position: [0, 0.9, 0], from, cause });
const burned = { kind: 'burned', position: [0, 0.9, 0], from };
const setup = (opts = {}) => {
  const fx = createScreenEffects({ reducedMotion: false, ...opts }), camera = new THREE.PerspectiveCamera();
  const live = (state) => { camera.position.set(0, 1.62, 0); camera.quaternion.identity(); camera.updateMatrixWorld(); return state; };
  const step = (events = [], state = {}, dt = 1 / 60) => fx.update(live(state), { events, dt, time: 0 }, camera);
  const run = (seconds, state) => { let r; for (let t = 0; t < seconds - 1e-9; t += 1 / 60) r = step([], state); return r; };
  return { fx, camera, step, run };
};

test('constructs and runs in Node without a DOM', () => {
  assert.equal(typeof document, 'undefined');
  const fx = createScreenEffects();
  assert.equal(fx.update({}, { events: [], dt: 1 / 60 }).holding, false);
  fx.reset();
  fx.dispose();
});

for (const [name, event] of [['water fall', fall('water')], ['pit fall', fall('pit')], ['burned', burned]]) {
  test(`${name}: holds at the death pose, then releases for the fade-in`, () => {
    const { fx, camera, step, run } = setup();
    assert.equal(step([event]).holding, true);
    assert.ok(camera.position.distanceTo(new THREE.Vector3(...from.position)) < 0.1, 'starts at the death pose');
    assert.ok(run(DIE * 0.5).holding);
    assert.ok(camera.position.distanceTo(new THREE.Vector3(0, 1.62, 0)) > 0.5, 'still staged away from the live camera');
    assert.ok(run(DIE * 0.5 + HOLD - 0.03).holding, 'black hold');
    assert.equal(fx.stats().layers.black, 1);
    assert.equal(run(0.05).holding, false, 'fade-in does not hold');
    assert.equal(fx.stats().phase, 'fade');
    assert.ok(camera.position.equals(new THREE.Vector3(0, 1.62, 0)), 'live camera during the fade-in');
    run(FADE);
    assert.equal(fx.stats().phase, 'idle');
    assert.ok(Object.values(fx.stats().layers).every((o) => o === 0), 'all layers hidden afterwards');
  });
}

test('a second death during the transition restarts it cleanly', () => {
  const { fx, step, run } = setup();
  step([fall('water')]);
  run(DIE + HOLD + 0.1);
  assert.equal(fx.stats().phase, 'fade');
  assert.equal(step([burned]).holding, true);
  assert.equal(fx.stats().phase, 'die');
  assert.equal(fx.stats().cause, 'burned');
  assert.ok(fx.stats().t < 1e-9);
  assert.equal(fx.stats().layers.murk, 0, 'water murk gone');
  assert.ok(run(DIE + HOLD - 0.03).holding);
  assert.equal(run(0.05).holding, false);
});

test('reset ends a transition at once', () => {
  const { fx, step } = setup();
  step([fall('pit')]);
  fx.reset();
  assert.equal(step().holding, false);
  assert.ok(Object.values(fx.stats().layers).every((o) => o === 0));
});

test('beam contact drives the heat edge up with contact and back down after', () => {
  const { fx, run } = setup();
  run(0.5, { contact: 0.5 });
  const low = fx.stats().heat;
  run(0.5, { contact: 1.5 });
  const high = fx.stats().heat;
  assert.ok(low > 0.2 && low < 0.3, `quarter contact → ${low}`);
  assert.ok(high > 0.7, `three-quarter contact → ${high}`);
  assert.ok(fx.stats().layers.heat > 0 && fx.stats().layers.shimmer > 0);
  run(0.2, { contact: 0 });
  const cooling = fx.stats().heat;
  assert.ok(cooling > 0.1 && cooling < high, 'decays smoothly, not at once');
  run(2, { contact: 0 });
  assert.equal(fx.stats().heat, 0);
  assert.equal(fx.stats().layers.heat, 0);
});

test('reduced motion: no shake, no camera motion, fades kept', () => {
  const still = setup({ reducedMotion: true }), moving = setup();
  for (const s of [still, moving]) s.run(0.5, { contact: 1.5 });
  assert.ok(still.camera.position.equals(new THREE.Vector3(0, 1.62, 0)) && still.camera.quaternion.equals(new THREE.Quaternion()));
  assert.ok(!moving.camera.position.equals(new THREE.Vector3(0, 1.62, 0)), 'heat shakes the camera with motion on');
  assert.ok(still.fx.stats().layers.heat > 0, 'heat edge still shown');

  still.step([fall('pit')]);
  still.run(DIE * 0.6);
  assert.deepEqual(still.camera.position.toArray(), from.position, 'held still at the death pose');
  assert.ok(still.camera.quaternion.equals(new THREE.Quaternion(...from.quaternion)));
  assert.ok(still.fx.stats().layers.vignette > 0, 'darkness still closes');
  moving.step([fall('pit')]);
  moving.run(DIE * 0.6);
  assert.ok(moving.camera.position.y < from.position[1] - 0.3, 'falls with motion on');
});
