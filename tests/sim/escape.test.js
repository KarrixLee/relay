import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import {createBoss, ESCAPE, ESCAPE_DELAY} from '../../src/sim/boss.js';
import {level} from '../../src/level4.js';

// Kill the core with three correctly routed cells, then run the escape clock.
function killed() {
  const boss = createBoss({...level.boss, strikeRadius: 0}, {stations: level.stations, event: () => {}, segmentBox: () => null});
  boss.reset();
  const origin = new Vector3(...level.boss.center);
  for (let guard = 0; boss.view().hp && guard < 120 * 120; guard++) {
    boss.step(1 / 120, new Vector3(0, 1, 9), [.3, .9, .3], []);
    const v = boss.view();
    if (v.phase === 'recharge') boss.impact({p: origin.clone(), transferred: v.outlet, entry: v.feed});
  }
  assert.equal(boss.view().phase, 'dead');
  return boss;
}

test('once the core dies the player has ESCAPE seconds to reach the lift', () => {
  const boss = killed(), step = safe => boss.step(1 / 120, new Vector3(0, 1, 0), [.3, .9, .3], [], safe);
  assert.equal(boss.view().escape, null, 'the explosion plays out first');
  for (let i = 0; i < 120 * ESCAPE_DELAY - 1; i++) step(false);
  assert.equal(boss.view().escape, null);
  step(false); step(false);
  assert.ok(Math.abs(boss.view().escape - ESCAPE) < .02, String(boss.view().escape));
  for (let i = 0; i < 120 * (ESCAPE - .5); i++) step(false);
  assert.ok(!boss.failed && Math.abs(boss.view().escape - .5) < .02);
  for (let i = 0; i < 120; i++) step(false);
  assert.ok(boss.failed && boss.view().collapsed && boss.view().escape === 0);
  boss.reset();
  assert.ok(!boss.failed && !boss.view().collapsed && boss.view().escape === null);
});

test('reaching the exit stops the clock', () => {
  const boss = killed();
  for (let i = 0; i < 120 * (ESCAPE_DELAY + 4); i++) boss.step(1 / 120, new Vector3(), [.3, .9, .3], [], false);
  for (let i = 0; i < 120 * 20; i++) boss.step(1 / 120, new Vector3(), [.3, .9, .3], [], true);
  assert.ok(!boss.failed && boss.view().escape > 5);
});
