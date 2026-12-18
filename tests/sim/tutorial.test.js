// Spillway as the tutorial: every beat in order, from the lobby to the exit lift.
import test from 'node:test';
import assert from 'node:assert/strict';
import {level, zoneAt} from '../../src/level.js';
import {controls} from './rig.js';

const host = id => level.hosts.find(h => h.id === id).center;
const zone = s => zoneAt(level, s.player.position);

// lobby → lab: link P1 and P2 → landing → gallery → drop into the bay → button → carry → A → B → pad → exit
function lessonAndDrop(c) {
  c.walk(6.5, 7);
  assert.equal(zone(c.sim.snapshot()), 'lab');
  c.aim(host('P1'), {fireSlot: 0});
  assert.ok(c.aim(host('P2'), {fireSlot: 1}).slots.every(Boolean), 'both lesson panels take a portal from the lab floor');
  c.walk(10.5, 8);
  const up = c.walk(12.4, 8);
  assert.equal(zone(up), 'gallery', 'walking into P1 comes out of P2 on the landing');
  assert.ok(up.player.position[1] > 2.5);
  c.walk(4, 3.3);
  c.walk(-1.5, 3.3);
  const down = c.tick({}, 60);
  assert.equal(zone(down), 'bay', 'the gallery drops into the cell bay');
  return down;
}

test('the tutorial runs start to finish, one beat at a time', () => {
  const c = controls(level);
  const start = c.sim.snapshot();
  assert.equal(zone(start), 'lobby');
  assert.equal(start.cell.phase, 'tube', 'the cell waits up in the dispenser');
  assert.equal(start.dispenser.state, 'stocked');
  lessonAndDrop(c);
  // the button lets the stocked cell down; no replacement cycle
  c.walk(-2.2, 7.4);
  c.aim(level.button.position, {usePressed: true});
  const dropped = c.tick({}, 300);
  assert.equal(dropped.cell.phase, 'free');
  assert.ok(Math.abs(dropped.cell.position[0] - level.cell.position[0]) < 0.2 && dropped.cell.position[1] < 0.5);
  assert.ok(!c.events.some(e => e.kind === 'dissolve'), 'the stocked cell is delivered, not replaced');
  // A and B both from the bay (portals first: the device won't fire while carrying)
  c.aim(host('A'), {fireSlot: 0});
  assert.ok(c.aim(host('B'), {fireSlot: 1}).slots.every(Boolean), 'A and B both from the bay');
  c.walk(-4, 6.4);
  assert.ok(c.aim(dropped.cell.position, {usePressed: true}).held);
  c.walk(-6, 6);
  const crossed = c.walk(-8.4, 6);
  assert.equal(zone(crossed), 'deck');
  assert.ok(crossed.held && crossed.cell.position[1] > 2);
  c.walk(-0.6, -6.5);
  c.aim([-2, 3.62, -6.5]);
  c.tick({}, 60); // let the held cell swing round in front
  c.tick({usePressed: true});
  const powered = c.tick({}, 220);
  assert.equal(powered.powered, true);
  assert.equal(powered.doorFraction, 1);
  c.walk(-0.6, -8); c.walk(-5, -8); // round the cell on the pad: it is solid
  assert.ok(c.walk(-5, -12).won);
  assert.ok(!c.events.some(e => e.kind === 'fall'));
});

test('nothing skips the lesson: no walkway out of the lobby and lab without portals', () => {
  const c = controls(level);
  for (const [x, z] of [[2, 4], [8, 3], [-3, 8], [6, 13]]) {
    c.walk(x, z);
    assert.ok(['lobby', 'lab'].includes(zone(c.sim.snapshot())), `walked out to ${x},${z}`);
  }
  // B is out of sight from the lab floor, A behind the glass
  c.walk(6, 10);
  assert.equal(c.aim(host('B'), {fireSlot: 0}).slots[0], null);
  c.walk(1, 7);
  assert.equal(c.aim(host('A'), {fireSlot: 0}).slots[0], null);
});

test('crossing to the deck without the cell is recoverable: B back to A', () => {
  const c = controls(level);
  lessonAndDrop(c);
  c.aim(host('A'), {fireSlot: 0});
  c.aim(host('B'), {fireSlot: 1});
  c.walk(-6, 6);
  assert.equal(zone(c.walk(-8.4, 6)), 'deck');
  c.walk(0, -7);
  c.aim(host('A'), {fireSlot: 0});
  c.aim(host('B'), {fireSlot: 1});
  const s = c.sim.snapshot();
  assert.equal(s.slots[0]?.hostId, 'A', 'A is in sight from the deck');
  c.walk(4, -8);
  const back = c.walk(4, -9.6);
  assert.equal(zone(back), 'bay');
});

test('the trench rails are too tall to jump', () => {
  const c = controls({...level, spawn: {...level.spawn, position: [-3, 0, 3]}});
  c.face(0, 0);
  for (let i = 0; i < 6; i++) c.tick({moveZ: 1, jumpPressed: true}, 40);
  assert.ok(c.sim.snapshot().player.position[2] > 2.1);
  assert.ok(!c.events.some(e => e.kind === 'fall'));
});
