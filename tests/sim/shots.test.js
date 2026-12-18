import test from 'node:test';
import assert from 'node:assert/strict';
import {level} from '../fixtures/spillway-box.js';
import {raycast} from '../../src/sim/placement.js';
import {controls, fixture} from './rig.js';

const near = (a, b, tol = 1e-6) => a.every((x, i) => Math.abs(x - b[i]) < tol);
const shots = s => s.events.filter(e => e.kind === 'shot');
function fireAt(c, target, slot) {
  const s = c.aim(target, {fireSlot: slot});
  assert.equal(shots(s).length, 1, 'exactly one shot event per fire input');
  return {s, shot: shots(s)[0]};
}

test('raycast returns the first opaque hit, glass included', () => {
  const hit = raycast(level, [0, 1.62, 9], [8.2, 3.38, -9]);
  assert.equal(hit.solid.id, 'glass.observation');
  assert.ok(Math.abs(hit.point[0] - 8.2) < 1e-9);
  assert.deepEqual(hit.normal, [-1, 0, 0]);
  assert.equal(raycast({solids: []}, [0, 0, 0], [1, 0, 0]), null);
});

test('placed shots carry the hit point, normal, centre and replacement flag', () => {
  const c = controls();
  const {s, shot} = fireAt(c, [-4.1, 1.5, 3], 0);
  assert.equal(shot.result, 'placed');
  assert.equal(shot.slot, 0);
  assert.equal(shot.sourceId, 'player');
  assert.ok(near(shot.origin, s.eye.position));
  assert.ok(near(shot.position, [-4.1, 1.5, 3], 1e-9), `hit ${shot.position}`);
  assert.deepEqual(shot.normal, [0, 0, 1]);
  assert.deepEqual(shot.center, s.slots[0].host.center);
  assert.equal(s.slots[0].hostId, 'A');
  assert.equal(shot.replaced, undefined);
  const fire = s.events.find(e => e.kind === 'fire');
  assert.deepEqual(fire.normal, [0, 0, 1]);
  const again = fireAt(c, [-4, 1.4, 3], 0).shot;
  assert.equal(again.result, 'placed');
  assert.equal(again.replaced, true);
});

test('rejected shots report the real hit and never change either slot', () => {
  const c = controls();
  fireAt(c, level.hosts[0].center, 0);
  const linked = fireAt(c, level.hosts[1].center, 1).s;
  const revisions = linked.slots.map(x => x.revision);
  for (const slot of [0, 1]) {
    const dark = fireAt(c, [0, 8, 0], slot);
    assert.equal(dark.shot.result, 'rejected');
    assert.ok(Math.abs(dark.shot.position[1] - 9) < 1e-9, 'hit the ceiling underside');
    assert.deepEqual(dark.shot.normal, [0, -1, 0]);
    const invalid = dark.s.events.find(e => e.kind === 'invalid');
    assert.deepEqual(invalid.position, dark.shot.position);
    assert.deepEqual(invalid.normal, [0, -1, 0]);
    const glass = fireAt(c, [8.2, 5, 0], slot);
    assert.equal(glass.shot.result, 'rejected');
    assert.ok(Math.abs(glass.shot.position[0] - 8.2) < 1e-9, `glass face ${glass.shot.position}`);
    assert.deepEqual(glass.shot.normal, [-1, 0, 0]);
    assert.deepEqual(glass.s.slots.map(x => x.revision), revisions);
  }
});

test('shots while holding are blocked at the eye; a miss lands 50 m out', () => {
  const c = controls();
  c.walk(-1, 5.8);
  assert.ok(c.aim(level.cell.position, {usePressed: true}).held);
  const {s, shot} = fireAt(c, level.hosts[0].center, 0);
  assert.equal(shot.result, 'blocked');
  assert.deepEqual(shot.position, shot.origin);
  assert.equal(shot.normal, null);
  assert.ok(s.events.some(e => e.kind === 'blocked'));
  assert.equal(s.slots[0], null);
  const empty = controls(fixture({solids: [{id: 'far', surface: 'wall', min: [-1, -1, 100], max: [1, 1, 101]}]}));
  const miss = shots(empty.tick({fireSlot: 0}))[0];
  assert.equal(miss.result, 'rejected');
  assert.equal(miss.normal, null);
  assert.ok(near(miss.position, [miss.origin[0], miss.origin[1], miss.origin[2] - 50]));
});

test('event sequences are unique, increasing, and each event is delivered by one step only', () => {
  const c = controls();
  const seen = [];
  c.watch(s => seen.push(...s.events.map(e => e.sequence)));
  fireAt(c, level.hosts[0].center, 0);
  fireAt(c, [0, 8, 0], 1);
  fireAt(c, level.hosts[1].center, 1);
  c.walk(-1, 5.8);
  c.aim(level.cell.position, {usePressed: true});
  c.tick({fireSlot: 0});
  c.tick({usePressed: true});
  c.tick({}, 120);
  assert.ok(seen.length >= 10);
  seen.forEach((n, i) => i && assert.ok(n > seen[i - 1], `sequence ${n} after ${seen[i - 1]}`));
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(c.tick({}).events.length, 0, 'nothing repeats on a quiet step');
});
