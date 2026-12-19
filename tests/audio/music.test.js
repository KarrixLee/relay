import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pick, createMusic } from '../../src/audio/music.js';

const sp = { id: 'relay-spillway' }, ov = { id: 'relay-overload', boss: {} };
test('music follows the moment: stage track, lift muzak, quiet crash, fight, escape, ending', () => {
  assert.equal(pick(sp, {}), 'spillway');
  assert.equal(pick(sp, { lifts: { arrival: { phase: 'arriving' } } }), 'lift');
  assert.equal(pick(sp, { lifts: { exit: { phase: 'departing' } } }), null); // the crash plays in silence
  assert.equal(pick({ id: 'relay-breach' }, { lifts: { exit: { phase: 'departing' } } }), 'lift');
  assert.equal(pick(ov, { boss: { phase: 'idle', hp: 3 } }), 'menu');
  assert.equal(pick(ov, { boss: { phase: 'aim', hp: 2 } }), 'boss');
  assert.equal(pick(ov, { boss: { phase: 'dead', hp: 0, escape: null } }), null);
  assert.equal(pick(ov, { boss: { phase: 'dead', hp: 0, escape: 6 } }), 'escape');
  assert.equal(pick(ov, { won: true, boss: { phase: 'dead', hp: 0, escape: 3 } }), 'ending');
});
test('no Web Audio (Node): music is a silent no-op', () => {
  const m = createMusic(sp);
  m.update({}); m.pause(true);
});
