// The facility voice: Spillway's lines play in tutorial order on a full run, and the exit ride crashes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {level} from '../../src/level.js';
import {level as breach} from '../../src/level2.js';
import {level as overload} from '../../src/level4.js';
import {STORY, createStory} from '../../src/story.js';
import {controls} from '../sim/rig.js';

const host = id => level.hosts.find(h => h.id === id).center;

test('every line has a unique, stable id and short text', () => {
  const ids = Object.values(STORY).flatMap(d => [...d.lines, ...(d.barks ?? []), ...(d.crashLines ?? [])].map(l => l.id));
  assert.equal(new Set(ids).size, ids.length);
  for (const d of Object.values(STORY)) for (const l of [...d.lines, ...(d.barks ?? []), ...(d.crashLines ?? [])]) {
    assert.ok(l.text.length <= 80, l.id);
    assert.doesNotMatch(l.text, /portal 2|aperture|glados|cake/i);
  }
  // chamber 1 never says what the place really is; the reveal belongs to chamber 2
  for (const l of STORY['relay-spillway'].lines) assert.doesNotMatch(l.text, /hull|ship|orbit|space|vacuum/i, l.id);
  assert.ok(STORY[breach.id].lines.some(l => /hull/i.test(l.text)));
});

test('a full Spillway run reads every tutorial line, in order', () => {
  const c = controls(level), story = createStory(level, {reduced: true});
  const frame = {dt: 1 / 120, realDt: 1 / 120};
  c.watch(s => story.update(s, frame, null, true));
  c.tick({}, 120 * 6);
  c.walk(6.5, 7);
  c.tick({}, 120 * 5);
  c.aim(host('P1'), {fireSlot: 0});
  c.tick({}, 120 * 4);
  c.aim(host('P2'), {fireSlot: 1});
  c.tick({}, 120 * 4);
  c.walk(10.5, 8); c.walk(12.4, 8);
  c.tick({}, 120 * 8);
  c.walk(4, 3.3); c.walk(-1.5, 3.3); c.tick({}, 120 * 5);
  c.walk(-2.2, 7.4);
  c.aim(level.button.position, {usePressed: true});
  c.tick({}, 120 * 5);
  c.aim(host('A'), {fireSlot: 0}); c.aim(host('B'), {fireSlot: 1});
  c.tick({}, 120 * 4);
  c.walk(-4, 6.4);
  c.aim(c.sim.snapshot().cell.position, {usePressed: true});
  c.walk(-6, 6); c.walk(-8.4, 6);
  c.tick({}, 120 * 8);
  c.walk(-0.6, -6.5); c.aim([-2, 3.62, -6.5]); c.tick({}, 60); c.tick({usePressed: true});
  c.tick({}, 120 * 8);
  c.walk(-0.6, -8); c.walk(-5, -8); // round the cell on the pad: it is solid
  assert.ok(c.walk(-5, -12).won);
  c.tick({}, 120 * 4);
  // in order; a line overtaken by the run may be skipped (a fast player never hears a backlog)
  const want = STORY[level.id].lines.map(l => l.id), at = story.played.map(id => want.indexOf(id));
  assert.ok(at.every((i, k) => i >= 0 && (k === 0 || i > at[k - 1])), story.played.join());
  for (const id of ['sp.01.welcome', 'sp.03.panels', 'sp.06.through', 'sp.08.bay', 'sp.10.carry', 'sp.11.rumble', 'sp.13.exit', 'sp.15.done'])
    assert.ok(story.played.includes(id), id);
});

