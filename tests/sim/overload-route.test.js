import test from 'node:test';
import assert from 'node:assert/strict';
import { level } from '../../src/level4.js';
import { controls } from './rig.js';

test('Overload: from arrival to departure, route three cell throws through the shield windows', () => {
  const c = controls(level, { arrival: true });
  c.watch(s => assert.equal(s.shock, 0, 'avoid the sweep as well as the strikes'));
  const read = () => c.sim.snapshot();
  const waitFor = (label, condition, limit = 1200) => {
    for (let i = 0; i < limit; i++) {
      if (condition(read())) return;
      c.tick({});
    }
    const s = read();
    assert.fail(`${label} at tick ${s.tick}, player ${s.player.position}, cell ${s.cell?.position}, phase ${s.boss.phase}`);
  };
  function link(id, slot) {
    const h = level.hosts.find(h => h.id === id);
    const s = c.aim(h.center, { fireSlot: slot });
    assert.equal(s.slots[slot]?.hostId, id, `link ${id} from ${s.player.position}`);
  }
  assert.equal(read().boss.phase, 'idle');
  waitFor('arrival', s => s.lifts.arrival.phase === 'open');
  c.walk(0, 17);
  c.walk(3, 16);
  c.walk(3, 12);
  c.walk(0, 12);
  assert.equal(read().boss.phase, 'aim');
  assert.equal(read().powered, false);
  link('feed', 0);
  link('right', 1);
  c.walk(-2.6, 12.6);
  const pressed = c.aim(level.button.position, { usePressed:true });
  assert.ok(pressed.events.some(e => e.kind === 'button' && e.accepted), 'release stocked cell');
  c.walk(0, 12);
  for (const [round, id] of ['right','left','rear'].entries()) {
    const { x, feed, dispenser } = level.stations[round];
    const side = x < 0 ? -1 : 1;
    assert.equal(read().boss.station, round);
    assert.equal(read().boss.feed, feed);
    if (round) {
      // Stay behind the fields and link both panels from the new stripe.
      c.walk(x, 12.15);
      link(id, 1);
      link(feed, 0);
    }
    // Dodge outward first. Wait for the beam to start sweeping away
    // from the outer stations before returning to the throwing stripe.
    c.face(0, 0);
    for (let i=0; i<=round; i++) {
      const lane = x + (i % 2 ? side * 2.2 : 0);
      waitFor('strike on current lane', s => s.boss.strikes.some(m =>
        m.remaining > .45 && Math.abs(m.x-lane) < 1));
      if (i === 1) c.tick({}, 32);
      c.tick({moveX:i % 2 ? -side : side}, 53);
      c.tick({}, 24);
    }
    waitFor('last strike', () => c.events.filter(e => e.kind === 'bossStrike').length === [1,3,6][round]);
    // Move back before the first sweep catches up to the right lane.
    if (round % 2 === 0) { c.tick({moveX:-side}, 53); c.tick({}, 24); }
    waitFor('open shield', s => s.boss.phase === 'recharge');
    waitFor('replacement grounded', s => s.cell?.grounded);
    assert.ok(Math.abs(read().player.position[0] - x) < .15);
    assert.ok(Math.abs(read().cell.position[0] - dispenser.position[0]) < .15);
    assert.ok(c.aim(read().cell.position, { usePressed:true }).held, 'pick up cell');
    c.face(0, 0);
    c.tick({}, 70);
    assert.equal(read().boss.phase, 'recharge');
    c.tick({usePressed:true});
    waitFor('cell reached core', s => s.boss.hp === 2 - round, 150);
    assert.equal(read().powered, round === 2);
  }
  assert.equal(read().boss.phase, 'dead');
  assert.equal(c.events.filter(e => e.kind === 'bossHit').length, 3);
  assert.equal(c.events.filter(e => e.kind === 'button').length, 1);
  c.walk(11,12.7);
  c.walk(11,10);
  c.walk(level.launchers[0].position[0],10);
  c.face(0,0);
  for (let i=0; i<150 && !c.events.some(e=>e.kind==='launch'); i++) c.tick({moveZ:1});
  assert.ok(c.events.some(e=>e.kind==='launch'));
  waitFor('landing', s => s.player.grounded && s.player.position[2] < 0);
  c.tick({}, 40);
  c.walk(0, -12);
  c.walk(0, -17);
  waitFor('departure', s => s.lifts.exit.phase === 'gone');
  assert.equal(read().won, true);
  assert.ok(!c.events.some(e=>['fall','shocked','burned'].includes(e.kind)));
});

test('Overload: standing behind the feed panel repeatedly gets struck despite beam cover', () => {
  const c = controls({...level, spawn:{...level.spawn, position:[0,0,12]}});
  for (let round = 0; round < 2; round++) {
    let s = c.tick({});
    for (let i = 0; i < 700 && !s.boss.strikes.length; i++) s = c.tick({});
    const mark = s.boss.strikes[0];
    assert.ok(mark && mark.remaining >= .79);
    assert.deepEqual([mark.x, mark.z], [0,12]);
    const start = s.tick;
    while (s.tick - start < 100 && !s.events.some(e => e.kind === 'bossStrike')) {
      assert.equal(s.shock, 0);
      s = c.tick({});
    }
    assert.ok(Math.abs(s.tick - start - 96) <= 1);
    assert.ok(s.events.some(e => e.kind === 'shocked' && e.by === 'boss'));
    assert.equal(s.boss.phase, 'idle');
    assert.deepEqual(s.boss.strikes, []);
  }
});

for (const [id, z] of [['baffle.1', 6], ['shield.1', -7.3]]) {
  test(`Overload: only the live laser breaks ${id}, clearing collision and portal shots until reset`, () => {
    const c = controls({...level, spawn:{...level.spawn, position:[10,0,z]}});
    const box = level.solids.find(s => s.id === id);
    const center = box.min.map((v,i) => (v + box.max[i]) / 2);
    const probe = () => c.aim(center, {fireSlot:0}).events.find(e => e.kind === 'shot').position[0];
    const count = c.sim.colliders().solids;
    assert.ok(probe() > 5);
    const lock = c.tick({},406);
    assert.equal(lock.boss.phase, 'aim');
    assert.deepEqual(lock.boss.broken, []);
    const fire = c.tick({});
    const impact = fire.events.find(e => e.kind === 'coverBreak');
    assert.equal(fire.boss.phase, 'fire');
    assert.equal(impact.sourceId, id);
    assert.deepEqual(impact.position, center);
    assert.deepEqual(fire.boss.broken, [id]);
    assert.equal(c.sim.colliders().solids, count - 1);
    assert.ok(probe() < box.min[0]);
    assert.ok(c.sim.snapshot().shock > 0, 'beam passes through the breach');
    const recovered = c.tick({},20);
    assert.equal(recovered.boss.phase, 'idle');
    assert.deepEqual(recovered.boss.broken, [id]);
    assert.equal(c.events.filter(e => e.kind === 'coverBreak').length, 1);
    assert.deepEqual(c.tick({resetPressed:true}).boss.broken, []);
    assert.equal(c.sim.colliders().solids, count);
    assert.ok(probe() > 5);
  });
}
