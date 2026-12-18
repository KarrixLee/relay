// Ion fields, EF (level.fields): walking through one closes both portals; a cell that touches one
// is destroyed (the dispenser delivers another); a robot is fried; portal shots stop at it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, controls} from './rig.js';

const FIELD = {id: 'f', min: [-8, 0, 6.4], max: [8, 4, 6.8]}; // across the room, between spawn and the panels
const kinds = (c, kind) => c.events.filter((e) => e.kind === kind);

test('crossing an EF closes both portals; a carried cell is destroyed and a new one delivered', () => {
  const L = fixture({fields: [FIELD], cell: [2, 0.3, 8]});
  const H = Object.fromEntries(L.hosts.map((h) => [h.id, h]));
  const c = controls(L);
  c.walk(0, 5.5); // over to the panels' side alone
  c.aim(H.A.center, {fireSlot: 0});
  assert.deepEqual(c.aim(H.B.center, {fireSlot: 1}).slots.map((s) => s?.hostId), ['A', 'B']);
  c.walk(0, 8.6); // back through it: both close
  assert.deepEqual(c.sim.snapshot().slots, [null, null], 'both closed');
  assert.equal(kinds(c, 'fieldCleared').length, 1);
  assert.equal(kinds(c, 'closed').filter((e) => e.field === 'f').length, 2);
  const cell = c.sim.snapshot().cell.position;
  assert.ok(c.aim(cell, {usePressed: true}).held, 'the cell in hand');
  const s = c.walk(0, 5.5); // carried into it
  assert.equal(s.held, false, 'the cell is gone from your hands');
  const gone = kinds(c, 'dissolve');
  assert.equal(gone.length, 1);
  assert.equal(gone[0].reason, 'field');
  assert.equal(kinds(c, 'lost')[0].reason, 'field');
  assert.equal(kinds(c, 'fieldCleared').length, 1, 'nothing open: no clearing');
  assert.equal(kinds(c, 'fieldPass').length, 3, 'every pass is announced, portals or not (over, back, in with the cell)');
  c.tick({}, 400);
  const fresh = c.sim.snapshot();
  assert.ok(fresh.cell && fresh.dispenser.state !== 'destroying', 'the dispenser delivered a new cell');
  assert.ok(Math.hypot(fresh.cell.position[0] - L.dispenser.position[0], fresh.cell.position[2] - L.dispenser.position[2]) < 0.5);
});

test('a free cell falling into an EF is destroyed', () => {
  const L = fixture({fields: [{id: 'low', min: [-1, 0, 7.4], max: [1, 0.4, 8.6]}], cell: [0, 2, 8]});
  const c = controls(L);
  c.tick({}, 120);
  assert.equal(kinds(c, 'dissolve').length, 1);
  assert.equal(kinds(c, 'dissolve')[0].reason, 'field');
});

test('portal shots stop at an EF: nothing opens beyond it', () => {
  const L = fixture({fields: [FIELD]});
  const H = Object.fromEntries(L.hosts.map((h) => [h.id, h]));
  const c = controls(L);
  c.tick({}, 30);
  const s = c.aim(H.A.center, {fireSlot: 0});
  assert.deepEqual(s.slots, [null, null], 'no portal behind the field');
  const shot = kinds(c, 'shot').at(-1);
  assert.equal(shot.result, 'rejected');
  assert.equal(shot.field, 'f');
  assert.ok(Math.abs(shot.position[2] - FIELD.max[2]) < 0.01, 'the shot ends on the field');
  c.walk(0, 5.5); // from this side the same panel opens
  assert.equal(c.aim(H.A.center, {fireSlot: 0}).slots[0]?.hostId, 'A');
});
