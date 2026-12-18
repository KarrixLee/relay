// Security robots (src/sim/security.js) on the fixed fixture box: one robot standing on the south
// deck west of spawn, facing it, never sweeping (arc 0) unless a test says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, controls} from './rig.js';
import {createSecurity, sensorAt, SENTRY, SHOCK} from '../../src/sim/security.js';

const FOOT = [-7, 0, 9]; // on the deck west of spawn (0, 0, 9), facing east
const target = (p) => [p[0], p[1] + 0.57 + 0.9, p[2]]; // feet → the aim point the sim uses
const aimAt = (from, to) => { const d = to.map((v, i) => v - from[i]); return {yaw: Math.atan2(-d[0], -d[2]), pitch: Math.atan2(d[1], Math.hypot(d[0], d[2]))}; };
const EAST = -Math.PI / 2, EYE = sensorAt({position: FOOT, yaw: EAST});
const unit = (extra = {}) => ({id: 'U', position: FOOT, yaw: EAST, pitch: aimAt(EYE, target([0, 0, 9])).pitch, arc: 0, period: 6, phase: 0, fov: 0.4, range: 20, ...extra});
const scene = (robots = [unit()], extra = {}) => fixture({robots, ...extra});
const kinds = (events, kind) => events.filter((e) => e.kind === kind);

test('a unit sees the player in its cone and fires only after the wind-up', () => {
  const c = controls(scene());
  const windup = Math.round(SENTRY.windup * 120);
  c.tick({}, windup - 2);
  assert.ok(c.sim.snapshot().robots[0].seen, 'in sight at spawn');
  assert.equal(kinds(c.events, 'zap').length, 0, 'no bolt during the wind-up');
  assert.ok(c.sim.snapshot().robots[0].lock > 0.9, 'lock (the telegraph) builds first');
  c.tick({}, 3);
  const zap = kinds(c.events, 'zap');
  assert.equal(zap.length, 1, 'the first bolt leaves as the wind-up completes');
  assert.equal(zap[0].sourceId, 'U');
  assert.ok(zap[0].to && zap[0].hit, 'the bolt carries its end point for the tracer');
  assert.ok(Math.abs(c.sim.snapshot().shock - SHOCK.hit) < 1e-9);
  c.tick({}, Math.round(SENTRY.interval * 120));
  assert.equal(kinds(c.events, 'zap').length, 2, 'then one every interval while it keeps sight');
});

test('outside the cone, out of range or behind a wall it sees nothing', () => {
  const wide = controls(scene([unit({yaw: EAST + 1.2})]));
  wide.tick({}, 240);
  assert.equal(kinds(wide.events, 'zap').length + kinds(wide.events, 'spotted').length, 0, 'out of the cone');
  const far = controls(scene([unit({range: 5})]));
  far.tick({}, 240);
  assert.equal(kinds(far.events, 'spotted').length, 0, 'out of range');
  const L = scene();
  const walled = controls({...L, solids: [...L.solids, {id: 'screen', surface: 'wall', min: [-4, 0, 7], max: [-3.5, 4, 11]}]});
  walled.tick({}, 240);
  assert.equal(kinds(walled.events, 'spotted').length, 0, 'a wall blocks sight');
  const L2 = scene();
  const glass = controls({...L2, solids: [...L2.solids, {id: 'pane', surface: 'glass', min: [-4, 0, 7], max: [-3.95, 4, 11]}]});
  glass.tick({}, 240);
  assert.equal(kinds(glass.events, 'spotted').length, 0, 'glass blocks sight (and so bolts)');
  const L3 = scene();
  const grate = controls({...L3, solids: [...L3.solids, {id: 'g', surface: 'grate', min: [-4, 0, 7], max: [-3.95, 4, 11]}]});
  grate.tick({}, 240);
  assert.ok(kinds(grate.events, 'zap').length > 0, 'a grate does not');
});

test('a peek shorter than the wind-up is never shot; lock drains out of sight', () => {
  const L = scene();
  // a wall the player hides behind (x 1.2..1.6, z 9.6..11); a step north is in the open
  const c = controls({...L, spawn: {...L.spawn, position: [1.9, 0, 10.4]}, solids: [...L.solids, {id: 'cover', surface: 'wall', min: [1.2, 0, 9.6], max: [1.6, 4, 11]}],
    robots: [unit({pitch: aimAt(EYE, target([1.9, 0, 9.5])).pitch, fov: 0.5})]});
  for (let k = 0; k < 4; k++) {
    c.walk(1.9, 8.8); // out: seen
    c.walk(1.9, 10.4); // and back
    c.tick({}, 90);
  }
  assert.ok(kinds(c.events, 'spotted').length >= 4, 'seen on each peek');
  assert.equal(kinds(c.events, 'zap').length, 0, 'never long enough to fire');
  assert.equal(c.sim.snapshot().robots[0].lock, 0);
});

