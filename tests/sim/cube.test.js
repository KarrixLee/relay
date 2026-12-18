import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {Matrix4, Quaternion, Vector3} from 'three';
import {level} from '../fixtures/spillway-box.js';
import {controls, fixture, cellBounds, solidPenetration} from './rig.js';

const MM = 1e-3;
let worst = 0; // deepest rendered penetration seen in any scenario
after(() => console.log(`# worst rendered cell penetration: ${(worst * 1000).toFixed(4)} mm`));

// Run until the cell rests, checking the rendered geometry every tick against solids and
// the support (floor top, or plate top = pad.y - padDepth while on the pad).
function settle(c, support, {skip = [], ticks = 300, solids} = {}) {
  // The plate is recessed into the north deck: a powered cell rides below the deck top.
  if (support === level.pad.position[1]) skip = [...skip, 'deck.north'];
  let s;
  for (let i = 0; i < ticks; i++) {
    s = c.tick({});
    const below = s.powered || s.padDepth > 0 ? support - s.padDepth : support;
    const depth = Math.max(below - cellBounds(s.cell).min.y, solidPenetration(s.cell, skip, solids));
    worst = Math.max(worst, depth);
    assert.ok(depth <= MM, `penetration ${depth} at tick ${s.tick}`);
  }
  const rest = support - s.padDepth;
  assert.ok(Math.abs(cellBounds(s.cell).min.y - rest) <= MM, `rests ${cellBounds(s.cell).min.y} vs ${rest}`);
  assert.ok(Math.hypot(...s.cell.velocity) < 1e-6 && s.cell.grounded, 'at rest');
  return s;
}
function pickUp(c) {
  const s = c.aim(c.sim.snapshot().cell.position, {usePressed: true});
  assert.ok(s.held, 'picked up again');
  return s;
}
function holding(scene) {
  const c = controls(scene);
  c.walk(-1, 5.8);
  pickUp(c);
  return c;
}
// Watch every tick of a carry: the rendered cell never overlaps a solid.
function guard(c, skip = []) {
  c.watch(s => {
    if (!s.cell) return;
    const depth = solidPenetration(s.cell, skip);
    worst = Math.max(worst, depth);
    assert.ok(depth <= MM, `held cell overlaps a solid by ${depth} at tick ${s.tick}`);
  });
}

test('horizontal release lands flat and can be picked up again', () => {
  const c = holding();
  guard(c);
  c.face(c.sim.snapshot().player.yaw, 0);
  c.tick({}, 60);
  assert.equal(c.tick({usePressed: true}).held, false);
  settle(c, 0);
  pickUp(c);
});

for (const deg of [-30, -45, -60]) test(`release at pitch ${deg} never sinks`, () => {
  const c = holding();
  guard(c);
  c.face(c.sim.snapshot().player.yaw, deg * Math.PI / 180);
  const q = c.tick({}, 60).cell.quaternion;
  c.tick({usePressed: true});
  settle(c, 0);
  // carried upright: yaw only, so the bottom face is flat
  assert.ok(Math.abs(q[0]) < 1e-9 && Math.abs(q[2]) < 1e-9, `carried tilt ${q}`);
  pickUp(c);
});

test('carried into a wall stays outside it, releases cleanly', () => {
  const c = holding();
  guard(c);
  c.walk(-1, 10.6);
  const s = c.tick({moveZ: 1}, 60);
  assert.ok(s.held, 'still held against the wall');
  assert.ok(cellBounds(s.cell).max.z <= 11 + MM);
  c.tick({usePressed: true});
  settle(c, 0);
  pickUp(c);
});

test('release velocity follows the carried motion, is clamped, and friction stops the slide', () => {
  const c = holding();
  c.face(Math.PI / 2, -0.2); // face -X, toward open deck
  c.tick({}, 40);
  c.tick({moveZ: 1}, 60);
  const thrown = c.tick({moveZ: 1, usePressed: true});
  const speed = Math.hypot(...thrown.cell.velocity);
  assert.ok(speed > 3 && speed <= 6 + 1e-9, `release speed ${speed}`);
  let touch;
  do touch = c.tick({}); while (!touch.cell.grounded);
  const s = settle(c, 0, {ticks: 240});
  const slide = Math.hypot(s.cell.position[0] - touch.cell.position[0], s.cell.position[2] - touch.cell.position[2]);
  assert.ok(slide < 1.5, `slid ${slide} m after touchdown`);
});

