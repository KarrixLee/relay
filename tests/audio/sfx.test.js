import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ON, loops, createSfx } from '../../src/audio/sfx.js';

const ids = new Set(JSON.parse(readFileSync(new URL('../../game/assets/relay/sfx/manifest.json', import.meta.url))));
test('every event sound and loop is a real clip', () => {
  const samples = [{}, { field: 1 }, { accepted: true }, { state: 'preparing' }, { state: 'dispensing' }, { cause: 'water' }, { phase: 'open' }, { phase: 'closing' }, { phase: 'departing' }, { phase: 'fire' }, { phase: 'recharge' }, { phase: 'aim' }, { remaining: 1 }, { hp: 1 }, { speed: 5 }];
  for (const [kind, v] of Object.entries(ON)) for (const e of samples) { const id = typeof v === 'function' ? v(e) : v; if (id) assert.ok(ids.has(id), `${kind} → ${id}`); }
  const all = loops({ id: 'relay-overload' }, { boss: { hp: 2, phase: 'aim', escape: 3 }, held: true, lifts: { arrival: { phase: 'arriving' } } });
  for (const id of Object.keys(all)) assert.ok(ids.has(id), id);
  assert.deepEqual(Object.keys(loops({ id: 'relay-breach' }, {})), ['amb_hull']);
});
test('no Web Audio (Node): effects are a silent no-op', () => {
  const s = createSfx({ id: 'relay-spillway' });
  s.update({}, {}); s.pause(true);
});
import { edges } from '../../src/audio/sfx.js';
test('state changes ring once: power, door, link, core death, a thrown cell', () => {
  const lv = { id: 'relay-overload' };
  const a = { tick: 1, powered: false, doorFraction: 0, slots: [{}, null], held: true, boss: { phase: 'idle', hp: 1, strikes: [] } };
  const s = { tick: 2, powered: true, doorFraction: 0.1, slots: [{}, {}], held: false, cell: { position: [0, 1, 0], velocity: [6, 0, 0] }, boss: { phase: 'dead', hp: 0, strikes: [] } };
  const ids = edges(lv, a, s).map((x) => x[0]);
  for (const id of ['powered', 'exit_door', 'portal_link', 'cell_throw', 'dome_shatter', 'secondary_blast']) assert.ok(ids.includes(id), id);
  for (const [id] of edges(lv, a, s)) assert.ok(ids.includes(id) && ids.length < 12);
  assert.deepEqual(edges(lv, s, s), []); // nothing changed, nothing plays
  assert.deepEqual(edges(lv, {}, s), []); // the first frame is not a change
});
test('every sound in the list is used somewhere', async () => {
  const src = readFileSync(new URL('../../src/audio/sfx.js', import.meta.url), 'utf8');
  const unused = [...ids].filter((id) => !src.includes(`'${id}'`) && !src.includes(`out.${id} `) && !['amb_lab', 'amb_hull', 'amb_security', 'amb_reactor'].includes(id));
  assert.deepEqual(unused, []);
});
