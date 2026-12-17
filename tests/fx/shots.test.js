import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Scene } from 'three';
import { createShotEffects } from '../../src/fx/shots.js';

function setup(opts) {
  const scene = new Scene(), camera = new PerspectiveCamera(70, 16 / 9, 0.025, 100);
  camera.position.set(0, 1.62, 9);
  camera.updateMatrixWorld();
  return { scene, camera, fx: createShotEffects(scene, camera, opts) };
}
const shot = (result, slot = 0) => ({
  kind: 'shot', slot, result, origin: [0, 1.62, 9],
  position: result === 'blocked' ? [0, 1.62, 9] : [-4, 1.4, 3], normal: result === 'blocked' ? null : [0, 0, 1],
});
const snap = { player: {}, slots: [null, null], held: false };

test('each shot event starts exactly one effect, including rejected and blocked', () => {
  const { fx, camera } = setup();
  fx.update(snap, { events: [shot('placed')], dt: 1 / 60, time: 0 }, camera);
  assert.equal(fx.stats.started, 1);
  fx.update(snap, { events: [shot('rejected', 1), shot('blocked'), { kind: 'fire' }, { kind: 'invalid' }], dt: 1 / 60, time: 0 }, camera);
  assert.equal(fx.stats.started, 3);
  assert.equal(fx.stats.active, 3);
  // Events are not re-derived from snapshots: an empty frame starts nothing.
  fx.update(snap, { events: [], dt: 1 / 60, time: 0 }, camera);
  assert.equal(fx.stats.started, 3);
  // Impact happens, then the pool drains.
  for (let i = 0; i < 20; i++) fx.update(snap, { events: [], dt: 1 / 60, time: 0 }, camera);
  assert.ok(fx.stats.alive > 0, 'impact sparks spawned');
  for (let i = 0; i < 120; i++) fx.update(snap, { events: [], dt: 1 / 60, time: 0 }, camera);
  assert.equal(fx.stats.active, 0);
  assert.ok(fx.stats.lights.every(l => l.intensity === 0));
});

for (const low of [false, true]) test(`pools never grow under 50 rapid shots (low=${low})`, () => {
  const { fx, camera, scene } = setup({ low });
  const children = scene.children.length;
  const buffers = fx.stats.sparks.geometry.attributes.position.array;
  const instances = fx.stats.quads.count;
  assert.equal(fx.stats.lightCount, low ? 1 : 2);
  for (let i = 0; i < 50; i++) {
    fx.update(snap, { events: [shot(['placed', 'rejected', 'blocked'][i % 3], i % 2)], dt: 1 / 120, time: i / 120 }, camera);
    assert.ok(fx.stats.active <= fx.stats.effectCap);
    assert.ok(fx.stats.alive <= fx.stats.particleCap);
  }
  assert.equal(fx.stats.started, 50);
  assert.equal(fx.stats.effects.length, fx.stats.effectCap);
  assert.equal(scene.children.length, children);
  assert.equal(fx.stats.sparks.geometry.attributes.position.array, buffers);
  assert.equal(fx.stats.quads.count, instances);
  assert.equal(scene.children.filter(o => o.isLight).length, fx.stats.lightCount);
  fx.dispose();
  assert.equal(scene.children.length, 0);
});