test('jump and rapid turns while carrying never push the cell into geometry', () => {
  const c = holding();
  guard(c);
  c.tick({jumpPressed: true});
  const lagging = c.tick({}, 20);
  assert.ok(lagging.held);
  c.tick({}, 100);
  for (let i = 0; i < 32; i++) c.tick({yawDelta: Math.PI / 8});
  const s = c.tick({}, 60);
  // a turn this violent may drop the cell; either way it stays recoverable
  if (s.held) c.tick({usePressed: true});
  settle(c, 0);
  pickUp(c);
});

const linked = () => {
  const c = controls();
  c.aim(level.hosts[0].center, {fireSlot: 0});
  c.aim(level.hosts[1].center, {fireSlot: 1});
  c.walk(-1, 5.8);
  pickUp(c);
  return c;
};

test('carried through A, released on the far deck, picked up again', () => {
  const c = linked();
  guard(c, ['panel.A', 'panel.B']);
  c.walk(-4, 5.8);
  const crossed = c.walk(-4, 1.8);
  assert.ok(crossed.held && crossed.cell.position[1] > 2);
  c.tick({usePressed: true});
  settle(c, 2);
  pickUp(c);
});

test('released while the cell is beyond the opening, it stays on the far side', () => {
  const c = linked();
  guard(c, ['panel.A', 'panel.B']);
  c.walk(-4, 5.8);
  c.walk(-4, 4.1);
  const s = c.tick({}, 30);
  assert.ok(s.held && s.cell.position[2] < -7, 'cell beyond B while player is at A');
  assert.equal(c.events.filter(e => e.kind === 'transfer' && e.sourceId === 'cell').length, 1);
  c.tick({usePressed: true});
  settle(c, 2);
  c.walk(-4, 1.8);
  pickUp(c);
});

test('released on the pressure plate powers it; lifting unpowers; set down again', () => {
  const c = linked();
  c.walk(-4, 5.8);
  c.walk(-4, 1.8);
  c.walk(-.6, -6.5);
  c.aim([-2, 3.62, -6.5], {usePressed: true});
  const s = settle(c, level.pad.position[1], {ticks: 180});
  assert.ok(s.powered);
  assert.ok(Math.abs(cellBounds(s.cell).min.y - (level.pad.position[1] - s.padDepth)) <= MM);
  const lifted = pickUp(c);
  assert.equal(lifted.powered, false);
  assert.ok(c.events.some(e => e.kind === 'unpowered'));
  c.tick({usePressed: true});
  settle(c, 0 + level.pad.position[1], {ticks: 240});
});

// Tall shaft above the room so a falling cube reaches 30+ m/s.
const shaft = fixture({cell: [1, 45, 4.5], solids: level.solids.map(s => s.id === 'ceiling'
  ? {...s, min: [s.min[0], 49, s.min[2]], max: [s.max[0], 49.5, s.max[2]]} : s)});

test('a 36 m/s fall onto the floor does not tunnel', () => {
  const c = controls(shaft);
  let s = c.tick({}, 340);
  const hit = c.events.find(e => e.kind === 'cellImpact');
  assert.ok(hit && hit.speed > 30, `impact ${hit?.speed}`);
  s = settle(c, 0, {solids: shaft.solids});
  assert.ok(Math.abs(s.cell.position[0] - 1) < 1e-6 && Math.abs(s.cell.position[2] - 4.5) < 1e-6);
});

test('a 36 m/s fling out of A into the south wall does not tunnel', () => {
  const c = controls({...shaft, cell: {...level.cell, position: [4, 45, 5]}});
  c.aim(level.hosts[0].center, {fireSlot: 0});
  c.aim(level.hosts[2].center, {fireSlot: 1});
  let fastest = 0;
  c.watch(s => {
    fastest = Math.max(fastest, Math.abs(s.cell.velocity[2]));
    assert.ok(cellBounds(s.cell).max.z <= 11 + MM, `through the south wall at tick ${s.tick}`);
  });
  c.tick({}, 340);
  assert.ok(c.events.some(e => e.kind === 'transfer' && e.sourceId === 'cell'));
  assert.ok(fastest > 30, `wall approach ${fastest} m/s`);
  settle(c, 0, {skip: ['panel.A'], solids: shaft.solids});
});

