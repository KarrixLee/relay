import test from 'node:test';
import assert from 'node:assert/strict';
import {level} from '../../src/level2.js';
import {LIFT, runOver} from '../../src/sim/lift.js';
import {controls} from './rig.js';
import {solveBreach} from './breach-route.js';

test('Breach rides up, solves the puzzle, rides down before advancing, and resets', () => {
  const c = controls(level, {arrival: true});
  const start = c.sim.snapshot();
  assert.equal(start.lifts.arrival.phase, 'arriving');
  assert.equal(start.lifts.arrival.offset, -LIFT.depth);
  const landed = c.tick({}, Math.ceil(LIFT.arrive * 120) + 1);
  assert.equal(landed.lifts.arrival.phase, 'open');
  assert.equal(landed.lifts.arrival.offset, 0);
  assert.equal(landed.lifts.arrival.doors, 1);

  const boarded = solveBreach(c);
  assert.equal(boarded.lifts.exit.phase, 'closing');
  assert.equal(runOver(boarded), false);
  const moving = c.tick({}, Math.ceil((LIFT.close + LIFT.hold + LIFT.descend / 2) * 120));
  assert.equal(moving.lifts.exit.phase, 'departing');
  assert.ok(moving.player.position[1] < boarded.player.position[1]);
  assert.equal(runOver(moving), false);
  const end = c.tick({}, Math.ceil(LIFT.descend * 60) + 1);
  assert.equal(end.lifts.exit.phase, 'gone');
  assert.equal(runOver(end), true);
  assert.ok(Math.abs(end.player.position[1] - boarded.player.position[1] + LIFT.depth) < 1e-6);
  assert.deepEqual(c.events.filter(e => e.kind === 'lift' && e.sourceId === level.lifts.exit.id)
    .map(e => e.phase), ['closing', 'departing', 'gone']);

  const reset = c.tick({resetPressed: true});
  assert.equal(reset.won, false);
  assert.equal(reset.lifts.exit.phase, 'open');
  assert.equal(reset.lifts.arrival.phase, 'arriving');
  assert.equal(reset.doorFraction, 0);
});
