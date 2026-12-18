import test from 'node:test';
import assert from 'node:assert/strict';
import {level} from '../fixtures/spillway-box.js';
import {LIFT, cabBoxes, doorway} from '../../src/sim/lift.js';
import {controls} from './rig.js';

const ARRIVE = Math.ceil(LIFT.arrive * 120);
const lift = (scene = level) => controls(scene, {arrival: true});
const [cx, fy, cz] = level.lifts.arrival.floor;
const overlaps = (p, h, b) => [0, 1, 2].every(i => p[i] - h[i] < b.max[i] - 1e-6 && p[i] + h[i] > b.min[i] + 1e-6);
const PLAYER = [0.3, 0.9, 0.3];

test('without the option every lift is idle and the player starts at spawn', () => {
  const s = controls().tick({});
  assert.deepEqual(s.player.position, [level.spawn.position[0], 0.9, level.spawn.position[2]]);
  for (const id of ['arrival', 'exit']) assert.deepEqual(s.lifts[id], {phase: 'idle', t: 0, doors: 1, offset: 0});
});

test('arrival locks movement, jumping, firing and grabbing, keeps look, then hands control back', () => {
  const c = lift();
  const first = c.sim.snapshot();
  assert.equal(first.lifts.arrival.phase, 'arriving');
  assert.ok(Math.abs(first.eye.position[1] - (fy - LIFT.depth + 1.62)) < 1e-9, 'starts at the bottom of the shaft');
  let lastEye = first.eye.position[1], rising = 0;
  for (let i = 1; i < ARRIVE; i++) {
    const s = c.tick({moveZ: 1, moveX: 1, jumpPressed: true, fireSlot: i % 2, usePressed: true, yawDelta: 0.001});
    assert.equal(s.lifts.arrival.phase, 'arriving', `tick ${i}`);
    assert.equal(s.player.position[0], cx);
    assert.equal(s.player.position[2], cz);
    assert.ok(Math.abs(s.player.position[1] - (fy + s.lifts.arrival.offset + 0.9)) < 1e-9, 'stands on the cab floor');
    if (s.eye.position[1] > lastEye) rising++;
    lastEye = s.eye.position[1];
  }
  assert.ok(rising > LIFT.ride * 120 - 5, 'the eye rises with the cab for the whole ride');
  assert.ok(!c.events.some(e => ['shot', 'fire', 'invalid', 'pickup', 'button'].includes(e.kind)));
  assert.ok(Math.abs(c.sim.snapshot().player.yaw - 0.001 * (ARRIVE - 1)) < 1e-9, 'look stays live');
  const open = c.tick({moveZ: 1});
  assert.equal(open.lifts.arrival.phase, 'open');
  assert.equal(open.lifts.arrival.doors, 1);
  assert.deepEqual(c.events.filter(e => e.kind === 'lift').map(e => [e.sourceId, e.phase, e.tick]), [['lift.arrival', 'open', ARRIVE]]);
  const moved = c.tick({moveZ: 1}, 20);
  assert.ok(Math.hypot(moved.player.position[0] - cx, moved.player.position[2] - cz) > 0.1, 'movement works again');
});

test('after arrival the player stands on the deck in the cab with no penetration', () => {
  const c = lift();
  c.tick({}, ARRIVE + 120);
  const s = c.sim.snapshot();
  assert.deepEqual(s.player.position, [cx, fy + 0.9, cz]);
  assert.ok(s.player.grounded);
  const boxes = [...level.solids.filter(b => b.id !== level.lifts.arrival.solid), ...cabBoxes(level.lifts.arrival, 0, 1), ...cabBoxes(level.lifts.exit, 0, 1)];
  for (const b of boxes) assert.ok(!overlaps(s.player.position, PLAYER, b), `player overlaps ${b.id}`);
  // the cab floor is a real support: a jump lands back on it
  c.tick({jumpPressed: true});
  const land = c.tick({}, 120);
  assert.ok(Math.abs(land.player.position[1] - 0.9) < 1e-9 && land.player.grounded);
});

test('walls hold the player in the cab; the doorway lets them out', () => {
  const c = lift();
  c.tick({}, ARRIVE + 1);
  c.face(Math.PI / 2, 0); // face -X, into the left wall
  const wall = c.tick({moveZ: 1}, 120);
  assert.ok(wall.player.position[0] > cx - 1 + 0.03 + 0.08 + 0.3 - 1e-6, 'side wall stops the player');
  c.walk(cx, cz);
  c.walk(cx, 7.2);
  assert.ok(c.sim.snapshot().player.position[2] < 7.3, 'walked out through the doors');
});

test('reset replays the end of the arrival and hands control back again', () => {
  const c = lift();
  c.tick({}, ARRIVE + 1);
  c.walk(cx, 6.5);
  const r = c.tick({resetPressed: true});
  assert.equal(r.lifts.arrival.phase, 'arriving');
  assert.equal(r.lifts.arrival.t, LIFT.resetFrom);
  assert.ok(r.player.position[1] < 0.9 - 0.5, 'below the deck again');
  assert.equal(r.player.position[2], cz);
  const n = Math.ceil((LIFT.arrive - LIFT.resetFrom) * 120);
  assert.equal(c.tick({moveZ: 1}, n - 1).lifts.arrival.phase, 'arriving');
  assert.equal(c.sim.snapshot().player.position[2], cz);
  const open = c.tick({});
  assert.equal(open.lifts.arrival.phase, 'open');
  assert.deepEqual(open.player.position, [cx, fy + 0.9, cz]);
  assert.ok(c.tick({}, 60).player.grounded);
  assert.deepEqual(c.sim.snapshot().player.position, [cx, fy + 0.9, cz], 'stands still on the floor');
});

