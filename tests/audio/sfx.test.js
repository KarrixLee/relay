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
  const unused = [...ids].filter((id) => !src.includes(`'${id}'`) && !src.includes(`out.${id} `) && !src.includes(`.${id} =`) && !['amb_lab', 'amb_hull', 'amb_security', 'amb_reactor'].includes(id));
  assert.deepEqual(unused, []);
});
import { sourceOf } from '../../src/audio/sfx.js';
test('a hum sits at the nearest point of its source; room sounds are everywhere', () => {
  const lv = { pourers: [{ position: [6, 4, 8] }, { position: [-6, 4, -16] }], fields: [{ min: [-2, 0, 50], max: [2, 4, 51] }] };
  assert.deepEqual(sourceOf('gel_pour', lv, {}, [-5, 1, -10]), [-6, 4, -16]);
  assert.deepEqual(sourceOf('beam', lv, { beams: [{ from: [0, 1, 0], to: [10, 1, 0] }] }, [4, 1, 3]), [4, 1, 0]);
  assert.deepEqual(sourceOf('field_hum', lv, {}, [5, 1, 40]), [2, 1, 50]);
  assert.equal(sourceOf('amb_hull', lv, {}, [0, 0, 0]), null);
  assert.equal(sourceOf('beam', lv, { beams: [] }, [0, 0, 0]), null);
});

test('every bus reaches the speakers (a fake Web Audio graph)', async () => {
  const made = [];
  class Node { constructor() { this.to = []; made.push(this); } connect(n) { this.to.push(n); return n; } }
  class Param { setTargetAtTime() {} setValueAtTime() {} }
  class Gain extends Node { constructor(c, o) { super(); this.gain = new Param(); } }
  const dest = new Node();
  const saved = { ...globalThis };
  Object.assign(globalThis, {
    AudioContext: class { constructor() { this.destination = dest; this.currentTime = 0; this.state = 'running'; this.listener = {}; } resume() {} },
    GainNode: Gain, DynamicsCompressorNode: Node, PannerNode: Node, AudioBufferSourceNode: Node,
    fetch: async () => ({ json: async () => [] }), addEventListener: () => {},
  });
  try {
    createSfx({ id: 'relay-breach' });
    const reaches = (n, seen = new Set()) => n === dest || (!seen.has(n) && (seen.add(n), n.to.some((m) => reaches(m, seen))));
    const gains = made.filter((n) => n instanceof Gain);
    assert.ok(gains.length >= 3);
    for (const g of gains) assert.ok(reaches(g), 'a bus is cut off from the speakers');
  } finally { for (const k of ['AudioContext', 'GainNode', 'DynamicsCompressorNode', 'PannerNode', 'AudioBufferSourceNode', 'fetch', 'addEventListener']) globalThis[k] = saved[k]; }
});
