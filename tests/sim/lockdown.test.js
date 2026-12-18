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

const swungSouth = (c) => waitFor(c, (s) => { const r = s.robots.find((u) => u.id === 'R1'); return wrap(r.yaw - R.R1.yaw) > 0.66 && r.lock === 0; });
const middle = (r) => [r.position[0], r.position[1] + 0.3, r.position[2]];
// spawn → OBS → the drop → R1's hall, cover to cover, round behind R1: pick it up, throw it down
function crossHall(c) {
  c.walk(0, 47.5);
  c.walk(-5.4, 47.5);
  c.walk(-8, 45);
  c.tick({}, 60);
  c.walk(-8, 38);
  c.walk(-7, 34.5); // behind the fallen ceiling bay
  // go when R1 has swung well south (its sweep's far end): the dash is out of its cone
  assert.ok(swungSouth(c), 'R1 swings away');
  c.walk(-1.2, 31.2);
  c.walk(0.8, 29.2); // behind the crates
  assert.ok(swungSouth(c), 'R1 swings away again');
  c.walk(0.8, 26.6);
  c.walk(5.5, 26.2); // past its north edge: out of its reach from here on
  c.walk(8.4, 28);
  c.walk(8.4, 32.6); // right behind it
  assert.equal(c.aim(middle(unit(c, 'R1')), {usePressed: true}).holding, 'R1', 'picked R1 up from behind');
  c.tick({}, 30);
  c.face(Math.PI / 2 + 0.3, 0.1);
  c.tick({moveZ: 1}, 40);
  c.tick({moveZ: 1, usePressed: true}); // thrown
  c.tick({}, 300);
  assert.ok(!unit(c, 'R1').alive && unit(c, 'R1').knocked, 'R1 down for good');
  c.walk(9.5, 25.5);
  c.walk(9.5, 24.3);
  c.walk(9.5, 19);
  return c.walk(9.5, 15);
}
// the button, the cell, up the gauntlet with the cell held up as a shield, thrown into R2
function gauntlet(c) {
  c.walk(6.2, 13);
  c.aim(level.button.position, {usePressed: true});
  c.tick({}, 300);
  c.walk(7.2, 12.8);
  assert.ok(c.aim(c.sim.snapshot().cell.position, {usePressed: true}).held, 'picked up the cell');
  c.walk(-2.5, 9.2);
  c.walk(-3.6, 9.2); // in the doorway's mouth, still out of R2's sight
  const slit = () => unit(c, 'R2').sensor;
  for (let i = 0; i < 60; i++) c.aim(slit()); // cell up toward it
  for (let i = 0; i < 2400; i++) {
    const p = c.sim.snapshot().player.position, s = slit();
    if (Math.hypot(p[0] - s[0], p[2] - s[2]) < 3.2) break;
    c.aim(s, {moveZ: 1, moveX: p[0] > -6.4 ? -1 : 0}); // into the gauntlet's middle, eyes on it
  }
  c.aim(slit(), {moveZ: 1, usePressed: true}); // let go mid-stride: the cell flies on into it
  c.tick({}, 240);
  assert.ok(!unit(c, 'R2').alive && unit(c, 'R2').knocked, 'the thrown cell knocked R2 over');
  const cell = c.sim.snapshot().cell.position;
  c.walk(cell[0], cell[2] + 1.6);
  assert.ok(c.aim(c.sim.snapshot().cell.position, {usePressed: true}).held, 'the cell back in hand');
  c.walk(-5.2, -11); // round the wreck
  c.walk(-5.2, -13.6);
  c.walk(-6.5, -13.8);
  c.face(0, 0);
  c.tick({moveZ: 1}, 25);
  const takeoff = c.tick({moveZ: 1, jumpPressed: true});
  assert.ok(takeoff.events.some(e => e.kind === 'coatJump' && e.coat === 'bounce'));
  const landed = c.tick({moveZ: 1}, 150);
  assert.ok(landed.held && landed.player.position[2] < -18 && landed.player.grounded, 'cleared the bulkhead with the cell');
  c.walk(-6.5, -20);
  return c.walk(-11, -20);
}

