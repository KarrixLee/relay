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
