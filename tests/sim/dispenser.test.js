import test from 'node:test';
import assert from 'node:assert/strict';
import {level} from '../fixtures/spillway-box.js';
import {controls, fixture} from './rig.js';

const DT = 1 / 120;
const ORDER = ['destroying', 'preparing', 'dispensing', 'releasing', 'cooldown', 'ready'];
const button = level.button.position;
const atButton = (extra = {}) => controls(fixture({spawn: [-1.6, 0, 8], ...extra}));
const press = c => c.aim(button, {usePressed: true});
const of = (s, kind) => s.events.filter(e => e.kind === kind);
function until(c, done, max = 900, input = {}) {
  for (let i = 0; i < max; i++) { const s = c.tick(input); if (done(s)) return s; }
  assert.fail('condition not reached');
}
const ready = s => s.dispenser.state === 'ready';
const states = c => c.events.filter(e => e.kind === 'dispenser').map(e => e.state);

test('button replaces the cube through the full sequence with the documented timing', () => {
  const c = atButton();
  const pressed = press(c);
  assert.deepEqual(of(pressed, 'button').map(e => e.accepted), [true]);
  const gone = of(pressed, 'dissolve')[0];
  assert.equal(gone.reason, 'replace');
  assert.deepEqual(gone.position, level.cell.position);
  assert.equal(of(pressed, 'lost').length, 0);
  assert.equal(pressed.cell, null);
  const entered = {destroying: pressed.tick};
  let released = 0, lastVy = Infinity;
  c.watch(s => {
    for (const e of of(s, 'dispenser')) entered[e.state] = s.tick;
    if (s.cell?.phase === 'tube') {
      assert.deepEqual(s.cell.quaternion, [0, 0, 0, 1], 'upright, no yaw in the tube');
      assert.ok(s.cell.position[0] === -1 && s.cell.position[2] === 4.5, 'on the tube axis');
      const y = s.cell.position[1];
      assert.ok(y <= 7.91 + 1e-9 && y >= 3.35 - 1e-9, `tube height ${y}`);
      if (s.dispenser.state === 'dispensing' && s.dispenser.elapsed === 0) assert.ok(Math.abs(y - 7.91) < 1e-9, 'starts in the cradle');
      if (s.dispenser.state === 'releasing') assert.ok(Math.abs(y - 3.35) < 1e-9, 'rests above the slats');
    }
    if (s.dispenser.state === 'dispensing') assert.equal(s.cell.phase, 'tube');
    if (of(s, 'release').length) {
      assert.ok(s.dispenser.hatch >= .8 - 1e-9 && s.dispenser.hatch < 1, `released at hatch ${s.dispenser.hatch}`);
      released = s.tick;
    }
    // falls clean out of the tube base: speed only grows until the deck
    if (of(s, 'cellImpact').length) {
      if (released) assert.ok(s.cell.position[1] < .31, `first impact at ${s.cell.position[1]}, not the deck`);
      released = 0;
    }
    if (released && s.tick > released + 1) {
      assert.ok(s.cell.velocity[1] < lastVy, `snagged at tick ${s.tick}`);
      lastVy = s.cell.velocity[1];
    }
    if (s.dispenser.state === 'cooldown' && s.dispenser.elapsed === 0) assert.ok(s.dispenser.hatch > .99, 'hatch fully open');
    if (['destroying', 'preparing'].includes(s.dispenser.state)) assert.equal(s.cell, null, 'no invisible collider');
  });
  const done = until(c, ready);
  assert.deepEqual(states(c), ORDER);
  const span = (a, b) => (entered[b] - entered[a]) * DT;
  assert.ok(Math.abs(span('destroying', 'preparing') - .55) <= DT);
  assert.ok(Math.abs(span('preparing', 'dispensing') - .55) <= DT);
  assert.ok(Math.abs(span('dispensing', 'releasing') - .65) <= DT);
  assert.ok(Math.abs(span('cooldown', 'ready') - .6) <= DT);
  const release = c.events.filter(e => e.kind === 'release');
  assert.equal(release.length, 1);
  assert.deepEqual(release[0].position, level.dispenser.position);
  assert.equal(done.dispenser.hatch, 0);
  const s = c.tick({}, 120);
  assert.equal(s.cell.phase, 'free');
  assert.ok(Math.abs(s.cell.position[0] + 1) < 1e-9 && Math.abs(s.cell.position[2] - 4.5) < 1e-9);
  assert.ok(Math.abs(s.cell.position[1] - .3) < 1e-6 && s.cell.grounded);
  assert.ok(c.events.some(e => e.kind === 'cellImpact'), 'landing impact reported');
});

