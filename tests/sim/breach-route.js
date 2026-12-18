import assert from 'node:assert/strict';
import {level} from '../../src/level2.js';

// Take the cell from under the dispenser and carry it over the pit on the speed strip (paint first).
export function carryOver(c) {
  c.walk(-0.2, 7.2);
  assert.ok(c.aim(level.cell.position, {usePressed: true}).held, 'picked up the cell');
  const {s: over, fell} = sprintJump(c);
  assert.ok(!fell && over.held, 'carried the cell over the pit');
}
// Set the held cell on the pad on the landing: B swings round to face the receiver.
export function onPad(c) {
  const [x, , z] = level.pad.position;
  c.walk(x, z + 1.3);
  c.aim([x, 0.9, z]);
  c.tick({}, 60);
  c.tick({usePressed: true});
  const s = c.tick({}, 240);
  assert.ok(!s.held && s.swingFraction === 1, `cell on the pad, B swung (${s.swingFraction})`);
  return s;
}
export const H = Object.fromEntries(level.hosts.map(h => [h.id, h]));
export const cellsOf = (events, coat) => events.filter(e => e.kind === 'paint' && e.coat === coat)
  .flatMap(e => { const o = []; for (let i = 0; i < e.cells.length; i += 4) o.push([e.cells[i + 1], e.cells[i + 3], e.cells[i + 2]]); return o; });
export const inSump = ([x, z, y]) => Math.abs(y + 0.5) < 0.01 && x >= 4 && x <= 8 && z >= 6 && z <= 10;

// Portal the orange stream from under the grate out of W onto the runway.
export function paintRunway(c) {
  c.walk(6.5, 2);
  c.aim(H.C.center, {fireSlot: 0});
  c.aim(H.W.center, {fireSlot: 1});
  return c.tick({}, 360);
}
// From in front of W, sprint north along the strip and jump at the pit edge.
export function sprintJump(c) {
  c.walk(6.5, 1.6); c.walk(3.6, 1.6);
  const s0 = c.sim.snapshot();
  c.aim([s0.player.position[0], s0.eye.position[1], -20]);
  for (let i = 0; i < 600 && c.sim.snapshot().player.position[2] > -3.75; i++) c.tick({moveZ: 1});
  c.tick({moveZ: 1, jumpPressed: true});
  const from = c.events.length;
  let s;
  for (let i = 0; i < 150; i++) { s = c.tick({moveZ: 1}); if (s.player.grounded && s.player.position[2] < -10) break; }
  return {s, fell: c.events.slice(from).some(e => e.kind === 'fall')};
}

// Use the same puzzle inputs with or without the lift sequence.
// Start on the corridor floor, after the arrival doors have opened.
export function solveBreach(c) {
  c.walk(0, 10);
  assert.equal(c.tick({}).swingFraction, 0, 'B rests on the block');
  paintRunway(c);
  const strip = cellsOf(c.events, 'speed').filter((p) => !inSump(p));
  assert.ok(strip.length > 20, `runway cells ${strip.length}`);
  assert.ok(strip.every(([x, z]) => z < 2.5 && z > -4), 'paint lands on the runway');
  carryOver(c);
  // the cell as a step at the ledge face: from on top of it, a jump shows L through the grate
  c.walk(-6, -13);
  c.tick({usePressed: true});
  let s = c.tick({}, 120);
  assert.ok(!s.held && s.cell.position[2] < -13.2, `cell at the ledge face (z ${s.cell.position[2].toFixed(2)})`);
  c.tick({moveZ: 1, jumpPressed: true});
  c.tick({moveZ: 1}, 30);
  s = c.tick({}, 90);
  assert.ok(s.player.grounded && s.player.position[1] > 1.4, `standing on the cell (y ${s.player.position[1].toFixed(2)})`);
  assert.ok(c.aim(H.L.center, {fireSlot: 0}).slots[0] === null || c.sim.snapshot().slots[0]?.host.id !== 'L', 'L out of sight from the cell top');
  c.tick({jumpPressed: true});
  c.tick({}, 40); // near the top of the jump
  assert.equal(c.aim(H.L.center, {fireSlot: 0}).slots[0]?.host.id, 'L', 'L placed from the top of a jump');
  c.tick({}, 60);
  // link L to B at rest: blue arcs out of B over the pit onto the landing
  assert.equal(c.aim(H.Bn.center, {fireSlot: 1}).slots[1]?.host.id, 'Bn');
  const from = c.events.length;
  c.tick({}, 360);
  // (the blobs already out of W, linked to L for a moment, still land on the runway)
  const blue = cellsOf(c.events.slice(from), 'bounce').filter(([x, z, y]) => y === 0 && z < -10 && z > -14);
  assert.ok(blue.length > 20, `blue on the landing (${blue.length})`);
  // the cell onto the pad: B swings round (its portal closes), then A to B for the beam
  c.walk(-6, -11.6); // down off the cell
  const cell = c.sim.snapshot().cell.position;
  c.walk(cell[0], cell[2] + 1.1);
  assert.ok(c.aim([cell[0], 0.3, cell[2]], {usePressed: true}).held, 'took the cell back');
  s = onPad(c);
  assert.equal(s.slots[1], null, 'the portal on B at rest closed as it swung');
  c.aim(H.A.center, {fireSlot: 0});
  c.aim(H.B.center, {fireSlot: 1});
  s = c.tick({}, 2);
  assert.deepEqual(s.beams.map(b => b.end), ['portal', 'receiver']);
  assert.ok(c.tick({}, 120).powered);
  // off the blue patch a plain jump does not reach the 2.2 m ledge
  c.walk(0, -12.6);
  c.aim([0, c.sim.snapshot().eye.position[1], -20]);
  c.tick({moveZ: 1, jumpPressed: true});
  assert.ok(c.tick({moveZ: 1}, 120).player.position[1] < 1.5, 'plain jump stays below the ledge');
  // on it, the bounce does
  const [bx, bz] = [blue.reduce((a, p) => a + p[0], 0) / blue.length, Math.min(...blue.map((p) => p[1])) + 0.25];
  c.walk(bx, bz);
  c.aim([bx, c.sim.snapshot().eye.position[1], -20]);
  c.tick({moveZ: 1, jumpPressed: true});
  const up = c.tick({moveZ: 1}, 120);
  assert.ok(up.player.position[1] > 3, `bounced onto the ledge (y ${up.player.position[1].toFixed(2)})`);
  c.walk(0, -16);
  assert.equal(c.walk(0, -23).won, true);
  assert.ok(c.events.some(e => e.kind === 'coatJump' && e.coat === 'bounce'));
  return c.sim.snapshot();
}
