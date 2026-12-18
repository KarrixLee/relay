// Ion fields (level.fields): walking through one closes both portals; the cell passes with you.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, controls} from './rig.js';

test('crossing an ion field closes both portals and keeps the cell in hand', () => {
  const L = fixture({fields: [{id: 'f', min: [-8, 0, 6.4], max: [8, 4, 6.8]}], cell: [0, 0.3, 8]});
  const H = Object.fromEntries(L.hosts.map((h) => [h.id, h]));
  const c = controls(L);
  c.tick({}, 30);
  assert.ok(c.aim(c.sim.snapshot().cell.position, {usePressed: true}).held);
  c.tick({usePressed: true}); c.tick({}, 60);
  c.aim(H.A.center, {fireSlot: 0});
  assert.deepEqual(c.aim(H.B.center, {fireSlot: 1}).slots.map((s) => s?.hostId), ['A', 'B']);
  assert.ok(c.aim(c.sim.snapshot().cell.position, {usePressed: true}).held);
  const s = c.walk(0, 5.5);
  assert.deepEqual(s.slots, [null, null], 'both closed');
  assert.ok(s.held, 'the cell passes');
  assert.equal(c.events.filter((e) => e.kind === 'fieldCleared').length, 1);
  assert.equal(c.events.filter((e) => e.kind === 'closed' && e.field === 'f').length, 2);
  c.walk(0, 8); // back with nothing open: no event
  assert.equal(c.events.filter((e) => e.kind === 'fieldCleared').length, 1);
});
