// Chamber 3, Lockdown: the full run and the security lessons, scripted against the real level.
import test from 'node:test';
import assert from 'node:assert/strict';
import {level} from '../../src/level3.js';
import {zoneAt} from '../../src/level.js';
import {controls} from './rig.js';

const H = Object.fromEntries(level.hosts.map((h) => [h.id, h]));
const R = Object.fromEntries(level.robots.map((r) => [r.id, r]));
const kinds = (events, kind) => events.filter((e) => e.kind === kind);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const unit = (c, id) => c.sim.snapshot().robots.find((r) => r.id === id);
function waitFor(c, fn, max = 1200) {
  for (let i = 0; i < max; i++) { if (fn(c.sim.snapshot())) return true; c.tick({}); }
  return false;
}

// spawn → OBS → the drop → R1's hall, cover to cover → the lab
function crossHall(c) {
  c.walk(0, 47.5);
  c.walk(-5.4, 47.5);
  c.walk(-8, 45);
  c.tick({}, 60);
  c.walk(-8, 38);
  c.walk(-7, 34.5); // behind the fallen ceiling bay
  // go when R1 has swung well south (its sweep's far end): the dash is out of its cone
  assert.ok(waitFor(c, (s) => { const r = s.robots.find((u) => u.id === 'R1'); return wrap(r.yaw - R.R1.yaw) > 0.66 && r.lock === 0; }), 'R1 swings away');
  c.walk(0.5, 29); // behind the crates
  assert.ok(waitFor(c, (s) => { const r = s.robots.find((u) => u.id === 'R1'); return wrap(r.yaw - R.R1.yaw) > 0.66 && r.lock === 0; }), 'R1 swings away again');
  c.walk(6, 25.3); // behind the column
  c.walk(9.5, 24.3);
  c.walk(9.5, 19);
  return c.walk(9.5, 15);
}
// the button, the cell, and through the gauntlet under R2 with the cell held up
function gauntlet(c) {
  c.walk(6.2, 13);
  c.aim(level.button.position, {usePressed: true});
  c.tick({}, 300);
  c.walk(7.2, 12.8);
  assert.ok(c.aim(c.sim.snapshot().cell.position, {usePressed: true}).held, 'picked up the cell');
  c.walk(-2.5, 9.2);
  c.walk(-3.6, 9.2); // in the doorway's mouth, still out of R2's sight
  for (let i = 0; i < 60; i++) c.aim(R.R2.position); // cell up toward where it hangs
  for (let i = 0; i < 2400 && c.sim.snapshot().player.position[2] > -12; i++) {
    const p = c.sim.snapshot().player.position;
    c.aim(R.R2.position, {moveZ: 1, moveX: p[0] > -6.4 ? -1 : 0}); // into the gauntlet's middle, eyes on it
  }
  c.walk(-6.5, -20);
  return c.walk(-11, -20);
}

test('lockdown: the full run, spawn to exit', () => {
  const c = controls(level);
  const start = c.sim.snapshot();
  assert.equal(zoneAt(level, start.player.position), 'corridor');
  assert.equal(start.dispenser.state, 'stocked');
  assert.equal(zoneAt(level, crossHall(c).player.position), 'lab');
  assert.equal(c.sim.snapshot().checkpoint, 'cp.lab');
  const hallHits = kinds(c.events, 'zap').length;
  assert.ok(hallHits <= 1, `hall hits ${hallHits}`);
  const at = gauntlet(c);
  assert.equal(zoneAt(level, at.player.position), 'atrium');
  assert.ok(at.held, 'carried the cell through the gauntlet');
  assert.equal(kinds(c.events, 'zap').filter((z) => z.sourceId === 'R2').length <= 1, true, 'the cell shielded the walk');
  assert.equal(at.checkpoint, 'cp.atrium');
  // dead ground under the ledge: set the cell down, link E and F, the beam burns R3 out
  c.tick({usePressed: true}); c.tick({}, 60);
  c.aim(H.E.center, {fireSlot: 0});
  const linked = c.aim(H.F.center, {fireSlot: 1});
  assert.deepEqual(linked.slots.map((x) => x?.hostId), ['E', 'F']);
  c.tick({}, 10);
  assert.ok(c.events.some((e) => e.kind === 'robotDown' && e.sourceId === 'R3'), 'the beam burned R3 out');
  assert.equal(kinds(c.events, 'zap').filter((z) => z.sourceId === 'R3').length, 0, 'never shot from the dead ground');
  // out in the open now R3 is gone: G in the ledge face, H up on the ledge wall
  c.walk(-13, -13);
  c.aim(H.G.center, {fireSlot: 0});
  assert.deepEqual(c.aim(H.H.center, {fireSlot: 1}).slots.map((x) => x?.hostId), ['G', 'H']);
  c.walk(-12.6, -19);
  assert.ok(c.aim(c.sim.snapshot().cell.position, {usePressed: true}).held);
  c.walk(-15, -23);
  const g = c.sim.snapshot();
  c.aim([-15, g.eye.position[1], -30]);
  const up = c.tick({moveZ: 1}, 120);
  assert.equal(zoneAt(level, up.player.position), 'ledge', 'walked through G onto the ledge');
  assert.ok(up.held, 'with the cell');
  // the ion field west of H: crossing it closes both portals, the climb link with them
  const before = c.events.length;
  const across = c.walk(-14, -31);
  assert.ok(c.events.slice(before).some((e) => e.kind === 'fieldCleared'), 'the field cleared the link');
  assert.deepEqual(across.slots, [null, null]);
  assert.ok(across.held, 'the cell passes the field');
  // K low in the north wall, M over the dais: walk into K, out onto the dais by the pad
  c.walk(-16, -30);
  c.tick({usePressed: true}); c.tick({}, 60); // set it down to shoot
  c.aim(H.K.center, {fireSlot: 0});
  assert.deepEqual(c.aim(H.M.center, {fireSlot: 1}).slots.map((x) => x?.hostId), ['K', 'M']);
  assert.ok(c.aim(c.sim.snapshot().cell.position, {usePressed: true}).held);
  c.walk(-19, -34);
  c.aim([-19, 3.6, -40]);
  const dais = c.tick({moveZ: 1}, 120);
  assert.ok(dais.player.position[1] > 4.4 && dais.player.position[0] < -27, 'out of M on the dais');
  assert.ok(dais.held);
  c.walk(-30.5, -33.5);
  c.aim([-29.5, 4.7, -35]);
  c.tick({}, 60);
  c.tick({usePressed: true});
  const powered = c.tick({}, 200);
  assert.equal(powered.powered, true);
  assert.equal(powered.doorFraction, 1);
  c.walk(-26, -33.5); // off the dais' edge
  c.walk(-14, -36);
  assert.equal(c.walk(-14, -41.5).won, true);
  assert.equal(kinds(c.events, 'shocked').length, 0, 'never shot down');
  assert.equal(kinds(c.events, 'fall').length + kinds(c.events, 'burned').length, 0);
});

