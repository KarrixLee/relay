import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createScreenEffects, DIE, BURN, SHOT, CRUSH, HOLD, FADE } from '../../src/fx/screen.js';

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
    const { fx, camera, step, run } = setup(), die = event.kind === 'burned' ? BURN : DIE;
    assert.equal(step([event]).holding, true);
    assert.ok(camera.position.distanceTo(new THREE.Vector3(...from.position)) < 0.1, 'starts at the death pose');
    assert.ok(run(die * 0.5).holding);
    assert.ok(camera.position.distanceTo(new THREE.Vector3(0, 1.62, 0)) > 0.5, 'still staged away from the live camera');
    assert.ok(run(die * 0.5 + HOLD - 0.03).holding, 'black hold');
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
  assert.ok(run(BURN + HOLD - 0.03).holding);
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
  assert.ok(fx.stats().layers.heat > 0 && fx.stats().layers.pulse > 0);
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

test('contact crackles: the rim charges harder and jitter grows toward the limit, no bolts, flashes capped at 3 a second', () => {
  const sample = (contact) => {
    const { fx, camera, run } = setup();
    let arcs = 0, shake = 0, charge = 0;
    for (let i = 0; i < 120; i++) {
      run(1 / 60, { contact });
      arcs += fx.stats().arcs; charge += fx.stats().charge;
      shake = Math.max(shake, camera.quaternion.angleTo(new THREE.Quaternion()));
    }
    return { arcs, charge: charge / 120, shake, flashes: fx.stats().flashes };
  };
  const brush = sample(0.3), deep = sample(1.8);
  assert.equal(brush.arcs + deep.arcs, 0, 'no drawn bolts while alive');
  assert.ok(brush.charge > 0 && brush.charge < 0.2, `brushing the beam stays light (${brush.charge})`);
  assert.ok(deep.charge > 2 * brush.charge, `near the limit (${deep.charge})`);
  assert.ok(brush.shake < 0.01 && deep.shake > 2 * brush.shake, `jitter ${brush.shake} → ${deep.shake} rad`);
  assert.ok(deep.flashes >= 1 && deep.flashes <= 6, `${deep.flashes} flashes in 2 s`);
});

test('burned: convulses under arcs, burns out to white, then collapses to black', () => {
  const { fx, camera, step, run } = setup();
  step([burned]);
  run(BURN * 0.2);
  assert.ok(fx.stats().arcs > 3 && fx.stats().flashes >= 1, 'storm of arcs and a flash');
  const q = camera.quaternion.clone();
  run(1 / 30);
  assert.ok(camera.quaternion.angleTo(q) > 0.01, 'jerking, not drifting');
  run(BURN * 0.33);
  assert.ok(fx.stats().layers.burn > 0.9, 'white burn-out');
  run(BURN * 0.15);
  assert.ok(fx.stats().layers.black === 1 && fx.stats().layers.crt > 0 && fx.stats().arcs === 0, 'picture collapsing');
  run(BURN * 0.27);
  assert.equal(fx.stats().layers.crt, 0);
  assert.equal(fx.stats().layers.black, 1);
});

test('reduced motion: contact keeps its colours and charge but no flashes or tearing', () => {
  const { fx, camera, run } = setup({ reducedMotion: true });
  run(2, { contact: 1.8 });
  const s = fx.stats();
  assert.ok(s.layers.heat > 0 && s.layers.pulse > 0 && s.layers.charge > 0);
  assert.equal(s.flashes, 0);
  assert.equal(s.torn, false);
  assert.ok(camera.quaternion.equals(new THREE.Quaternion()));
});

test('paint drenching the player tints the lens in its coat colour, eases in, lingers, then fades', () => {
  const fx = createScreenEffects({ reducedMotion: false });
  const drench = { dt: 1 / 60, events: [{ kind: 'drenched', coat: 'speed' }] };
  fx.update({}, drench);
  assert.ok(fx.stats().layers.coatS < 0.15 && fx.stats().layers.coatB === 0, 'no pop on the first hit');
  for (let i = 0; i < 30; i++) fx.update({}, drench); // half a second under the stream
  const soaked = fx.stats().layers.coatS;
  assert.ok(soaked > 0.5, `soaked (${soaked})`);
  for (let i = 0; i < 90; i++) fx.update({}, { dt: 1 / 60 });
  assert.ok(fx.stats().layers.coatS > 0.3, 'still there 1.5 s later');
  for (let i = 0; i < 180; i++) fx.update({}, { dt: 1 / 60 });
  assert.equal(fx.stats().layers.coatS, 0, 'gone within ~5 s');
});

test('security shock drives the electric edge with the meter; shot down is its own death, not the burn', () => {
  const { fx, step, run } = setup();
  run(0.5, { shock: 0.3 });
  const low = fx.stats().heat;
  run(0.5, { shock: 0.9 });
  const high = fx.stats().heat;
  assert.ok(low > 0.25 && low < 0.35, `one hit → ${low}`);
  assert.ok(high > 0.85, `three hits → ${high}`);
  run(2, { shock: 0 });
  assert.equal(fx.stats().heat, 0, 'cools off when the meter drains');
  assert.equal(step([{ kind: 'shocked', position: [0, 0.9, 0], from, by: 'R1' }]).holding, true);
  assert.equal(fx.stats().cause, 'shot');
  run(SHOT * 0.5);
  assert.ok(fx.stats().layers.shot > 0.9 && !fx.stats().layers.burn && !fx.stats().layers.crt, 'cold grey-out, no burn-out');
  assert.ok(run(SHOT + HOLD + 0.05).holding === false);
});

test('passing an ion field: a violet vignette and a quick shake, both gone within a second and a half', () => {
  const { fx, camera, step } = setup();
  step([{ kind: 'fieldPass' }]);
  let shake = 0, peak = 0;
  for (let i = 0; i < 10; i++) { step(); shake = Math.max(shake, camera.quaternion.angleTo(new THREE.Quaternion())); peak = Math.max(peak, fx.stats().layers.ion); }
  assert.ok(peak > 0.7, `strong vignette (${peak})`);
  assert.ok(shake > 0.015 && shake < 0.07, `quick shake, a few degrees at most (${shake} rad)`);
  for (let i = 0; i < 90; i++) step();
  assert.equal(fx.stats().layers.ion, 0);
  assert.ok(camera.quaternion.angleTo(new THREE.Quaternion()) < 1e-6, 'camera settled');
});

test('crushed by the ceiling: the view slams down from the death pose and holds through the black', () => {
  const { step, run, camera } = setup();
  assert.equal(step([{ kind: 'crushed', position: [0, 0.9, 0], from }]).holding, true);
  run(CRUSH * 0.5);
  assert.ok(camera.position.y < from.position[1] - 0.8, `down to ${camera.position.y}`);
  assert.ok(run(CRUSH * 0.5 + HOLD - 0.03).holding, 'black hold');
  assert.equal(run(0.05).holding, false);
});
