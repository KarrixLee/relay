// The facility voice: intercom filter maths, and captions timed to the spoken clip.
import test from 'node:test';
import assert from 'node:assert/strict';
import {level} from '../../src/level.js';
import {createStory} from '../../src/story.js';
import {createVoice, shaperCurve, dropouts, PRESETS} from '../../src/audio/voice.js';

test('no Web Audio (Node): the voice is a silent no-op', () => {
  const v = createVoice(level);
  assert.equal(v.has('sp.01.welcome'), false);
  assert.equal(v.play('sp.01.welcome'), null);
  v.stop(); v.pause(true);
});

test('intercom: drive 0 is clean, driven curves soft-clip; dropouts are seeded and stay inside the line', () => {
  const clean = shaperCurve(0, 5);
  assert.deepEqual([...clean], [-1, -0.5, 0, 0.5, 1]);
  const hot = shaperCurve(6, 5);
  assert.ok(hot[3] > 0.9 && hot[4] === 1, 'pushed toward the rails');
  const a = dropouts(4, PRESETS['relay-lockdown'].dropouts, 99), b = dropouts(4, PRESETS['relay-lockdown'].dropouts, 99);
  assert.deepEqual(a, b, 'a line always breaks the same way');
  assert.ok(a.length >= 3 && a.every(([at, len]) => at >= 0.3 && at + len <= 4 - 0.3 + 0.14));
  assert.equal(dropouts(4, PRESETS['relay-spillway'].dropouts, 99).length, 0, 'the lab PA is clean');
  assert.ok(PRESETS['relay-lockdown'].lp < PRESETS['relay-breach'].lp && PRESETS['relay-breach'].lp < PRESETS['relay-spillway'].lp, 'narrower each chamber');
});

test('a voiced line keeps its caption up for the clip, an unvoiced one for reading time; pausing holds the voice', () => {
  const calls = [];
  const voice = { play: (id) => (calls.push(['play', id]), id === 'sp.01.welcome' ? 6 : null), stop: () => calls.push(['stop']), pause: (on) => calls.push(['pause', on]) };
  const story = createStory(level, {reduced: true, voice});
  const s = {player: {position: [0, 0, 0]}, lifts: {arrival: {phase: 'open'}}};
  const frame = {dt: 0.1, realDt: 0.1};
  let t = 0, shownAt = null, goneAt = null;
  for (; t < 12; t += 0.1) {
    story.update(s, frame, null, true);
    const playing = calls.filter((c) => c[0] === 'play').map((c) => c[1]);
    if (shownAt === null && playing.includes('sp.01.welcome')) shownAt = t;
    if (shownAt !== null && goneAt === null && calls.some((c) => c[0] === 'stop')) goneAt = t;
  }
  assert.ok(shownAt !== null, 'the welcome was voiced');
  assert.ok(Math.abs(goneAt - shownAt - 6.5) < 0.15, `held for the clip and a beat (${(goneAt - shownAt).toFixed(2)} s)`);
  story.update(s, frame, null, false);
  assert.deepEqual(calls.at(-1), ['pause', true], 'paused with the game');
});

test('spatial: ceiling speakers 7 m apart under every ceiling, and the nearest one is picked', async () => {
  const {level: breach} = await import('../../src/level2.js');
  const { speakersOf, nearest } = await import('../../src/audio/voice.js');
  const sp = speakersOf(breach);
  assert.ok(sp.length >= 8, `${sp.length} speakers`);
  const ceilings = breach.solids.filter((s) => s.surface === 'ceiling');
  for (const p of sp) assert.ok(ceilings.some((c) => Math.abs(p[1] - (c.min[1] - 0.15)) < 1e-9 && p[0] >= c.min[0] && p[0] <= c.max[0] && p[2] >= c.min[2] && p[2] <= c.max[2]), 'under a ceiling');
  const ear = [0, 1.6, 21.8]; // spawn, in the corridor
  const n = nearest(sp, ear);
  assert.ok(Math.hypot(n[0] - ear[0], n[2] - ear[2]) < 4 && n[1] < 4, 'the corridor speaker, not the hall');
});

test('a glitching line stutters before it starts and steps its pitch; a broken one dives and squeals', async () => {
  const {glitchPlan} = await import('../../src/audio/voice.js');
  assert.deepEqual(glitchPlan(2, 0, 1), {stutters: [], lead: 0, rates: []});
  const p = glitchPlan(2, 1, 7);
  assert.equal(p.stutters.length, 3);
  assert.ok(Math.abs(p.lead - 0.39) < 1e-9);
  assert.ok(p.rates.length >= 11 && p.rates.every(([, r]) => r >= 0.25 && r <= 1.9));
  assert.ok(p.rates.some(([, r]) => r < 0.7) || p.rates.some(([, r]) => r > 1.5), 'a broken line swings hard');
  assert.equal(p.rates.at(-1)[1], 0.25, 'and winds down at the end');
  assert.ok(glitchPlan(2, 0.3, 7).rates.every(([, r]) => r >= 0.96 && r <= 1.04), 'a mild glitch stays narrow');
  assert.deepEqual(glitchPlan(2, 1, 7), p, 'the same line always breaks the same way');
});