test('presses outside READY are denied without queueing; rapid presses start one sequence', () => {
  const c = atButton();
  press(c);
  until(c, s => ready(s) || (press(c), false));
  const presses = c.events.filter(e => e.kind === 'button');
  assert.ok(presses.length > 100);
  assert.equal(presses.filter(e => e.accepted).length, 1);
  assert.equal(c.events.filter(e => e.kind === 'dissolve').length, 1);
  const before = c.events.length;
  c.tick({}, 240);
  assert.equal(c.events.slice(before).filter(e => e.kind === 'dispenser').length, 0, 'nothing queued');
  assert.equal(of(press(c), 'button')[0].accepted, true, 'accepted again once READY');
});

test('request while holding releases and dissolves the held cube', () => {
  const c = atButton({cell: [-1.6, 0.3, 6.2]});
  c.tick({});
  assert.ok(c.aim([-1.6, 0.3, 6.2], {usePressed: true}).held);
  c.tick({}, 30);
  const s = press(c);
  assert.equal(of(s, 'button')[0].accepted, true);
  assert.equal(s.held, false);
  assert.equal(s.cell, null);
  assert.equal(of(s, 'dissolve')[0].reason, 'replace');
  until(c, ready);
  assert.equal(c.tick({}, 120).cell.phase, 'free');
});

test('request while the cube powers the exit unpowers the pad and closes the door', () => {
  const c = atButton({cell: [-2, 2.3, -6.5]});
  const lit = c.tick({}, 200);
  assert.ok(lit.powered && lit.doorFraction === 1);
  const s = press(c);
  assert.equal(of(s, 'button')[0].accepted, true);
  assert.ok(of(s, 'unpowered').length === 1 && !s.powered);
  assert.equal(c.tick({}, 20).doorFraction, .5);
  const closed = c.tick({}, 21);
  assert.equal(closed.doorFraction, 0);
  assert.equal(closed.doorTurn, 1);
  assert.equal(c.tick({}, 22).doorTurn, .5);
  assert.equal(c.tick({}, 18).doorTurn, 0);
  until(c, ready);
  const fresh = c.tick({}, 120);
  assert.ok(Math.abs(fresh.cell.position[2] - 4.5) < 1e-9 && !fresh.powered);
});

test('a cube dropped into the water dissolves and is redelivered without a press', () => {
  const c = controls();
  c.walk(-1, 5.8);
  assert.ok(c.aim(level.cell.position, {usePressed: true}).held);
  c.walk(-1, 2.6);
  c.tick({usePressed: true});
  const s = until(c, x => x.cell === null);
  assert.equal(of(s, 'dissolve')[0].reason, 'water');
  assert.equal(of(s, 'lost').length, 1, 'HUD lost event kept');
  assert.equal(s.dispenser.state, 'destroying');
  until(c, ready);
  assert.deepEqual(states(c), ORDER);
  assert.equal(c.events.filter(e => e.kind === 'button').length, 0);
  assert.ok(Math.abs(c.tick({}, 120).cell.position[1] - .3) < 1e-6);
});

test('a cube falling through C and out of B into the trench dissolves', () => {
  const c = controls(fixture({cell: [4, 8.5, 5]}));
  c.aim(level.hosts[1].center, {fireSlot: 0});
  c.aim(level.hosts[2].center, {fireSlot: 1});
  const s = until(c, x => x.cell === null, 600);
  assert.ok(c.events.some(e => e.kind === 'transfer' && e.sourceId === 'cell'));
  assert.equal(of(s, 'dissolve')[0].reason, 'water');
  until(c, ready);
});

