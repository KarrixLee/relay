import test from 'node:test';
import assert from 'node:assert/strict';
import { level } from '../fixtures/spillway-box.js';
import { level as overload, ductParts, ductRobot } from '../../src/level4.js';
import { SENTRY, ROBOT, dropPath } from '../../src/sim/security.js';
import { controls } from './rig.js';

// boss.test.js's self-feeding arena (one portal pair, the core breaks in ~40 s with the player
// safe behind cover), with two of chamber 4's ducts high on the south wall.
function arena(robot = { arc: 0 }) {
  const parts = [['duct.e', [6.5, 11], [0, -1], 'R0'], ['duct.w', [-6.2, 11], [0, -1], 'R1']].map(a => ductParts(...a));
  const ducts = parts.map(p => p.duct);
  return {
    ...level, pad: undefined,
    solids: [...level.solids, { id: 'cover', surface: 'wall', min: [-3.5, 0, 5.8], max: [-3, 4, 10] }, ...parts.flatMap(p => p.solids)],
    spawn: { position: [-1.6, 0, 8], yaw: 0 },
    checkpoints: [{ id: 'safe', min: [-2, 0, 7], max: [0, 2, 9], position: [0, 0, 10], yaw: 0 }],
    hosts: level.hosts.map(h => h.id === 'C' ? { ...h, center: [-1, 0, 4.5] } : h),
    cell: { ...level.cell, stocked: true },
    boss: { center: [-4, 1.1, 5], radius: .85, activateZ: 9 },
    robots: ducts.filter(d => d.robot).map((d, i) => ductRobot(d, i, robot)),
    reinforce: { ...overload.reinforce, ducts },
  };
}
function start(room) {
  const c = controls(room);
  for (const [slot, id] of ['A', 'C'].entries()) c.aim(room.hosts.find(h => h.id === id).center, { fireSlot: slot });
  c.tick({}, 630);
  c.aim(room.button.position, { usePressed: true });
  return c;
}
const until = (c, done, limit = 120 * 60) => {
  for (let i = 0; i < limit; i++) { const s = c.tick({}); if (done(s)) return s; }
  assert.fail('timed out');
};

test('reinforcements wait unseen in their ducts, burst 1 s after the warning at the last hp, drop out onto their wheels and fall with the core', () => {
  const room = arena(), c = start(room);
  const ids = room.robots.map(r => r.id);
  // dormant: inactive, not colliding, not blocking shots or sight
  c.watch(s => {
    if (s.boss.hp > 1) {
      assert.ok(s.robots.every(r => r.dormant && !r.active));
      assert.equal(s.reinforce.phase, 'idle');
    }
  });
  assert.ok(!c.sim.colliders().blockers.some(id => ids.includes(id)));
  const warned = until(c, s => s.reinforce.phase === 'warning');
  assert.equal(warned.boss.hp, 1);
  const warns = warned.events.filter(e => e.kind === 'ductWarn');
  assert.deepEqual(warns.map(e => e.sourceId), ['duct.e', 'duct.w']);
  assert.ok(warned.robots.every(r => r.dormant));
  const t0 = warned.tick;
  const out = until(c, s => s.events.some(e => e.kind === 'ductBurst'));
  assert.equal(out.tick - t0, 120);
  assert.deepEqual(out.events.filter(e => e.kind === 'ductBurst').map(e => e.robot), ids);
  assert.deepEqual(out.reinforce, { phase: 'out', t: 0, open: ['duct.e', 'duct.w'] });
  assert.ok(ids.every(id => c.sim.colliders().blockers.includes(id)));
  assert.ok(out.robots.every(r => !r.dormant && r.alive && !r.active), 'dropping out: not armed yet');
  const burstAt = Object.fromEntries(out.events.filter(e => e.kind === 'ductBurst').map(e => [e.sourceId, e.position]));
  for (const d of room.reinforce.ducts) assert.deepEqual(burstAt[d.id], d.mouth, 'the burst sounds at the torn mouth');
  // each drives out, slides down the sagged end, drops to the floor upright and arms there
  const T = Math.ceil(dropPath(room.reinforce.ducts[0], room.reinforce.speed).T * 120);
  const mid = c.tick({}, T >> 1);
  assert.ok(mid.robots.every(r => !r.active && r.position[1] > 2), 'still on its way down');
  const parked = c.tick({}, T - (T >> 1) + 2);
  assert.deepEqual(c.events.filter(e => e.kind === 'robotImpact').map(e => e.sourceId), ids);
  for (const [i, d] of room.reinforce.ducts.entries()) {
    const r = parked.robots[i], p = r.position, land = dropPath(d, room.reinforce.speed).land, [qx, , qz] = r.quaternion;
    assert.ok(Math.hypot(p[0] - land[0], p[2] - land[2]) < 1e-3 && Math.abs(p[1] - ROBOT.half[1]) < .01, String(p));
    assert.ok(1 - 2 * (qx * qx + qz * qz) > .999, 'on its wheels');
    assert.ok(r.active && r.alive && Math.hypot(...r.velocity) < .2, JSON.stringify(r));
  }
  assert.ok(!c.events.some(e => e.kind === 'robotDown'), 'the fall never downs it');
  assert.equal(parked.robots.filter(r => r.alive && !r.dormant).length, 2, 'never more than two');
  const dead = until(c, s => s.boss.hp === 0);
  const downs = c.events.filter(e => e.kind === 'robotDown');
  assert.deepEqual(downs.map(e => [e.sourceId, e.cause]), ids.map(id => [id, 'boss']));
  assert.ok(dead.robots.every(r => !r.alive));
  assert.ok(!c.events.some(e => e.kind === 'shocked'));
  // a reset puts the wave back in the ducts
  const reset = c.tick({ resetPressed: true });
  assert.ok(reset.robots.every(r => r.dormant && r.alive && !r.active));
  assert.equal(reset.reinforce.phase, 'idle');
  assert.ok(!c.sim.colliders().blockers.some(id => ids.includes(id)));
});

