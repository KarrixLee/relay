import { level as spillway } from '../../src/level.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {level} from '../../src/level2.js';
import {H, cellsOf, inSump, paintRunway, sprintJump, carryOver, onPad, solveBreach} from './breach-route.js';
import {controls} from './rig.js';

// Spawn is in the arrival corridor: walk out of its mouth onto the start deck first.
// Most runs start with the cell already on the pad (B swung round to the receiver); the full run fetches it.
const padded = { ...level, cell: { ...level.cell, position: [level.pad.position[0], 0.3, level.pad.position[2]] } };
const enter = (lv = padded) => { const c = controls(lv); c.walk(0, 10); return c; };
// B is in the far corner of the north leg: the lab block hides it until you stand at the pit edge.
const toElbow = (c) => { c.walk(6.5, 2); c.walk(6.5, -3.6); };
function routeBeam(c) {
  toElbow(c);
  c.aim(H.A.center, {fireSlot: 0});
  c.aim(H.B.center, {fireSlot: 1});
  return c.tick({}, 2);
}
test('breach: beam reaches the receiver only through A and B, and powers the door', () => {
  const c = enter();
  let s = c.tick({}, 2);
  assert.equal(s.beams.length, 1);
  assert.equal(s.beams[0].end, 'solid');
  assert.equal(s.powered, false);
  s = routeBeam(c);
  assert.deepEqual(s.beams.map(b => b.end), ['portal', 'receiver']);
  assert.deepEqual(s.lit, ['receiver']);
  assert.equal(s.powered, true);
  assert.equal(c.tick({}, 150).doorFraction, 1);
});

test('breach: full run — orange over the pit, blue out of B at rest, B swung for the beam, bounce up, exit', () => {
  solveBreach(controls(level));
});

test('breach: the pit is too far without speed paint', () => {
  assert.equal(sprintJump(enter()).fell, true);
});

test('breach: paint through the grate pools in the sump, never on the grate; the stream keeps a bounded pool', () => {
  const c = enter();
  let most = 0;
  c.watch(s => { most = Math.max(most, s.blobs.length / 7); });
  c.tick({}, 480);
  const orange = cellsOf(c.events, 'speed');
  assert.ok(orange.length > 0 && orange.every(inSump), 'orange only pools on the sump floor');
  assert.ok(cellsOf(c.events, 'bounce').length > 0);
  assert.ok(most <= 2 * 64, `blobs ${most}`);
});

test('breach: a steady stream grows the patch without repainting a cell', () => {
  const c = enter();
  c.tick({}, 600);
  const keys = c.events.filter(e => e.kind === 'paint').flatMap(e => e.cells.filter((_, i) => i % 4 === 0));
  assert.equal(new Set(keys).size, keys.length);
});

test('breach: a resting cell blocks the beam', () => {
  const c = enter(level);
  c.walk(-0.2, 7.2);
  assert.ok(c.aim(level.cell.position, {usePressed: true}).held);
  c.walk(0.3, 5.6);
  c.tick({usePressed: true});
  const s = c.tick({}, 120);
  assert.equal(s.beams[0].end, 'cell');
});

test('breach: beam contact slows, and kills after 2 s', () => {
  const c = enter();
  paintRunway(c); c.walk(0, 10); // C and W linked: the death closes them
  c.walk(0, 4.3);
  c.walk(0, 4);
  let s = c.tick({}, 2);
  assert.ok(s.contact > 0, 'touching the beam');
  const v0 = c.tick({moveX: 1}, 30).player.velocity[0];
  assert.ok(Math.abs(v0) <= 2.5 + 1e-6, `slowed to ${v0}`);
  c.tick({moveX: -1}, 30);
  assert.ok(c.tick({}).slots.every(Boolean), 'linked before dying');
  const before = c.events.length, epoch0 = c.sim.snapshot().paintEpoch;
  c.tick({}, 240);
  const burned = c.events.slice(before).find(e => e.kind === 'burned');
  assert.ok(burned, 'burned after staying in the beam');
  assert.ok(burned.from?.position, 'carries the death pose');
  assert.equal(c.sim.snapshot().contact, 0);
  // a death sends the cell (on the pad here) back: a new one comes down at the dispenser
  assert.ok(c.events.slice(before).some(e => e.kind === 'dissolve' && e.reason === 'death'), 'cell reset on death');
  assert.ok(c.sim.snapshot().paintEpoch > epoch0, 'floors wiped');
  const wiped = c.events.findIndex((e, i) => i >= before && e.kind === 'burned');
  assert.ok(!c.events.slice(wiped).some(e => e.kind === 'paint' && !e.sourceId.startsWith('sump.')), 'nothing lands on the floors after the wipe (the tubes still fill their sumps)');
  assert.deepEqual(c.sim.snapshot().slots, [null, null], 'both portals closed');
  const back = c.tick({}, 600).cell;
  assert.ok(Math.hypot(back.position[0] - level.cell.position[0], back.position[2] - level.cell.position[2]) < 0.3, 'new cell at the dispenser');
});

