import test from 'node:test';
import assert from 'node:assert/strict';
import { level } from '../../src/level4.js';
import { controls } from './rig.js';

function playRoute({lateThrow=false}={}) {
  // The scripted route can't dodge: leave the last-hp reinforcements in their ducts
  // (tests/sim/reinforce.test.js covers them).
  const c = controls({...level, reinforce: undefined, robots: []}, { arrival: true });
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
  c.walk(-3, 16);
  c.walk(-3, 12);
  assert.equal(read().boss.phase, 'aim');
  assert.equal(read().powered, false);
  for (const [round, id] of level.boss.sequence.entries()) {
    const { x, z, feed, supply } = level.stations[round];
    const { dispenser, button } = level.supplies[supply];
    const side = Math.sign(x);
    assert.equal(read().boss.station, round);
    assert.equal(read().boss.feed, feed);
    // Link the elevated outlet on the way across the perimeter.
    if (round) {
      c.walk(-side * 11, 10);
      c.walk(0, 10);
    }
    link(id, 1);
    // On the last crossing bait the triple strike into the back aisle
    // before passing the west supply. Keep to the inside of its pedestal.
    if (round === 2) c.tick({}, 350);
    const aisle = side * (round === 2 ? 10.5 : 11);
    c.walk(aisle, 10);
    c.walk(aisle, z);
    c.walk(x, z);
    link(feed, 0);
    waitFor('open shield', s => s.boss.phase === 'recharge');
    c.walk(x, Math.sign(z)*1.3);
    if (!round) {
      const pressed = c.aim(button.position, { usePressed:true });
      assert.ok(pressed.events.some(e => e.kind === 'button' && e.accepted), 'release stocked cell');
    }
    waitFor('replacement grounded', s => s.cell?.grounded);
    assert.ok(Math.abs(read().cell.position[0] - dispenser.position[0]) < .15);
    assert.ok(c.aim(read().cell.position, { usePressed:true }).held, 'pick up cell');
    c.face(side * Math.PI / 2, .1);
    c.tick({}, 40);
    c.tick({moveX:-side * Math.sign(z)}, Math.round((Math.abs(z)-1.3)*24));
    c.tick({}, 25);
    assert.ok(read().held);
    assert.ok(Math.abs(read().player.position[0] - x) < .15);
    assert.ok(Math.abs(read().player.position[2] - z) < .15);
    c.face(side * Math.PI / 2, 0);
    c.tick({}, 35);
    assert.equal(read().boss.phase, 'recharge');
    if (lateThrow) {
      waitFor('final ticks of recharge', s => s.boss.progress >= .995);
      const shot = c.tick({usePressed:true});
      assert.equal(shot.boss.phase, 'recharge');
      assert.ok(shot.events.some(e => e.kind === 'drop'));
      const afterDeadline = c.tick({}, 6); // 50 ms at 120 Hz
      assert.equal(afterDeadline.boss.phase, 'recharge', 'hold the shield open for the shot');
      assert.equal(read().boss.hp, 3, 'cell is still in flight');
      waitFor('late impact', s => s.boss.hp === 2, 90);
      assert.equal(c.events.filter(e => e.kind === 'bossHit').length, 1);
      return;
    }
    c.tick({usePressed:true});
    waitFor('cell reached core', s => s.boss.hp === 2 - round, 150);
    assert.equal(read().powered, round === 2);
  }
  assert.equal(read().boss.phase, 'dead');
  assert.equal(c.events.filter(e => e.kind === 'bossHit').length, 3);
  assert.equal(c.events.filter(e => e.kind === 'button').length, 1);
  c.walk(-12, -11);
  c.walk(0, -12);
  c.walk(0, -17);
  waitFor('departure', s => s.lifts.exit.phase === 'gone');
  assert.equal(read().won, true);
  assert.ok(!c.events.some(e=>['fall','shocked','burned'].includes(e.kind)));
}

test('Overload: from arrival to departure, route three cell throws through the shield windows', () => playRoute());

test('Overload: a throw in the last 50 ms of recharge scores after the original deadline', () => playRoute({lateThrow:true}));

test('Overload: standing behind the feed panel repeatedly gets struck despite beam cover', () => {
  const c = controls({...level, checkpoints:[], spawn:{...level.spawn, position:[-12,0,4.5]}});
  for (let round = 0; round < 2; round++) {
    let s = c.tick({});
    for (let i = 0; i < 700 && !s.boss.strikes.length; i++) s = c.tick({});
    const mark = s.boss.strikes[0];
    assert.ok(mark && mark.remaining >= .79);
    assert.deepEqual([mark.x, mark.z], [-12,4.5]);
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

for (const [id, z] of [['baffle.1', 12], ['shield.1', -12]]) {
  test(`Overload: only the live laser breaks ${id}, clearing collision and portal shots until reset`, () => {
    const c = controls({...level, spawn:{...level.spawn, position:[9.5,0,z]}});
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

for (const [index,side] of ['east','west'].entries()) {
  test(`Overload: the ${side} launcher clears the tube with a held cell from either edge`, () => {
    const pad = level.launchers[index];
    const [x,,z] = pad.position;
    const direction = index === 0 ? 1 : -1;
    assert.equal(x, direction*10.6);
    assert.equal(z, direction*12.2);
    assert.deepEqual(pad.target, [x,0,-direction*9]);
    for (const offset of [-.7, 0, .7]) {
      const cell = {...level.cell, position:[x+offset,.3,z-direction*.1], stocked:false};
      const spawn = {...level.spawn, position:[x+offset,0,z+direction*1.3]};
      const c = controls({...level, spawn, cell});
      assert.ok(c.aim(cell.position, {usePressed:true}).held);
      c.watch(s => assert.ok(s.held, 'keep the cell through landing'));
      c.face(index*Math.PI,0);
      let s;
      for (let i=0; i<80; i++) {
        s = c.tick({moveZ:1});
        if (s.events.some(e => e.kind === 'launch' && e.sourceId === pad.id)) break;
      }
      assert.ok(s.events.some(e => e.kind === 'launch' && e.sourceId === pad.id));
      const duration = Math.round(pad.time*120);
      s = c.tick({}, duration/2-1);
      assert.ok(s.cell.position[1] > 4 && Math.sign(s.cell.position[0]) === direction);
      s = c.tick({}, duration/2+1);
      assert.ok(s.player.grounded);
      assert.ok(Math.hypot(s.player.position[0]-pad.target[0],s.player.position[2]-pad.target[2]) < .2);
    }
  });
}
