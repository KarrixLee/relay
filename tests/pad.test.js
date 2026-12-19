import test from 'node:test';
import assert from 'node:assert/strict';
import { createPad, menuStep, padWords, stick } from '../src/pad.js';
import { HAPTICS, createHaptics, rumbleFor, steadyRumble } from '../src/haptics.js';

const pad = (on = {}, axes = [0, 0, 0, 0], extra = {}) => ({ connected: true, mapping: 'standard', index: 0, axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: !!on[i], value: +(on[i] ?? 0) })), ...extra });

test('sticks: a resting stick stays still, a full push reaches 1, up walks forward', () => {
  assert.deepEqual(stick(0.1, -0.1), [0, 0]);
  assert.ok(Math.abs(Math.hypot(...stick(0.8, -0.8)) - 1) < 1e-9);
  const read = createPad();
  const out = read([pad({}, [0, -1, 1, -1])], 0);
  assert.ok(out.move[1] > 0.99 && out.look[0] < 0 && out.look[1] > 0, 'forward, turning right, looking up');
  const gentle = createPad()([pad({}, [0, 0, 0.5, 0])], 0).look[0], full = createPad()([pad({}, [0, 0, 1, 0])], 0).look[0];
  assert.ok(gentle / full < 0.2, 'a gentle push aims finely');
});

test('triggers fire teal and amber once per pull, and other pads are ignored', () => {
  const read = createPad();
  read([pad()], 0);
  assert.deepEqual(read([pad({ 7: 0.6 })], 1).play, ['KeyQ']);
  assert.deepEqual(read([pad({ 7: 0.3 })], 2).play, [], 'easing off is not a new pull');
  assert.deepEqual(read([pad({ 7: 1 })], 3).play, []);
  read([pad()], 4);
  assert.deepEqual(read([pad({ 6: 1 })], 5).play, ['KeyF']);
  assert.equal(createPad()([pad({ 0: 1 }, undefined, { mapping: '' }), null], 0).pad, null);
});

test('the press that closes a menu is not also a jump', () => {
  const read = createPad();
  read([pad()], 0);
  assert.deepEqual(read([pad({ 0: 1 })], 1).menu, ['pick']);
  assert.deepEqual(read([pad({ 0: 1 })], 2).play, []);
  assert.deepEqual(read([pad({ 13: 1 })], 3).menu, ['down']);
  assert.deepEqual(read([pad({ 13: 1 })], 100).menu, [], 'waits before repeating');
  assert.deepEqual(read([pad({ 13: 1 })], 500).menu, ['down']);
});

test('menus wrap round', () => {
  assert.equal(menuStep(['a', 'b', 'c'], 'c', 'down'), 'a');
  assert.equal(menuStep(['a', 'b', 'c'], 'a', 'up'), 'c');
  assert.equal(menuStep(['a', 'b'], null, 'down'), 'a');
});

test('prompts name the button, never the key', () => {
  for (const t of ['Pick up the cell (E) and walk through the panel.', 'Press E now to throw through the portal!', 'Throw it at the robot with E.',
    'Throw it down (E while moving), or set it down gently looking at the floor.', 'Click or press R to retry', 'Press R to replay', 'Click to enter',
    'Left-click the glowing wall at eye level.', 'Fire portals at both white panels (left and right click).']) {
    assert.ok(!/\bE\b|\bR\b|[Cc]lick/.test(padWords(t)), padWords(t));
  }
});

test('rumble: each portal has its own side, failure stutters, big falls outweigh hops', () => {
  const shot = (slot, result = 'placed') => rumbleFor({ kind: 'shot', slot, result });
  assert.ok(shot(0)[0] > shot(0)[1] && shot(1)[1] > shot(1)[0]);
  assert.ok(shot(0, 'rejected')[3] > 0);
  const land = (speed) => rumbleFor({ kind: 'land', speed });
  assert.equal(land(2), null);
  assert.ok(land(5.4)[0] < 0.25 && land(12)[0] > 0.5 && land(18)[0] === 1 && land(12)[2] > land(5.4)[2]);
  assert.equal(rumbleFor({ kind: 'transfer', sourceId: 'cell' }), null);
  assert.ok(rumbleFor({ kind: 'transfer', sourceId: 'player' }));
  const strike = (x) => rumbleFor({ kind: 'bossStrike', position: [x, 0, 0] }, [0, 0, 0]);
  assert.ok(strike(2)[0] > strike(15)[0]);
  assert.equal(strike(60), null);
  for (const [kind, f] of Object.entries(HAPTICS)) {
    const fx = f({ result: 'placed', sourceId: 'player', speed: 10, coat: 'bounce', phase: 'open', hp: 1, remaining: 1 });
    assert.ok(fx[0] >= 0 && fx[0] <= 1 && fx[1] >= 0 && fx[1] <= 1 && fx[2] <= 1600, kind);
  }
});

test('the mixer plays the strongest, keeps a steady buzz going, then stops the motors', () => {
  const sent = [], target = { vibrationActuator: { playEffect: (_, o) => { sent.push(o); return Promise.resolve(); } } };
  const h = createHaptics();
  h.add([0.4, 0.1, 200], 0); h.add([0.2, 0.9, 100], 0);
  h.update(target, 0);
  assert.deepEqual([sent[0].strongMagnitude, sent[0].weakMagnitude], [0.4, 0.9]);
  h.update(target, 250);
  assert.deepEqual([sent.at(-1).strongMagnitude, sent.at(-1).weakMagnitude], [0, 0]);
  const quiet = sent.length;
  h.update(target, 400); h.update(target, 800);
  assert.equal(sent.length, quiet, 'silence sends nothing');
  for (let t = 1000; t < 2000; t += 16) h.update(target, t, steadyRumble({ shock: 0.6 }));
  assert.ok(sent.length - quiet > 8 && sent.length - quiet < 15, 'refreshed, not sent every frame');
  h.stop(target);
  assert.equal(sent.at(-1).strongMagnitude, 0);
  h.add([1, 1, 100], 3000);
  assert.doesNotThrow(() => h.update({}, 3000), 'a pad with no rumble');
});
