// Security robots as bodies (src/sim/index.js, src/sim/security.js): grabbed from behind, carried,
// set down, thrown, knocked over by a thrown cell or a fall, and never standing again.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, controls} from './rig.js';

// spawn (0, 0, 9) on the south deck; a robot 1.8 m west of it
const bot = (extra = {}) => ({id: 'U', position: [-1.8, 0, 9], yaw: Math.PI / 2, pitch: -0.05, arc: 0, period: 6, phase: 0, fov: 0.4, range: 20, ...extra});
const WEST = Math.PI / 2, EAST = -Math.PI / 2, NORTH = 0;
const kinds = (events, kind) => events.filter((e) => e.kind === kind);
const robot = (c) => c.sim.snapshot().robots[0];
const up = (q) => { const [x, y, z, w] = q; return 1 - 2 * (x * x + z * z); }; // world y of the body's up axis
const centre = (c) => { const p = robot(c).position; return [p[0], p[1] + 0.3, p[2]]; };

test('a robot with its back to you can be picked up; it cannot shoot while held', () => {
  const c = controls(fixture({robots: [bot()]})); // facing west, away from spawn
  c.tick({}, 30);
  const s = c.aim(centre(c), {usePressed: true});
  assert.equal(s.holding, 'U');
  assert.equal(s.held, false, 'held is the cell flag');
  c.tick({}, 30);
  assert.ok(robot(c).held && !robot(c).active, 'held: not armed');
  // carry it round in a full turn: never a bolt
  for (let i = 0; i < 240; i++) c.tick({yawDelta: Math.PI / 120});
  assert.equal(kinds(c.events, 'zap').length, 0);
  assert.equal(robot(c).alive, true);
});

test('a robot facing you will not be caught', () => {
  const c = controls(fixture({robots: [bot({yaw: EAST})]})); // facing spawn
  c.tick({}, 60);
  const s = c.aim(centre(c), {usePressed: true});
  assert.equal(s.holding, null);
  assert.ok(kinds(c.events, 'refused').length === 1);
});

test('set down gently it stays upright and armed again, facing where it was carried', () => {
  const c = controls(fixture({robots: [bot()]}));
  c.tick({}, 30);
  c.aim(centre(c), {usePressed: true});
  c.tick({}, 60);
  c.face(WEST, -0.9); // look down at the deck in front
  c.tick({}, 90);
  c.tick({usePressed: true});
  c.tick({}, 240);
  const r = robot(c);
  assert.ok(up(r.quaternion) > 0.99, `upright (${up(r.quaternion)})`);
  assert.ok(r.alive && r.active && !r.knocked && r.grounded);
  assert.equal(kinds(c.events, 'robotDown').length, 0);
});

test('thrown, it lands on its side and is down for good', () => {
  const c = controls(fixture({robots: [bot()]}));
  c.tick({}, 30);
  c.aim(centre(c), {usePressed: true});
  c.tick({}, 30);
  c.face(WEST, 0.1);
  c.tick({moveZ: 1}, 40); // running west with it
  c.tick({moveZ: 1, usePressed: true});
  c.tick({}, 360);
  const r = robot(c);
  assert.ok(kinds(c.events, 'robotDown').some((e) => e.sourceId === 'U' && e.cause === 'knocked'));
  assert.ok(Math.abs(up(r.quaternion)) < 0.05, `on its side (${up(r.quaternion)})`);
  assert.ok(!r.alive && r.knocked && r.grounded);
  // picked up and set down on its wheels again, it still never stands or shoots
  c.aim(centre(c), {usePressed: true});
  c.tick({}, 60);
  c.face(EAST, -0.9);
  c.tick({}, 60);
  c.tick({usePressed: true});
  c.tick({}, 600);
  assert.equal(robot(c).alive, false);
  assert.equal(kinds(c.events, 'zap').length, 0);
});

test('a thrown cell knocks a standing robot over; the wreck never fires', () => {
  // the robot stands 3.5 m north of spawn facing away (north); the cell at the player's feet
  const c = controls(fixture({robots: [bot({position: [0, 0, 5], yaw: NORTH})], cell: [0, 0.3, 8.2]}));
  c.tick({}, 30);
  assert.ok(c.aim(c.sim.snapshot().cell.position, {usePressed: true}).held);
  c.face(NORTH, 0);
  c.tick({}, 30);
  c.tick({moveZ: 1}, 24);
  c.tick({moveZ: 1, usePressed: true}); // let go mid-stride: it flies on
  c.tick({}, 300);
  const r = robot(c);
  assert.ok(kinds(c.events, 'robotDown').some((e) => e.cause === 'knocked'), 'knocked down by the cell');
  assert.ok(up(r.quaternion) < 0.6 && !r.alive);
  // walk round in front of it: a wreck never fires
  c.walk(-1.5, 3.5);
  c.face(Math.PI * 0.75, 0);
  c.tick({}, 480);
  assert.equal(kinds(c.events, 'zap').length, 0);
});

test('dropped off a ledge it falls and stays down', () => {
  // the south deck's north edge (z 2) over the trench (floor -3)
  const c = controls(fixture({robots: [bot({position: [0, 0, 4.2], yaw: NORTH})], spawn: [0, 0, 6]}));
  c.tick({}, 30);
  assert.equal(c.aim(centre(c), {usePressed: true}).holding, 'U');
  c.face(NORTH, -0.2);
  c.tick({}, 30);
  c.tick({moveZ: 1}, 66); // to the edge; it hangs out over the trench
  c.tick({}, 60);
  c.tick({usePressed: true});
  c.tick({}, 400);
  const r = robot(c);
  assert.ok(r.position[1] < -2, `in the trench (y ${r.position[1].toFixed(2)})`);
  assert.ok(!r.alive && r.knocked);
});

test('a robot is solid: it blocks walking', () => {
  const c = controls(fixture({robots: [bot({position: [0, 0, 6], yaw: NORTH})]}));
  c.face(NORTH, 0);
  c.tick({moveZ: 1}, 180);
  const p = c.sim.snapshot().player.position;
  assert.ok(p[2] > 6 + 0.3 + 0.3 - 0.01, `stopped behind it (z ${p[2].toFixed(2)})`);
});