test('cannot grab the cell through a solid panel', () => {
  const open = fixture({spawn: [-1, 0, 7.2], cell: [-1, 0.3, 5.4]});
  const walled = {...open, solids: [...level.solids, {id: 'test.wall', surface: 'wall', min: [-3, 0, 6], max: [1, 3, 6.2]}]};
  const c = controls(walled);
  assert.equal(c.aim(open.cell.position, {usePressed: true}).held, false);
  assert.ok(!c.events.some(e => e.kind === 'pickup'));
  assert.equal(controls(open).aim(open.cell.position, {usePressed: true}).held, true, 'same reach without the wall');
});

test('glass rail stops a thrown cell and the player', () => {
  const rail = level.solids.find(s => s.id === 'glass.rail');
  const c = controls(fixture({spawn: [-2, 2, -7.6], cell: [-2, 2.3, -6.6]}));
  c.face(Math.PI, 0);
  pickUp(c);
  c.face(Math.PI, -0.5);
  c.tick({}, 40);
  c.watch(s => {
    assert.ok(s.player.position[2] <= rail.min[2] - .3 + 1e-6);
    if (s.cell) assert.ok(cellBounds(s.cell).max.z <= rail.min[2] + MM, `cell into glass at tick ${s.tick}`);
  });
  let s;
  do s = c.tick({moveZ: 1}); while (s.cell.position[2] < -5.2);
  assert.ok(Math.hypot(...c.tick({moveZ: 1, usePressed: true}).cell.velocity) > 3);
  c.tick({moveZ: 1}, 120);
  s = settle(c, 2);
  assert.ok(c.events.some(e => e.kind === 'cellImpact'));
  assert.ok(!c.events.some(e => e.kind === 'dissolve'));
});

const tilt = q => {
  const m = new Matrix4().makeRotationFromQuaternion(new Quaternion(...q)).elements;
  return Math.acos(Math.min(1, Math.max(Math.abs(m[1]), Math.abs(m[5]), Math.abs(m[9]))));
};

test('a cube tilted by a floor-to-wall link settles face down without sinking', () => {
  const c = controls(fixture({cell: [4, 8.5, 5]}));
  c.aim(level.hosts[0].center, {fireSlot: 0});
  c.aim(level.hosts[2].center, {fireSlot: 1});
  let most = 0;
  c.watch(s => { most = Math.max(most, tilt(s.cell.quaternion)); });
  c.tick({}, 180);
  assert.ok(most > 0.5, `max tilt ${most} rad`);
  const s = settle(c, 0, {skip: ['panel.A']});
  assert.ok(tilt(s.cell.quaternion) < 1e-4, `rests tilted ${tilt(s.cell.quaternion)}`);
  c.walk(s.cell.position[0], s.cell.position[2] - 1.4);
  pickUp(c);
});

test('spring carry is stable at 120 Hz: converges without oscillation, yaw follows', () => {
  const c = holding();
  const target = s => {
    const d = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...s.eye.quaternion));
    return new Vector3(...s.eye.position).addScaledVector(d, 1.5);
  };
  const gap = s => new Vector3(...s.cell.position).distanceTo(target(s));
  assert.ok(gap(c.tick({}, 60)) < 1e-3, 'settles at the hold point');
  c.tick({yawDelta: Math.PI / 2});
  const gaps = [];
  for (let i = 0; i < 72; i++) gaps.push(gap(c.tick({})));
  const grows = gaps.filter((g, i) => i && g > gaps[i - 1] + 1e-9).length;
  assert.equal(grows, 0, 'no overshoot after a quarter turn');
  assert.ok(gaps.at(-1) < 1e-3, `gap after 0.6 s ${gaps.at(-1)}`);
  const s = c.tick({});
  const yaw = 2 * Math.atan2(s.cell.quaternion[1], s.cell.quaternion[3]);
  const off = Math.atan2(Math.sin(yaw - s.player.yaw), Math.cos(yaw - s.player.yaw));
  assert.ok(Math.abs(off - Math.round(off / (Math.PI / 2)) * Math.PI / 2) < 1e-3, 'yaw aligned to the player');
  assert.ok(tilt(s.cell.quaternion) < 1e-9);
});

test('a cell resting on floor host C does not stop a portal opening beside or under it', () => {
  // cell sits on C near its west edge; spawn on C's east side looking at the free floor
  const c = controls(fixture({spawn: [5.4, 0, 6.6], cell: [3.0, 0.3, 5]}));
  c.tick({}, 30);
  assert.ok(c.aim(level.hosts[0].center, {fireSlot: 0}).slots[0], 'A placed');
  // aim at free floor 0.8 m from the cell: the 1 x 1.4 opening will overlap the cell's footprint
  const s = c.aim([3.7, 0, 5], {fireSlot: 1});
  assert.equal(s.slots[1]?.hostId ?? s.slots[1]?.id, 'C', 'portal opens on C despite the cell');
  // the cell above the opening falls through it, once, and never ends inside geometry
  c.tick({}, 240);
  assert.equal(c.events.filter(e => e.kind === 'transfer' && e.sourceId === 'cell').length, 1);
  assert.ok(solidPenetration(c.sim.snapshot().cell) <= 0.001);
});