test('an armed reinforcement takes its own 1.6 s to lock; a death sends the wave back to come again', () => {
  const room = arena({ arc: 1.6 }), c = start(room);
  until(c, s => s.events.some(e => e.kind === 'ductBurst'));
  c.tick({ closePressed: true }); // no more cells reach the core: the fight goes on until the player falls
  const spotted = until(c, s => s.events.some(e => e.kind === 'spotted'));
  const zap = until(c, s => s.events.some(e => e.kind === 'zap'));
  const windup = (zap.tick - spotted.tick) / 120;
  assert.ok(Math.abs(windup - 1.6) < .02 && windup > SENTRY.windup + .4, String(windup));
  const died = until(c, s => s.events.some(e => e.kind === 'shocked'));
  assert.equal(died.boss.hp, 1);
  assert.equal(died.reinforce.phase, 'idle');
  assert.ok(died.robots.every(r => r.dormant && r.alive && !r.active));
  assert.ok(!c.sim.colliders().blockers.some(id => id.startsWith('R')));
  // back from the checkpoint into the arena, the fight resumes: the ducts warn and burst again
  c.walk(-1.6, 8);
  const again = until(c, s => s.reinforce.phase === 'warning');
  assert.ok(again.events.some(e => e.kind === 'ductWarn'));
  assert.equal(again.boss.hp, 1);
  until(c, s => s.reinforce.phase === 'out', 121);
});

test('a duct holds its robot while the player stands in its path; the core dying first cancels it', () => {
  const room = arena(), duct = ductParts('duct.w', [-1.6, 11], [0, -1], 'R1');
  room.solids = room.solids.filter(s => !s.id.startsWith('duct.w.')).concat(duct.solids);
  room.reinforce.ducts[1] = duct.duct;
  room.robots[1] = ductRobot(duct.duct, 1, { arc: 0 });
  const c = start(room);
  until(c, s => s.reinforce.phase === 'warning');
  const held = c.tick({}, 360);
  assert.deepEqual(held.reinforce.open, ['duct.e'], 'the player at spawn is in front of duct.w');
  assert.equal(held.reinforce.phase, 'warning');
  assert.ok(held.robots[1].dormant);
  const dead = until(c, s => s.boss.hp === 0);
  assert.equal(dead.reinforce.phase, 'idle');
  assert.ok(dead.robots[1].dormant && !dead.robots[0].alive);
  assert.ok(!c.events.some(e => e.kind === 'ductBurst' && e.sourceId === 'duct.w'));
});
test('Overload: two armed ducts on opposite walls, robots dormant and landing clear of the throwing stations, sumps and launch arcs', () => {
  const { ducts, speed } = overload.reinforce;
  assert.equal(ducts.length, 2);
  assert.equal(ducts[0].normal[0], -ducts[1].normal[0], 'opposite walls');
  assert.equal(overload.robots.length, 2);
  for (const d of ducts) {
    const r = overload.robots.find(r => r.id === d.robot);
    assert.ok(r.dormant && r.windup === 1.6);
    const { land } = dropPath(d, speed);
    const far = (x, z, m) => assert.ok(Math.hypot(land[0] - x, land[2] - z) > m, `${d.id} near ${x},${z}`);
    for (const s of overload.stations) far(s.x, s.z, 2.5);
    for (const s of overload.supplies) far(s.button.position[0], 0, 3);
    for (const l of overload.launchers) { far(l.position[0], l.position[2], 2.5); far(l.target[0], l.target[2], 2.5); }
    far(overload.checkpoints[0].position[0], overload.checkpoints[0].position[2], 8);
    for (const p of overload.pourers) assert.ok(Math.abs(land[0] - p.position[0]) > 2.5 || land[2] > 8.5 || land[2] < 3.5, `${d.id} in a sump`);
    // the duct itself stays out of the launch arcs (a lane 1.2 m wide along each flight)
    for (const s of overload.solids.filter(s => s.id.startsWith(d.id + '.'))) for (const l of overload.launchers) {
      const z0 = Math.min(l.position[2], l.target[2]), z1 = Math.max(l.position[2], l.target[2]);
      assert.ok(s.max[0] < l.position[0] - .6 || s.min[0] > l.position[0] + .6 || s.max[2] < z0 - .6 || s.min[2] > z1 + .6, `${s.id} in ${l.id}`);
    }
  }
});