for (const arrival of [false, true]) test(`lockdown: the full run, spawn to exit (lifts ${arrival ? 'active' : 'idle'})`, () => {
  const c = controls(level, {arrival});
  if (arrival) {
    assert.equal(c.sim.snapshot().lifts.arrival.phase, 'arriving');
    assert.ok(waitFor(c, s => s.lifts.arrival.phase === 'open'));
  }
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
  assert.equal(kinds(c.events, 'zap').filter((z) => z.sourceId === 'R2').length, 0, 'the cell shielded the walk');
  assert.equal(at.checkpoint, 'cp.atrium');
  // dead ground under the ledge: set the cell down, link E and F, the beam burns R3 out
  c.tick({usePressed: true}); c.tick({}, 60);
  c.aim(H.E.center, {fireSlot: 0});
  const linked = c.aim(H.F.center, {fireSlot: 1});
  assert.deepEqual(linked.slots.map((x) => x?.hostId), ['E', 'F']);
  c.tick({}, 10);
  assert.ok(c.events.some((e) => e.kind === 'robotDown' && e.sourceId === 'R3'), 'the beam burned R3 out');
  assert.equal(kinds(c.events, 'zap').filter((z) => z.sourceId === 'R3').length, 0, 'never shot from the dead ground');
  // the EF across the ledge: the cell can't be walked to the dais and no shot passes it. From the
  // open floor (R3 gone) link G, low in the ledge face, and M over the dais, past the field's end
  c.walk(-20, -12);
  assert.deepEqual(c.sim.snapshot().lit, ['relay.bank']);
  assert.equal(c.sim.snapshot().powered, false);
  c.aim(H.G.center, {fireSlot: 0});
  assert.deepEqual(c.aim(H.M.center, {fireSlot: 1}).slots.map((x) => x?.hostId), ['G', 'M']);
  const cellAt = c.sim.snapshot().cell.position;
  c.walk(cellAt[0] - 1.2, cellAt[2] + 0.6);
  assert.ok(c.aim(c.sim.snapshot().cell.position, {usePressed: true}).held, 'the cell in hand');
  c.walk(-15, -23);
  const g = c.sim.snapshot();
  c.aim([-15, g.eye.position[1], -30]);
  const dais = c.tick({moveZ: 1}, 120);
  assert.ok(dais.player.position[1] > 4.4 && dais.player.position[0] < -27, 'into G, out of M on the dais');
  assert.ok(dais.held, 'with the cell');
  c.walk(-30.5, -33.5);
  c.aim([-29.5, 4.7, -35]);
  c.tick({}, 60);
  c.tick({usePressed: true});
  const powered = c.tick({}, 220);
  assert.equal(powered.powered, true);
  assert.equal(powered.doorFraction, 1);
  assert.equal(powered.swingFraction, 1, 'the beam relay parks the panel');
  assert.deepEqual(powered.lit, ['relay.bank'], 'the receiver stays charged after re-linking');
  if (arrival) {
    c.aim([-28.2, powered.eye.position[1], -32.1]);
    for (let i=0; i<90 && !kinds(c.events, 'launch').length; i++) c.tick({moveZ:1});
    assert.equal(kinds(c.events, 'launch').length, 1);
    const landing = c.tick({}, 185);
    assert.ok(landing.player.grounded && Math.abs(landing.player.position[0] + 16) < 1.8);
  } else c.walk(-26, -33.5); // off the dais' edge
  c.walk(-14, -36);
  assert.equal(c.walk(-14, -41.5).won, true);
  if (arrival) assert.ok(waitFor(c, s => s.lifts.exit.phase === 'gone'));
  assert.equal(kinds(c.events, 'shocked').length, 0, 'never shot down');
  assert.equal(kinds(c.events, 'fall').length + kinds(c.events, 'burned').length, 0);
  assert.equal(kinds(c.events, 'dissolve').length, 0, 'the cell never touched a field');
  assert.deepEqual(c.tick({resetPressed:true}).lit, [], 'reset discharges the receiver');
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

test('lockdown: the dead unit on the balcony can be picked up and thrown, safely', () => {
  const c = controls(level);
  const r0 = unit(c, 'R0');
  assert.ok(!r0.alive && r0.knocked, 'starts down');
  c.walk(2.7, 47.8);
  assert.equal(c.aim(middle(unit(c, 'R0')), {usePressed: true}).holding, 'R0');
  c.tick({}, 60);
  c.face(Math.PI / 2, 0);
  c.tick({moveZ: 1}, 30);
  c.tick({moveZ: 1, usePressed: true});
  c.tick({}, 240);
  assert.equal(c.sim.snapshot().holding, null);
  assert.equal(kinds(c.events, 'zap').length + kinds(c.events, 'shocked').length, 0);
});

test('lockdown: standing at the laser for 2 s does not kill; a robot kill is its own event', () => {
  const c = controls(level);
  crossHall(c);
  gauntlet(c);
  c.tick({usePressed: true});
  c.walk(-12, -10.5); // beside the beam, at the emitter end of the floor
  const before = c.events.length;
  c.tick({}, 240);
  const after = c.events.slice(before);
  assert.equal(kinds(after, 'shocked').length + kinds(after, 'burned').length, 0, 'safe beside the laser');
  assert.equal(kinds(after, 'spotted').length, 0, 'no unit watches the laser');
  // out on the open floor in R3's sight, it kills: 'shocked', naming the unit, never 'burned'
  c.walk(-20, -17.5);
  c.tick({}, 480);
  const shot = kinds(c.events.slice(before), 'shocked');
  assert.ok(shot.length >= 1 && shot[0].by === 'R3', 'shot down by R3');
  assert.equal(kinds(c.events.slice(before), 'burned').length, 0);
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
  for (const [x, z] of [[-14, -24], [-20, -24], [-30, -22], [-20, -24], [-14, -24], [-12, -18]]) { c.walk(x, z); c.tick({}, 60); }
  assert.equal(kinds(c.events, 'zap').filter((z) => z.sourceId === 'R3').length, 0, 'under the lip');
  c.walk(-20, -17.5);
  c.tick({}, 600);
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
  const exit = [H.F.center[0], H.F.center[1] + dy], foot = R.R3.position;
  assert.ok(Math.abs(exit[0] - foot[0]) < 0.2 && exit[1] > foot[1] + 0.2 && exit[1] < foot[1] + 1.1, 'through its body');
});

test('lockdown: EFs at arrival, hall, neck and ledge; none on the cell\'s way', () => {
  const at = (x) => [-0.6, 0.6].map((d) => zoneAt(level, [(x.min[0] + x.max[0]) / 2, x.min[1] + 0.5, (d < 0 ? x.min[2] : x.max[2]) + d]));
  assert.deepEqual(level.fields.map((f) => f.id), ['field.corridor', 'field.neck', 'field.ledge', 'field.recycle']);
  assert.deepEqual(at(level.fields[0]).sort(), ['corridor', 'obs']);
  // the cell's way, dispenser to G: lab, the gauntlet's doorways, the atrium floor: no field on it
  const way = [[8, 12], [-2.5, 9.2], [-6.5, 9.2], [-6.5, -20], [-11, -20], [-15, -24]];
  for (let i = 1; i < way.length; i++) for (let k = 0; k <= 20; k++) {
    const x = way[i - 1][0] + (way[i][0] - way[i - 1][0]) * k / 20, z = way[i - 1][1] + (way[i][1] - way[i - 1][1]) * k / 20;
    assert.ok(!level.fields.some((f) => x > f.min[0] - 0.4 && x < f.max[0] + 0.4 && z > f.min[2] - 0.4 && z < f.max[2] + 0.4 && f.min[1] < -1), `field on the cell's way at ${x},${z}`);
  }
});

// up on the ledge east of its EF, with a free cell beside you (R3 is out of range from here)
const onLedge = () => controls({...level, spawn: {...level.spawn, position: [-10, 2, -31], yaw: Math.PI / 2}, cell: {...level.cell, position: [-11, 2.3, -30.2], stocked: false}});

test('lockdown: the ledge EF destroys a carried cell, and a new one comes down in the lab', () => {
  const c = onLedge();
  c.tick({}, 30);
  assert.ok(c.aim(c.sim.snapshot().cell.position, {usePressed: true}).held);
  c.walk(-14, -31); // west, across the field
  assert.equal(c.sim.snapshot().held, false);
  assert.equal(kinds(c.events, 'dissolve').filter((e) => e.reason === 'field').length, 1, 'destroyed in the field');
  c.tick({}, 400);
  const fresh = c.sim.snapshot().cell.position;
  assert.ok(Math.hypot(fresh[0] - level.dispenser.position[0], fresh[2] - level.dispenser.position[2]) < 0.6, 'redelivered at the lab dispenser');
});

test('lockdown: no shot from the ledge east of the EF reaches M or K', () => {
  const c = onLedge();
  for (const [x, z] of [[-10, -31], [-11.5, -36], [-11.5, -27.5]]) {
    c.walk(x, z);
    for (const id of ['M', 'K']) c.aim(H[id].center, {fireSlot: 0});
    assert.deepEqual(c.sim.snapshot().slots, [null, null], `from ${x},${z}`);
  }
  assert.ok(kinds(c.events, 'shot').every((e) => e.field === 'field.ledge'), 'every shot ended on the field');
});

test('lockdown: R1 carried into the neck EF is fried, down for good', () => {
  const c = controls({...level, spawn: {...level.spawn, position: [9.5, -2, 29], yaw: 0}}); // behind R1
  c.walk(8.4, 32.6);
  assert.equal(c.aim(middle(unit(c, 'R1')), {usePressed: true}).holding, 'R1');
  c.tick({}, 20);
  c.walk(9.5, 25.5);
  c.walk(9.5, 22.5);
  assert.ok(!unit(c, 'R1').alive && unit(c, 'R1').knocked, 'fried');
  assert.equal(c.events.find((e) => e.kind === 'robotDown' && e.sourceId === 'R1')?.cause, 'field');
});

test('lockdown: no seam between spaces shows the void (every boundary is walled, glazed or opens into a space)', () => {
  const inside = (p, b) => p.every((v, i) => v > b.min[i] && v < b.max[i]);
  // the torn ceiling over the fallen bay is open on purpose (its deck is drawn above it)
  const torn = level.solids.find((s) => s.id === 'ceiling.hall.void');
  // the exit vestibule behind the door counts as a space (floor to roof)
  const by = (id) => level.solids.find((s) => s.id === id), vf = by('vestibule.floor'), vr = by('vestibule.roof');
  const spaces = [...level.spaces, { id: 'vestibule', min: [vf.min[0], vf.max[1], vr.min[2]], max: [vf.max[0], vr.min[1], vf.max[2]] }];
  // The lined trench opens onto a water mesh exactly spanning this volume.
  // Its actual rendered bounds are checked in tests/chamber/lockdownWater.test.js.
  spaces.push(level.triggers.find(t => t.id === 'hazard.water'));
  const holes = [];
  for (const sp of level.spaces) for (let a = 0; a < 3; a++) for (const sign of [-1, 1]) {
    const u = (a + 1) % 3, v = (a + 2) % 3, plane = sign > 0 ? sp.max[a] : sp.min[a];
    for (let s = sp.min[u] + 0.07; s < sp.max[u]; s += 0.2) for (let t = sp.min[v] + 0.07; t < sp.max[v]; t += 0.2) {
      const p = [0, 0, 0]; p[u] = s; p[v] = t;
      if (a === 1 && sign > 0 && p[0] > torn.min[0] && p[0] < torn.max[0] && p[2] > torn.min[2] && p[2] < torn.max[2]) continue;
      // walking out of the space: a wall face right at the boundary, or (through a doorway or
      // window reveal) another space or a pane within 0.6 m. A solid set back in the slot is a face
      // nobody dresses: the void shows through.
      let closed = false;
      for (let d = 0.03; d <= 0.6; d += 0.05) {
        p[a] = plane + sign * d;
        const solid = level.solids.find((o) => inside(p, o));
        if (solid) { closed = d < 0.05 || solid.surface === 'glass'; break; }
        if (spaces.some((o) => o !== sp && inside(p, { min: o.min.map((x) => x - 0.01), max: o.max.map((x) => x + 0.01) }))) { closed = true; break; }
      }
      if (!closed) holes.push(`${sp.id} ${p.map((x) => x.toFixed(2))}`);
    }
  }
  assert.deepEqual(holes.slice(0, 5), [], `${holes.length} open points`);
});

test('lockdown: flank the sentry through W and X, then recycle it in the hall', () => {
  const c = controls({...level, spawn: {...level.spawn, position: [-7.5, -2, 39]}});
  c.aim(H.W.center, {fireSlot: 0});
  c.aim(H.X.center, {fireSlot: 1});
  assert.ok(c.walk(-9.45, 39).player.position[0] > 9, 'crossed the hall by portal');
  c.walk(9.5, 39);
  c.walk(9.5, 33.5);
  c.walk(8.4, 33.5);
  assert.equal(c.aim(middle(unit(c, 'R1')), {usePressed: true}).holding, 'R1');
  c.tick({}, 20);
  c.walk(6, 36.8);
  assert.equal(c.events.find((e) => e.kind === 'robotDown' && e.sourceId === 'R1')?.cause, 'field');
});

for (const [id, coat] of [['C', 'speed'], ['L', 'bounce']]) {
  test(`lockdown: route ${coat} through the lab grate onto the gauntlet`, () => {
    const c = controls({...level, spawn: {...level.spawn, position: [0, -2, 11]}});
    c.tick({}, 180);
    const painted = (solid) => c.events.some(e => e.kind === 'paint' && e.coat === coat && e.sourceId === solid);
    assert.ok(painted(H[id].solid));
    assert.ok(!painted('deck.gauntlet'));
    c.aim(H[id].center, {fireSlot: 0});
    c.walk(-3.5, 8.8);
    c.aim(H.P.center, {fireSlot: 1});
    c.tick({}, 240);
    assert.ok(painted('deck.gauntlet'));
  });
}

test('lockdown: a normal jump falls short, but the return step allows backtracking to the cell', () => {
  const off = {...level, pourers: []};
  const outbound = controls({...off, spawn: {...level.spawn, position: [-6.5, -2, -13.8]}});
  outbound.tick({moveZ: 1}, 25);
  outbound.tick({moveZ: 1, jumpPressed: true});
  const blocked = outbound.tick({moveZ: 1}, 120);
  assert.ok(blocked.player.position[2] > -16.6 && blocked.player.grounded);
  const back = controls({...off, spawn: {...level.spawn, position: [-5.2, -2, -20], yaw: Math.PI}});
  back.tick({}, 5);
  for (const top of [-1.15, -0.3]) {
    back.tick({moveZ: 1}, 42); // walk up against the riser before jumping
    back.tick({moveZ: 1, jumpPressed: true});
    back.tick({moveZ: 1}, 65);
    const s = back.tick({}, 40);
    assert.ok(Math.abs(s.player.position[1] - 0.9 - top) < 0.001, `landed on ${top} m return step`);
  }
  assert.ok(back.walk(-5.2, -15).player.position[2] > -16);
});