test('aiming straight at the cell is still blocked by the cell', () => {
  const c = controls(fixture({spawn: [5.4, 0, 6.6], cell: [4, 0.3, 5]}));
  c.tick({}, 30);
  const s = c.aim([4, 0.3, 5], {fireSlot: 1});
  assert.equal(s.slots[1], null);
  assert.ok(c.events.some(e => e.kind === 'shot' && e.result === 'rejected'));
});

for(const [z, floor] of [[4.3,2],[4.6,0]]) test(`dropping across a wall rim at z=${z} leaves the link replaceable`,()=>{
  const c=linked();
  c.walk(-4,5.8);
  c.walk(-4,z);
  c.tick({},30);
  const drop=c.tick({usePressed:true});
  assert.equal(drop.held,false);
  assert.ok(Math.abs(drop.cell.position[2]-(floor===2?-9:3))<.31, 'cell at the mouth of the opening');
  c.tick({},40);
  const busy=c.aim(level.hosts[2].center,{fireSlot:0});
  assert.equal(busy.slots[0].hostId,'A','link protected while collision bounds straddle the host');
  const s=c.tick({},199);
  assert.ok(s.cell.grounded,'cell settles clear of the bottom rim');
  assert.ok(Math.abs(cellBounds(s.cell).min.y-floor)<MM);
  assert.ok(solidPenetration(s.cell)<MM);
  assert.equal(c.aim(level.hosts[2].center,{fireSlot:0}).slots[0].hostId,'C');
});

test('a cell left hanging past a ledge edge tips over it, falls and settles flat on the floor', () => {
  const ledge = { id: 'test.ledge', surface: 'prop', min: [-6, 0, 4], max: [-5, 1, 5] };
  const lvl = { ...level, solids: [...level.solids, ledge], cell: { ...level.cell, position: [-4.85, 1.3, 4.5], stocked: false } };
  const c = controls(lvl);
  let tilted = 0;
  for (let i = 0; i < 360; i++) { const s = c.tick({}); tilted = Math.max(tilted, new Quaternion().fromArray(s.cell.quaternion).angleTo(new Quaternion())); }
  const s = c.tick({}, 60), b = cellBounds(s.cell);
  assert.ok(tilted > 0.5, `it rolled over the edge (${tilted.toFixed(2)} rad)`);
  assert.ok(s.cell.grounded && Math.abs(b.min.y) < MM && b.min.x > -5 - MM, 'on the floor beside the ledge');
  const up = new Vector3(0, 1, 0).applyQuaternion(new Quaternion().fromArray(s.cell.quaternion));
  assert.ok(Math.max(Math.abs(up.x), Math.abs(up.y), Math.abs(up.z)) > 0.999, 'a face down');
  assert.ok(solidPenetration(s.cell) < MM);
});

test('the free cell is solid to the player: walking into it pushes it, and it can be stood on', async () => {
  const { level } = await import('../fixtures/spillway-box.js');
  const c = controls({ ...level, cell: { ...level.cell, position: [0, 0.3, 6.5], stocked: false } });
  c.tick({}, 60);
  const start = c.sim.snapshot().player.position;
  c.aim([0, start[1], 0]);
  for (let i = 0; i < 240; i++) c.tick({ moveZ: 1 });
  const s = c.sim.snapshot(), cell = s.cell.position;
  const gap = Math.hypot(s.player.position[0] - cell[0], s.player.position[2] - cell[2]);
  assert.ok(gap > 0.55, `stopped against the cell (centres ${gap.toFixed(2)} m apart)`);
  assert.ok(cell[2] < 6.5 - 1, `walking into it pushes it (z ${cell[2].toFixed(2)})`);
  // a jump onto it lands on its top
  for (let i = 0; i < 80; i++) c.tick({ moveZ: 1, jumpPressed: i === 0 });
  const up = c.tick({}, 60).player;
  assert.ok(up.grounded && up.position[1] > 0.6 + 0.85, `standing on the cell (y ${up.position[1].toFixed(2)})`);
});