test('breach: two tubes and a beam stay cheap per tick', () => {
  const c = enter();
  paintRunway(c); routeBeam(c);
  const t0 = performance.now();
  c.tick({}, 1200);
  const perTick = (performance.now() - t0) / 1200;
  assert.ok(perTick < 1, `${perTick.toFixed(3)} ms per tick`);
});

test('every wall panel is deep enough to walk through', () => {
  // A portal lets a body through its own panel only: anything else within reach behind the face
  // stops the player short of the plane (Breach shipped with 20 cm panels on the hull).
  for (const L of [level, spillway]) for (const h of L.hosts) {
    // B's slab hangs 4.2 m up over the pit: bodies only ever come out of it
    if (h.normal[1] || L.swing?.hosts.includes(h.id)) continue;
    const behind = h.center.map((c, i) => c - h.normal[i] * 0.6);
    for (const b of L.solids) {
      if (b.id === h.solid) continue;
      const inside = [0, 1, 2].every(i => behind[i] > b.min[i] && behind[i] < b.max[i]);
      assert.ok(!inside, `${L.id} ${h.id}: ${b.id} sits behind the panel`);
    }
  }
});

test('breach: walking into A comes out of W; out through B drops into the pit', () => {
  const c = enter();
  c.walk(6, 7);
  c.aim(H.A.center, {fireSlot: 0});
  c.walk(6.5, 6); c.walk(6.5, 0); c.walk(3.6, 0);
  c.aim(H.W.center, {fireSlot: 1});
  c.walk(6.5, 0); c.walk(6.5, 6); c.walk(6, 6);
  const at = c.sim.snapshot();
  c.aim([H.A.center[0], at.eye.position[1], H.A.center[2]]);
  c.tick({moveZ: 1}, 180);
  assert.ok(c.events.some(e => e.kind === 'transfer' && e.sourceId === 'player'), 'went through A');
  assert.ok(!c.events.some(e => e.kind === 'burned'));
  const d = enter();
  toElbow(d);
  d.aim(H.B.center, {fireSlot: 1});
  d.walk(6.5, 0); d.walk(3.6, 0);
  d.aim(H.W.center, {fireSlot: 0});
  const w = d.sim.snapshot();
  d.aim([H.W.center[0], w.eye.position[1], H.W.center[2]]);
  d.tick({moveZ: 1}, 240);
  assert.ok(d.events.some(e => e.kind === 'transfer'));
  assert.ok(d.events.some(e => e.kind === 'fall' && e.cause === 'pit'));
});

test('breach: the button drops a fresh cell from the dispenser tube', () => {
  const c = enter();
  c.walk(-0.2, 9.2);
  const s = c.aim(level.button.position, {usePressed: true});
  assert.equal(s.events.find(e => e.kind === 'button')?.accepted, true);
  for (let i = 0; i < 1800 && !(c.sim.snapshot().dispenser.state === 'ready' && c.sim.snapshot().cell); i++) c.tick({});
  const end = c.sim.snapshot();
  assert.ok(c.events.some(e => e.kind === 'release'), 'released from the tube');
  assert.ok(Math.hypot(end.cell.position[0] - level.cell.position[0], end.cell.position[2] - level.cell.position[2]) < 0.2, 'lands under the hatch');
});

test('breach: a body cannot come out of the floor panel under the grate', () => {
  const c = enter();
  c.walk(6.5, 2); c.aim(H.C.center, {fireSlot: 0}); c.aim(H.W.center, {fireSlot: 1});
  c.walk(3.6, 0.5);
  const s = c.sim.snapshot();
  c.aim([H.W.center[0], s.eye.position[1], H.W.center[2]]);
  const end = c.tick({moveZ: 1}, 240);
  assert.ok(!c.events.some(e => e.kind === 'transfer' && e.sourceId === 'player'), 'no crossing into the sump');
  assert.ok(end.player.position[2] <= 2.51 && end.player.grounded, 'stopped at W');
});