test('a cube outside the room bounds is lost', () => {
  // the observation booth roof is the highest solid; push the seed above every solid
  const c = controls(fixture({cell: [0, 9.8, 6]}));
  const s = c.tick({});
  assert.equal(of(s, 'dissolve')[0].reason, 'lost');
  assert.equal(of(s, 'lost').length, 1);
});

test('the cube waits in the tube while the player stands beneath the hatch', () => {
  const c = atButton();
  const playerBox = s => s.player.position.map((x, i) => [x - [.3, .9, .3][i], x + [.3, .9, .3][i]]);
  c.watch(s => {
    if (s.cell?.phase !== 'free') return;
    const p = playerBox(s);
    const apart = s.cell.position.some((x, i) => x + .31 <= p[i][0] || x - .31 >= p[i][1]);
    assert.ok(apart, `cell overlaps player at tick ${s.tick}`);
  });
  press(c);
  c.walk(-1, 4.5);
  until(c, s => s.dispenser.state === 'releasing');
  const waiting = c.tick({}, 120);
  assert.equal(waiting.dispenser.blocked, true);
  assert.equal(waiting.dispenser.hatch, 0);
  assert.equal(waiting.cell.phase, 'tube');
  assert.equal(c.events.filter(e => e.kind === 'release').length, 0);
  c.walk(-1, 7.5);
  until(c, ready);
  assert.equal(c.events.filter(e => e.kind === 'release').length, 1);
});

for (const phase of ['destroying', 'dispensing']) test(`reset during ${phase} restores READY with the seed cube`, () => {
  const c = atButton();
  press(c);
  until(c, s => s.dispenser.state === phase);
  c.tick({}, 10);
  const s = c.tick({resetPressed: true});
  assert.deepEqual(s.dispenser, {state: 'ready', elapsed: 0, hatch: 0, blocked: false});
  assert.deepEqual(s.cell.position, level.cell.position);
  assert.equal(s.cell.phase, 'free');
  assert.equal(s.held, false);
  const after = c.tick({}, 200);
  assert.equal(after.dispenser.state, 'ready');
  assert.ok(Math.abs(after.cell.position[1] - .3) < 1e-6);
});

test('30 replacement cycles: one cube, no stale colliders, bounded events', () => {
  const c = atButton();
  const solids = c.sim.colliders().solids;
  let worstEvents = 0;
  c.watch(s => {
    const {solids: n, blockers} = c.sim.colliders();
    assert.equal(n, solids);
    assert.equal(blockers.includes('cell'), s.cell?.phase === 'free', `stale cell blocker at tick ${s.tick}`);
    assert.equal(blockers.length, s.cell?.phase === 'free' ? 3 : 2);
    worstEvents = Math.max(worstEvents, s.events.length);
  });
  for (let i = 0; i < 30; i++) {
    assert.equal(of(press(c), 'button')[0].accepted, true, `cycle ${i}`);
    until(c, ready);
    c.tick({}, 60);
  }
  assert.ok(worstEvents <= 6, `events per step ${worstEvents}`);
  assert.equal(c.events.filter(e => e.kind === 'dissolve').length, 30);
  assert.equal(c.events.filter(e => e.kind === 'release').length, 30);
  const s = c.tick({});
  assert.equal(s.cell.phase, 'free');
  assert.ok(Math.abs(s.cell.position[1] - .3) < 1e-6);
});

for (const phase of ['stocked','dispensing','releasing']) test('death during '+phase+' preserves the cube already in the tube', () => {
  const hazard = {id:'hazard.water',kind:'hazard',min:[50,0,50],max:[51,2,51]};
  const c = controls({...fixture({spawn:[-1.6,0,8]}),cell:{...level.cell,stocked:true},triggers:[...level.triggers.filter(t=>t.kind!=='hazard'),hazard]});
  if (phase !== 'stocked') press(c);
  until(c, s => s.dispenser.state === phase);
  hazard.min = [-2,0,7]; hazard.max = [-1,2,9];
  const death = c.tick({});
  assert.ok(of(death,'fall').length);
  hazard.min = [50,0,50]; hazard.max = [51,2,51];
  assert.equal(death.cell?.phase, 'tube');
  if (phase === 'stocked') press(c);
  assert.equal(until(c, ready).cell.phase, 'free');
  assert.equal(c.events.filter(e => e.kind === 'release').length, 1);
});