test('the exit ride crashes: jolt, blackout under a slow red pulse, then the fade may start', () => {
  const light = {intensity: 4, color: {setRGB(r, g, b) { this.rgb = [r, g, b]; }}};
  const hud = {classList: {set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }}};
  const story = createStory(level, {lifts: {light}, hud});
  const cam = {position: {x: 0, y: 0, z: 0}, rotateZ() {}};
  const ride = phase => ({won: true, powered: true, slots: [null, null], lifts: {exit: {phase}}, player: {position: [-5, 3, -12]}});
  let out = story.update(ride('closing'), {dt: 0.05, realDt: 0.05}, cam, true);
  assert.equal(out.exposure < 1, true);
  for (let i = 0; i < 18; i++) out = story.update(ride('departing'), {dt: 0.05, realDt: 0.05}, cam, true);
  assert.ok(story.crashing && hud.classList.set.has('crash'));
  assert.ok(out.shake > 0.02, 'impact jolt');
  let pulses = 0, last = 0;
  for (let i = 0; i < 100; i++) {
    out = story.update(ride('gone'), {dt: 0, realDt: 0.05}, cam, false);
    if (light.intensity > 6 && last <= 6) pulses++;
    last = light.intensity;
    assert.ok(out.exposure <= 0.9);
  }
  assert.deepEqual(light.color.rgb, [1, 0.08, 0.04]);
  assert.ok(pulses >= 2 && pulses <= 4, `${pulses} red pulses in 5 s (photosensitivity: at most 3 flashes a second)`);
  assert.ok(story.played.includes('sp.c1.impact') && story.played.includes('sp.c3.calm'));
  assert.equal(story.crashLeft, 0);
});

test('Breach boarding replaces any queued tutorial advice with the descent line', () => {
  const story = createStory(breach, {reduced: true});
  const s = {player: {position: [0, 3.1, -22.5]}, powered: true, won: false};
  story.update(s, {dt: 2}, null, true);
  s.won = true;
  for (let i = 0; i < 60; i++) story.update(s, {dt: 0.1}, null, true);
  assert.deepEqual(story.played, ['br.01.restore', 'br.08.done']);
});

test('Overload: the core escalates with each hit, cuts in on a hit, and mocks a death', () => {
  const story = createStory(overload, {reduced: true});
  const s = {lifts: {arrival: {phase: 'open'}}, boss: {phase: 'idle', hp: 3, scorch: 0}, won: false};
  const run = (secs, events = []) => { story.update(s, {dt: 0.1, events}, null, true); for (let t = 0.1; t < secs; t += 0.1) story.update(s, {dt: 0.1}, null, true); };
  run(30);
  s.boss.phase = 'aim'; run(0.1);
  assert.equal(story.played.at(-1), 'ov.03.start', 'the fight line cuts in');
  run(8);
  s.boss.phase = 'recharge'; run(8);
  run(8, [{kind: 'shocked', by: 'boss'}]);
  s.boss = {phase: 'hit', hp: 2}; run(0.1);
  assert.equal(story.played.at(-1), 'ov.04.hit1', 'a hit interrupts whatever was playing');
  run(8); s.boss.phase = 'aim'; run(8);
  s.boss = {phase: 'hit', hp: 1}; s.reinforce = {phase: 'warning'}; run(1); s.reinforce.phase = 'out'; run(7); s.boss.phase = 'aim'; run(8); run(8);
  s.boss = {phase: 'dead', hp: 0, escape: null}; run(8);
  assert.ok(!story.played.some(id => id.startsWith('ov.e')), 'no failure lines before the escape starts');
  // the escape: each failing line cuts in on its second
  for (let e = 10; e > 0.5; e -= 0.1) { s.boss.escape = e; run(0.1); }
  const escape = story.played.filter(id => id.startsWith('ov.e'));
  assert.deepEqual(escape, ['ov.e1.fail', 'ov.e2.restart', 'ov.e3.lift', 'ov.e4.bye']);
  s.won = true; run(8);
  for (const id of ['ov.01.arrive', 'ov.02.room', 'ov.b1.hint', 'ov.b4.died', 'ov.b2.file', 'ov.05.hit2', 'ov.b9.security', 'ov.b3.why', 'ov.06.dead', 'ov.07.rate', 'ov.e1.fail', 'ov.08.star'])
    assert.ok(story.played.includes(id), id + ' in ' + story.played.join());
  const main = STORY[overload.id].lines.map(l => l.id), at = story.played.filter(id => main.includes(id)).map(id => main.indexOf(id));
  assert.deepEqual(at, [...at].sort((a, b) => a - b), 'main lines in order');
});
