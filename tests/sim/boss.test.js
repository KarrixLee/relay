import test from 'node:test';
import assert from 'node:assert/strict';
import { level } from '../fixtures/spillway-box.js';
import { controls } from './rig.js';

// Point a floor-to-wall pair at the core. The supply tube sits over the inlet,
// and cover separates the button from the core without obstructing the shots.
function arena(cover = true) {
  const solids = [...level.solids];
  if (cover) solids.push({ id:'cover', surface:'wall', min:[-3.5,0,5.8], max:[-3,4,10] });
  return {
    ...level, solids, pad:undefined,
    spawn:{position:[-1.6,0,8],yaw:0},
    checkpoints:[{id:'safe',min:[-2,0,7],max:[0,2,9],position:[0,0,10],yaw:0}],
    hosts:level.hosts.map(h=>h.id==='C'?{...h,center:[-1,0,4.5]}:h),
    cell:{...level.cell, stocked:true},
    boss:{center:[-4,1.1,5], radius:.85, activateZ:9},
  };
}

test('boss locks the telegraph, shocks an exposed player, then waits at the checkpoint', () => {
  const c = controls(arena(false));
  assert.equal(c.sim.snapshot().boss.phase,'idle');
  const lock = c.tick({},336).boss;
  assert.equal(lock.locked,true);
  assert.ok(Math.abs(lock.target[2]-11)<1e-6);
  const hit = c.tick({},90);
  assert.ok(hit.shock>0 && hit.shock<1);
  const back = c.tick({},60);
  assert.equal(back.checkpoint,'safe');
  assert.equal(back.boss.phase,'idle');
  assert.equal(back.dispenser.state,'stocked');
  assert.ok(c.events.some(e=>e.kind==='shocked'&&e.by==='boss'));
});

test('cover clips the ray, three transferred cells breach the core and power the door', () => {
  const room = arena(), c = controls(room);
  for (const [slot,id] of ['A','C'].entries()) {
    const host = room.hosts.find(h=>h.id===id);
    assert.equal(c.aim(host.center,{fireSlot:slot}).slots[slot]?.hostId,id);
  }
  const shot = c.tick({},430);
  assert.equal(shot.boss.phase,'fire');
  assert.ok(Math.abs(shot.boss.target[2]-5.8)<1e-6);
  assert.equal(shot.shock,0);
  assert.equal(shot.powered,false);
  c.tick({},200);
  assert.equal(c.sim.snapshot().boss.phase,'recharge');
  c.aim(room.button.position,{usePressed:true});
  let end;
  for(let i=0;i<4800;i++) {
    end=c.tick({});
    if(end.boss.phase==='dead') break;
  }
  assert.equal(end.boss.hp,0);
  assert.equal(end.powered,true);
  assert.deepEqual(c.events.filter(e=>e.kind==='bossHit').map(e=>e.hp),[2,1,0]);
  assert.ok(c.events.some(e=>e.kind==='bossShield'));
  assert.ok(!c.events.some(e=>e.kind==='shocked'));
  const reset=c.tick({resetPressed:true});
  assert.equal(reset.boss.hp,3);
  assert.equal(reset.powered,false);
});
