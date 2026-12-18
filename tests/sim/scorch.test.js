import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import {createBoss, SCORCH} from '../../src/sim/boss.js';
import {level} from '../../src/level4.js';

test("a brush with the core's beam slows the player, who recovers; staying in it kills, reported as the beam", () => {
  let inBeam = false;
  const boss = createBoss({...level.boss, strikeRadius: 0}, {
    stations: level.stations, event: () => {}, segmentBox: () => (inBeam ? [.5] : null),
  });
  const step = dt => boss.step(dt, new Vector3(0, 1, 9), [.3, .9, .3], []);
  boss.reset();
  while (boss.view().phase !== 'fire') step(1 / 120);
  assert.equal(boss.slow(), 1);
  inBeam = true;
  for (let i = 0; i < 12; i++) assert.equal(step(1 / 120), false); // a 0.1 s brush is survivable
  inBeam = false;
  assert.ok(Math.abs(boss.slow() - (1 - SCORCH.slow)) < .01, String(boss.slow()));
  assert.ok(boss.view().scorch > .99);
  for (let i = 0; i < 60; i++) step(1 / 120);
  assert.ok(boss.slow() > 1 - SCORCH.slow && boss.slow() < 1, 'recovering');
  for (let i = 0; i < 120 * SCORCH.fade; i++) step(1 / 120);
  assert.equal(boss.slow(), 1);
  while (boss.view().phase === 'fire') step(1 / 120);
  while (boss.view().phase !== 'fire') step(1 / 120);
  inBeam = true;
  let killed = false;
  for (let i = 0; i < 120 && !killed; i++) killed = step(1 / 120);
  assert.equal(killed, 'beam');
});