test('paint falling through the player drenches them once per coat a tick, and still lands', async () => {
  const { level: box } = await import('../fixtures/spillway-box.js');
  const [x, y, z] = box.spawn.position;
  const wet = { ...box, pourers: [{ id: 'tube.test', kind: 'bounce', position: [x, y + 3.5, z], direction: [0, -1, 0], speed: 1, rate: 40, spread: 0.02 }] };
  const c = controls(wet); c.tick({}, 240); const events = c.events;
  const drenched = events.filter((e) => e.kind === 'drenched');
  assert.ok(drenched.length > 0 && drenched.every((e) => e.coat === 'bounce' && e.sourceId === 'player'));
  assert.ok(events.some((e) => e.kind === 'paint'), 'paint still reaches the floor under the player');
});

test('breach: a portal under the grate is a closed panel for the player: no leaning into the other one', () => {
  const c = enter();
  c.walk(6.5, 2);
  c.aim(H.C.center, {fireSlot: 0});
  c.aim(H.W.center, {fireSlot: 1});
  c.walk(3.6, 1.2); c.aim(H.W.center);
  const from = c.events.length;
  let s;
  for (let i = 0; i < 120; i++) s = c.tick({moveZ: 1});
  assert.equal(c.events.slice(from).filter(e => e.kind === 'transfer').length, 0);
  assert.ok(s.player.position[2] < 2.5 - 0.25, `stopped at the wall, not inside the opening (z ${s.player.position[2].toFixed(2)})`);
});

test('breach: B rests facing north; the cell on the pad swings it to the receiver, and taking it swings it back', () => {
  const c = enter(level);
  toElbow(c);
  assert.equal(c.aim(H.B.center, {fireSlot: 1}).slots[1], null, 'the west wall is bare while B rests on the block');
  paintRunway(c);
  carryOver(c);
  c.tick({usePressed: true}); // set the cell down: no shots while holding it
  const cell = c.tick({}, 120).cell.position;
  assert.equal(c.aim(H.Bn.center, {fireSlot: 1}).slots[1]?.host.id, 'Bn', 'B at rest takes a portal from the landing');
  assert.ok(c.aim([cell[0], 0.3, cell[2]], {usePressed: true}).held, 'picked the cell back up');
  let s = onPad(c);
  assert.equal(s.slots[1], null, 'its portal closed as it swung');
  assert.equal(c.aim(H.B.center, {fireSlot: 1}).slots[1]?.host.id, 'B');
  const [x, , z] = level.pad.position;
  assert.ok(c.aim([x, 0.3, z], {usePressed: true}).held, 'took the cell back');
  s = c.tick({}, 240);
  assert.equal(s.swingFraction, 0);
  assert.equal(s.slots[1], null, 'the portal on B closed as it swung back');
});

test('breach: a linked portal on C drains the orange pool in the sump; it pools again once unlinked', () => {
  const c = enter(level);
  c.tick({}, 300);
  assert.ok(c.events.some(e => e.kind === 'paint' && e.sourceId === 'sump.C'), 'orange pools in the sump');
  const from = c.events.length;
  paintRunway(c); // links C and W
  const drained = c.events.slice(from).filter(e => e.kind === 'drain' && e.sourceId === 'sump.C');
  assert.equal(drained.length, 1, 'drained once on linking');
  assert.ok(drained[0].cells.length > 8);
  const at = c.events.indexOf(drained[0]);
  assert.ok(!c.events.slice(at).some(e => e.kind === 'paint' && e.sourceId === 'sump.C'), 'nothing pools while linked');
  const back = c.events.length;
  c.aim(H.A.center, {fireSlot: 0}); // C closes: the stream lands in the sump again
  c.tick({}, 300);
  assert.ok(c.events.slice(back).some(e => e.kind === 'paint' && e.sourceId === 'sump.C'), 'pools again');
});

test('breach: the launch pad on the landing throws the player (and a held cell) back over the pit; there is none back', () => {
  const c = enter(level);
  paintRunway(c);
  carryOver(c);
  const [x, , z] = level.launchers[0].position;
  const from = c.events.length;
  c.walk(x, z + 1.2);
  c.aim([x, c.sim.snapshot().eye.position[1], z]);
  c.tick({moveZ: 1}, 40);
  const s = c.tick({}, 240);
  assert.ok(c.events.slice(from).some(e => e.kind === 'launch'), 'launched');
  assert.ok(!c.events.slice(from).some(e => e.kind === 'fall'), 'cleared the pit');
  assert.ok(s.player.grounded && s.player.position[2] > -4 && s.player.position[2] < 3, `back on the deck (z ${s.player.position[2].toFixed(2)})`);
  assert.ok(s.held, 'the cell came along');
  assert.ok(level.launchers.every(L => L.position[2] < -10), 'pads only on the far side');
});