test('shock slows the player in step with the meter, then drains', () => {
  const c = controls(scene());
  c.tick({}, Math.round((SENTRY.windup + SENTRY.interval) * 120) + 2); // two hits
  const shock = c.sim.snapshot().shock;
  assert.ok(Math.abs(shock - 2 * SHOCK.hit) < 1e-9, `shock ${shock}`);
  const v = c.tick({moveX: 1}, 40).player.velocity, speed = Math.hypot(v[0], v[2]);
  assert.ok(speed <= 5 * (1 - SHOCK.slow * shock) + 1e-6, `speed ${speed} at shock ${shock}`);
  // the meter on its own: holds a moment after the last hit, then drains to zero
  const e = createSecurity({robots: [unit()]}, {blocked: () => false, event: () => {}});
  for (let i = 0; i < 140; i++) e.step(1 / 120, target([0, 0, 9]));
  const after = e.shock;
  assert.ok(after > 0 && Math.abs(e.slow() - (1 - SHOCK.slow * after)) < 1e-9);
  for (let i = 0; i < 50; i++) e.step(1 / 120, [100, 100, 100]); // out of range
  assert.ok(Math.abs(e.shock - after) < 1e-9, 'holds for a moment');
  for (let i = 0; i < 240; i++) e.step(1 / 120, [100, 100, 100]);
  assert.ok(e.shock < after, 'then drains');
  for (let i = 0; i < 240; i++) e.step(1 / 120, [100, 100, 100]);
  assert.equal(e.shock, 0);
  assert.equal(e.slow(), 1);
});

test('over the threshold the player dies, respawns and the meter empties', () => {
  const c = controls(scene());
  const before = c.events.length;
  c.tick({}, 600);
  const shocked = kinds(c.events.slice(before), 'shocked');
  assert.ok(shocked.length >= 1, 'killed by the bolts');
  const hitsFirst = kinds(c.events, 'zap').filter((z) => z.tick <= shocked[0].tick).length;
  assert.equal(hitsFirst, Math.ceil(SHOCK.lethal / SHOCK.hit), 'dies on the hit that crosses the threshold');
  assert.ok(shocked[0].from?.position, 'carries the death pose');
  const s = c.sim.snapshot();
  assert.ok(s.shock < SHOCK.lethal);
});

test('a checkpoint moves the respawn; a reset goes back to spawn', () => {
  const L = scene([unit()], {checkpoints: [{id: 'cp', min: [-3, -1, 7], max: [-1, 3, 11], position: [-2, 0, 9], yaw: 1}]});
  const c = controls(L);
  c.walk(-2, 9);
  assert.equal(c.sim.snapshot().checkpoint, 'cp');
  c.tick({}, 600);
  const shocked = kinds(c.events, 'shocked').at(-1);
  assert.ok(shocked, 'shot down at the checkpoint');
  assert.ok(Math.abs(shocked.position[0] + 2) < 1e-6 && Math.abs(shocked.position[2] - 9) < 1e-6, 'back at the checkpoint');
  assert.equal(c.tick({resetPressed: true}).checkpoint, null);
  assert.deepEqual(c.sim.snapshot().player.position.map((v) => +v.toFixed(3)), [0, 0.9, 9]);
});

test('the cell held between the player and its eye blocks sight and bolts', () => {
  const L = scene([unit()], {cell: [-1, 0.3, 9]});
  const c = controls(L);
  assert.ok(c.aim(L.cell.position, {usePressed: true}).held);
  for (let i = 0; i < 360; i++) c.aim(EYE);
  assert.equal(kinds(c.events, 'zap').length, 0, 'shielded');
  for (let i = 0; i < 360; i++) c.aim([0, 1.6, -9]); // look away: the cell swings off the line
  assert.ok(kinds(c.events, 'zap').length > 0, 'exposed once it is not in the way');
});

test('a beam through a unit burns it out for good and it falls', () => {
  const L = scene([unit()], {emitters: [{id: 'em', position: [7.9, 0.8, 9], direction: [-1, 0, 0]}]});
  const c = controls(L);
  const s = c.tick({}, 1);
  assert.equal(s.beams[0].end, 'robot');
  assert.ok(c.events.some((e) => e.kind === 'robotDown' && e.sourceId === 'U' && e.cause === 'beam'));
  c.tick({}, 300);
  const r = c.sim.snapshot().robots[0];
  assert.equal(r.alive, false);
  assert.ok(r.knocked && r.grounded, 'toppled onto the deck');
  assert.equal(kinds(c.events, 'zap').length, 0, 'burned before it could fire');
});

test('a robot kill takes 2.5 s of unbroken sight, names the robot, and the meter drains fast', () => {
  const c = controls(scene());
  c.tick({}, 480);
  const shocked = kinds(c.events, 'shocked')[0], first = kinds(c.events, 'spotted')[0];
  assert.ok(shocked && shocked.by === 'U', 'the death names the robot');
  assert.ok((shocked.tick - first.tick) / 120 >= 2.5, `killed after ${(shocked.tick - first.tick) / 120} s`);
  assert.ok(SENTRY.windup >= 1, 'a telegraph of a second or more');
  const e = createSecurity({robots: [unit()]}, {blocked: () => false, event: () => {}});
  for (let i = 0; i < 160; i++) e.step(1 / 120, target([0, 0, 9])); // one hit
  for (let i = 0; i < 120 * 1.2; i++) e.step(1 / 120, [100, 100, 100]);
  assert.equal(e.shock, 0, 'gone a second and a bit out of sight');
});