test('lockdown: spawn, the corridor and the balcony are safe; the first unit is seen through glass', () => {
  const c = controls(level);
  c.tick({}, 240);
  for (const [x, z] of [[0, 47.5], [-4, 42.6], [1.5, 42.6], [4, 44], [-5, 48], [0, 52]]) { c.walk(x, z); c.tick({}, 120); }
  assert.equal(kinds(c.events, 'spotted').length + kinds(c.events, 'zap').length, 0);
  // R1 is in view from the glass: nothing solid between the eye and it but the pane
  const s = c.walk(-1, 42.6);
  const glass = level.solids.find((x) => x.id === 'glass.obs');
  assert.ok(s.eye.position[2] > glass.max[2] && R.R1.position[2] < glass.min[2]);
});

test('lockdown: the gauntlet without the cell is lethal, and the lab checkpoint takes you back', () => {
  const c = controls(level);
  crossHall(c);
  c.walk(-2.5, 9.2);
  c.walk(-6.5, 9.2);
  for (let i = 0; i < 600; i++) c.aim([-6.5, -0.4, -20], {moveZ: 1});
  const shocked = kinds(c.events, 'shocked');
  assert.ok(shocked.length >= 1, 'shot down walking at R2');
  assert.equal(zoneAt(level, shocked[0].position), 'lab', 'back in the lab');
});

test('lockdown: the dead ground under the ledge is safe while R3 lives; the open floor is not', () => {
  const c = controls(level);
  crossHall(c);
  gauntlet(c);
  c.tick({usePressed: true});
  for (const [x, z] of [[-14, -24], [-20, -24], [-30, -22], [-12, -18]]) { c.walk(x, z); c.tick({}, 60); }
  assert.equal(kinds(c.events, 'zap').filter((z) => z.sourceId === 'R3').length, 0, 'under the lip');
  c.walk(-20, -12);
  c.tick({}, 240);
  assert.ok(kinds(c.events, 'zap').some((z) => z.sourceId === 'R3'), 'R3 shoots in the open');
});

test('lockdown: every wall panel is deep enough to walk through', () => {
  for (const h of level.hosts) {
    if (h.normal[1]) continue;
    const behind = h.center.map((c, i) => c - h.normal[i] * 0.6);
    for (const b of level.solids) {
      if (b.id === h.solid) continue;
      assert.ok(![0, 1, 2].every((i) => behind[i] > b.min[i] && behind[i] < b.max[i]), `${h.id}: ${b.id} sits behind the panel`);
    }
  }
});

test('lockdown: the beam out of F runs square into R3', () => {
  const e = level.emitters[0], dy = e.position[1] - H.E.center[1];
  const exit = [H.F.center[0], H.F.center[1] + dy];
  assert.ok(Math.abs(exit[0] - R.R3.position[0]) < 0.2 && Math.abs(exit[1] - R.R3.position[1]) < 0.2);
});
