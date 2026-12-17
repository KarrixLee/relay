import test from 'node:test';
import assert from 'node:assert/strict';
import {level} from '../../src/level2.js';
import {controls} from './rig.js';

const H = Object.fromEntries(level.hosts.map(h => [h.id, h]));
const cellsOf = (events, coat) => events.filter(e => e.kind === 'paint' && e.coat === coat)
  .flatMap(e => { const o = []; for (let i = 0; i < e.cells.length; i += 4) o.push([e.cells[i + 1], e.cells[i + 3]]); return o; });

// Portal the orange stream from under the grate out of W onto the runway.
function paintRunway(c) {
  c.walk(6, 2);
  c.aim(H.C.center, {fireSlot: 0});
  c.aim(H.W.center, {fireSlot: 1});
  return c.tick({}, 360);
}
function routeBeam(c) {
  c.aim(H.A.center, {fireSlot: 0});
  c.aim(H.B.center, {fireSlot: 1});
  return c.tick({}, 2);
}
// From in front of W, sprint north along the strip and jump at the pit edge.
function sprintJump(c) {
  c.walk(-6, 1); c.walk(-4, 1.6);
  const s0 = c.sim.snapshot();
  c.aim([s0.player.position[0], s0.eye.position[1], -20]);
  while (c.sim.snapshot().player.position[2] > -3.75) c.tick({moveZ: 1});
  c.tick({moveZ: 1, jumpPressed: true});
  const from = c.events.length;
  let s;
  for (let i = 0; i < 150; i++) { s = c.tick({moveZ: 1}); if (s.player.grounded && s.player.position[2] < -10) break; }
  return {s, fell: c.events.slice(from).some(e => e.kind === 'fall')};
}

test('breach: beam reaches the receiver only through A and B, and powers the door', () => {
  const c = controls(level);
  let s = c.tick({}, 2);
  assert.equal(s.beams.length, 1);
  assert.equal(s.beams[0].end, 'solid');
  assert.equal(s.powered, false);
  s = routeBeam(c);
  assert.deepEqual(s.beams.map(b => b.end), ['portal', 'receiver']);
  assert.deepEqual(s.lit, ['receiver']);
  assert.equal(s.powered, true);
  assert.equal(c.tick({}, 120).doorFraction, 1);
});

test('breach: full run — paint through the grate, beam, sprint over the pit, bounce up, exit', () => {
  const c = controls(level);
  paintRunway(c);
  const strip = cellsOf(c.events, 'speed');
  assert.ok(strip.length > 20, `runway cells ${strip.length}`);
  assert.ok(strip.every(([x, z]) => z < 2.5 && z > -4), 'paint lands on the runway');
  routeBeam(c);
  const {s, fell} = sprintJump(c);
  assert.equal(fell, false);
  assert.ok(s.player.position[2] < -10, 'landed beyond the pit');
  c.tick({}, 60);
  // off the blue patch a plain jump does not reach the 2.2 m ledge
  c.walk(4, -12.2);
  const off = c.sim.snapshot();
  c.aim([4, off.eye.position[1], -20]);
  c.tick({moveZ: 1, jumpPressed: true});
  assert.ok(c.tick({moveZ: 1}, 120).player.position[1] < 1.5, 'plain jump stays below the ledge');
  c.walk(0, -12.2);
  const at = c.sim.snapshot();
  c.aim([0, at.eye.position[1], -20]);
  c.tick({moveZ: 1, jumpPressed: true});
  const up = c.tick({moveZ: 1}, 120);
  assert.ok(up.player.position[1] > 3, 'bounced onto the ledge');
  assert.equal(c.walk(0, -23).won, true);
  assert.ok(c.events.some(e => e.kind === 'coatJump' && e.coat === 'bounce'));
});

test('breach: the pit is too far without speed paint', () => {
  assert.equal(sprintJump(controls(level)).fell, true);
});

test('breach: paint over the grate never sticks; the stream keeps a bounded pool', () => {
  const c = controls(level);
  let most = 0;
  c.watch(s => { most = Math.max(most, s.blobs.length / 7); });
  c.tick({}, 480);
  assert.equal(cellsOf(c.events, 'speed').length, 0);
  assert.ok(cellsOf(c.events, 'bounce').length > 0);
  assert.ok(most <= 2 * 64, `blobs ${most}`);
});

test('breach: a steady stream grows the patch without repainting a cell', () => {
  const c = controls(level);
  c.tick({}, 600);
  const keys = c.events.filter(e => e.kind === 'paint').flatMap(e => e.cells.filter((_, i) => i % 4 === 0));
  assert.equal(new Set(keys).size, keys.length);
});

test('breach: a resting cell blocks the beam', () => {
  const c = controls(level);
  routeBeam(c);
  c.walk(-7, 8);
  assert.ok(c.aim(level.cell.position, {usePressed: true}).held);
  c.walk(-7.5, 5.6);
  c.tick({usePressed: true});
  const s = c.tick({}, 120);
  assert.equal(s.beams[0].end, 'cell');
  assert.equal(s.powered, false);
});

test('breach: beam contact slows, and kills after 2 s', () => {
  const c = controls(level);
  c.walk(0, 4.3);
  c.walk(0, 4);
  let s = c.tick({}, 2);
  assert.ok(s.contact > 0, 'touching the beam');
  const v0 = c.tick({moveX: 1}, 30).player.velocity[0];
  assert.ok(Math.abs(v0) <= 2.5 + 1e-6, `slowed to ${v0}`);
  c.tick({moveX: -1}, 30);
  const before = c.events.length;
  c.tick({}, 240);
  const burned = c.events.slice(before).find(e => e.kind === 'burned');
  assert.ok(burned, 'burned after staying in the beam');
  assert.ok(burned.from?.position, 'carries the death pose');
  assert.equal(c.sim.snapshot().contact, 0);
});

test('breach: two tubes and a beam stay cheap per tick', () => {
  const c = controls(level);
  paintRunway(c); routeBeam(c);
  const t0 = performance.now();
  c.tick({}, 1200);
  const perTick = (performance.now() - t0) / 1200;
  assert.ok(perTick < 1, `${perTick.toFixed(3)} ms per tick`);
});
