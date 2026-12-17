import test from 'node:test';
import assert from 'node:assert/strict';
import {controls, fixture} from './rig.js';

// Documented in docs/physics.md: g 15, jump 5.4 m/s.
const G = 15, JUMP = 5.4, APEX = JUMP ** 2 / (2 * G), AIRTIME = 2 * JUMP / G, DT = 1 / 120;
const soles = s => s.player.position[1] - 0.9;

test('jump apex, airtime and landing speed match the documented values', () => {
  assert.ok(Math.abs(APEX - 0.972) < 1e-9 && Math.abs(AIRTIME - 0.72) < 1e-9);
  const c = controls();
  const floor = soles(c.tick({}, 10));
  let s = c.tick({jumpPressed: true}), top = 0, ticks = 1;
  while (!s.player.grounded) { top = Math.max(top, soles(s) - floor); s = c.tick({}); ticks++; }
  assert.ok(Math.abs(top - APEX) < 0.01, `apex ${top}`);
  assert.ok(Math.abs(ticks * DT - AIRTIME) <= 2 * DT, `airtime ${ticks * DT}`);
  assert.ok(top < 2 - 0.9, 'well short of the 2 m north deck');
  const land = s.events.find(e => e.kind === 'land');
  assert.ok(land && Math.abs(land.speed - JUMP) < 0.15, `land speed ${land?.speed}`);
  assert.equal(land.sourceId, 'player');
  assert.ok(Math.abs(land.position[1] - floor) < 1e-6, 'landing reported at the soles');
});

test('free fall: 7.5 m in 1 s, landing at 15 m/s', () => {
  const c = controls(fixture({spawn: [1, 7.5, 6]}));
  let s, ticks = 0;
  do { s = c.tick({}); ticks++; } while (!s.player.grounded);
  assert.ok(Math.abs(ticks - 120) <= 1, `fell for ${ticks} ticks`);
  const land = s.events.find(e => e.kind === 'land');
  assert.ok(Math.abs(land.speed - 15) < 0.15, `land speed ${land.speed}`);
  const w = controls();
  w.walk(-1, 7);
  assert.equal(w.events.filter(e => e.kind === 'land').length, 0, 'no land events while walking');
});

test('holding jump never double-jumps', () => {
  const c = controls();
  let prev = c.tick({}), top = soles(prev), base = top;
  for (let i = 0; i < 360; i++) {
    const s = c.tick({jumpPressed: true});
    if (s.player.velocity[1] > 0 && s.player.velocity[1] > prev.player.velocity[1] + 1e-9)
      assert.ok(prev.player.grounded, `boost while airborne at tick ${s.tick}`);
    top = Math.max(top, soles(s));
    prev = s;
  }
  assert.ok(top - base < APEX + 0.01);
});

test('a running jump from the south edge cannot clear the trench', () => {
  const c = controls(fixture({spawn: [4, 0, 6]}));
  let s;
  do s = c.tick({moveZ: 1}); while (s.player.position[2] > 2.35);
  c.tick({moveZ: 1, jumpPressed: true});
  let farthest = Infinity;
  for (let i = 0; i < 360 && !c.events.some(e => e.kind === 'fall'); i++) {
    s = c.tick({moveZ: 1});
    farthest = Math.min(farthest, s.player.position[2]);
    assert.ok(!(s.player.grounded && s.player.position[1] > 1), 'landed on the north deck');
  }
  assert.ok(c.events.some(e => e.kind === 'fall'), 'fell into the trench');
  assert.ok(farthest > -4 + 0.3, `reached z ${farthest}`);
});