for (const host of level.hosts) test(`a link opens on ${host.id} from the post-arrival position`, () => {
  const c = lift();
  c.tick({}, ARRIVE + 1);
  const s = c.aim(host.center, {fireSlot: 0});
  assert.equal(s.slots[0]?.hostId, host.id, JSON.stringify(s.events));
  assert.equal(s.player.position[2], cz, 'fired from inside the cab');
});

for (const slot of [0, 1]) test(`solve from the arrival cab with near slot ${slot}, then the exit cab departs`, () => {
  const {tick, events, aim, walk, sim} = lift();
  tick({}, ARRIVE + 1);
  aim(level.hosts[0].center, {fireSlot: slot});
  assert.ok(aim(level.hosts[1].center, {fireSlot: 1 - slot}).slots.every(Boolean));
  walk(cx, 7.4);
  walk(-1, 5.8);
  assert.ok(aim(level.cell.position, {usePressed: true}).held);
  walk(-4, 5.8);
  const crossed = walk(-4, 1.8);
  assert.ok(crossed.held && crossed.player.position[1] > 2);
  walk(-.6, -6.5);
  aim([-2, 3.62, -6.5], {usePressed: true});
  assert.equal(tick({}, 220).doorFraction, 1);
  walk(-.6, -8); walk(-5, -8); // round the cell on the pad: it is solid
  assert.equal(sim.snapshot().lifts.exit.phase, 'open');
  const won = walk(-5, -12);
  assert.ok(won.won);
  const phases = events.filter(e => e.kind === 'lift' && e.sourceId === 'lift.exit').map(e => e.phase);
  assert.deepEqual(phases, ['closing']);
  const atClose = won.player.position;
  // locked while the doors close and the cab drops; the player rides it down
  for (let i = 0; i < (LIFT.close + LIFT.hold + LIFT.descend) * 120 + 2; i++) {
    const s = tick({moveZ: 1, fireSlot: 0});
    assert.equal(s.player.position[0], atClose[0]);
    assert.equal(s.player.position[2], atClose[2]);
    assert.ok(Math.abs(s.player.position[1] - (2 + s.lifts.exit.offset + 0.9)) < 1e-9);
  }
  const gone = sim.snapshot();
  assert.equal(gone.lifts.exit.phase, 'gone');
  assert.ok(Math.abs(gone.player.position[1] - (2 - LIFT.depth + 0.9)) < 1e-9);
  assert.deepEqual(events.filter(e => e.kind === 'lift' && e.sourceId === 'lift.exit').map(e => e.phase), ['closing', 'departing', 'gone']);
  assert.equal(events.filter(e => e.kind === 'won').length, 1);
  assert.equal(tick({}).tick, gone.tick, 'frozen once the cab has gone');
  const again = tick({resetPressed: true});
  assert.equal(again.won, false);
  assert.equal(again.lifts.exit.phase, 'open');
  assert.equal(again.lifts.arrival.phase, 'arriving');
});

// The arrival cab moved onto the north deck with the cell already on the pad, so the exit
// can be reached in a few steps. `exit` replaces the win trigger.
const north = exit => ({...level,
  lifts: {...level.lifts, arrival: {...level.lifts.arrival, floor: [-5, 2, -7]}},
  cell: {...level.cell, position: [-2, 2.3, -6.5]},
  triggers: level.triggers.map(t => t.kind === 'exit' ? {...t, ...exit} : t)});

test('the exit cab never closes before the win', () => {
  const c = lift(north({min: [50, 50, 50], max: [51, 51, 51]}));
  c.tick({}, ARRIVE + 200);
  c.walk(-5, -9);
  c.walk(-5, -12);
  const s = c.tick({}, 600);
  assert.ok(s.player.position[2] < -11.5, 'standing inside the exit cab');
  assert.equal(s.won, false);
  assert.equal(s.lifts.exit.phase, 'open');
  assert.equal(s.lifts.exit.doors, 1);
  c.walk(-5, -8);
  assert.ok(c.sim.snapshot().player.position[2] > -8.5, 'and can walk back out');
});

test('the exit cab waits while the player stands in its doorway', () => {
  const c = lift(north({min: [-6, 2, -10.8], max: [-4, 4, -10.3]}));
  c.tick({}, ARRIVE + 200);
  c.walk(-5, -9.6);
  c.aim([-5, 3.6, -11]);
  c.tick({moveZ: 1}, 24);
  let s = c.tick({}, 30);
  const gap = doorway(level.lifts.exit, 0.3);
  assert.ok(s.won, 'won inside the doorway');
  assert.ok([0, 1, 2].every(i => s.player.position[i] >= gap.min[i] && s.player.position[i] <= gap.max[i]), `in the doorway at ${s.player.position}`);
  s = c.tick({}, 300);
  assert.equal(s.lifts.exit.phase, 'open');
  assert.equal(s.lifts.exit.doors, 1);
  s = c.tick({moveZ: 1}, 60);
  assert.notEqual(s.lifts.exit.phase, 'open', 'closes once the player is clear');
  assert.ok(s.player.position[2] < gap.min[2]);
});
