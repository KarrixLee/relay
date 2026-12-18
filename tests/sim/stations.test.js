import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import {createBoss} from '../../src/sim/boss.js';
import {level} from '../../src/level4.js';
import {controls} from './rig.js';

test('Overload checks both sides of the portal route and preserves the next station through recovery',()=>{
  const events=[];
  const boss=createBoss({...level.boss,strikeRadius:0},{
    stations:level.stations,event:(kind,id,p,extra)=>events.push({kind,...extra}),segmentBox:()=>null,
  });
  const step=dt=>boss.step(dt,new Vector3(0,1,12),[.3,.9,.3],[]);
  const shoot=(entry,transferred)=>boss.impact({entry,transferred,p:new Vector3(...level.boss.center)});
  boss.reset();
  for(const [round,station] of level.stations.slice(0,3).entries()){
    const outlet=level.boss.sequence[round];
    assert.equal(boss.view().feed,station.feed);
    step(4);
    step(2);
    assert.equal(boss.view().phase,'recharge');
    shoot(level.stations[(round+2)%3].feed,outlet);
    assert.equal(events.at(-1).kind,'bossRoute');
    assert.equal(events.at(-1).reason,'feed');
    shoot(station.feed,level.boss.sequence[(round+1)%3]);
    assert.equal(events.at(-1).kind,'bossRoute');
    assert.equal(events.at(-1).reason,'outlet');
    assert.equal(boss.view().hp,3-round);
    shoot(station.feed,outlet);
    assert.equal(boss.view().hp,2-round);
    if(!boss.dead){
      step((round?6:4)-.01);
      assert.equal(boss.view().phase,'hit');
      boss.recover();
      assert.equal(boss.station,round+1);
    }
  }
  assert.equal(boss.dead,true);
  assert.equal(boss.station,2);
  boss.reset();
  assert.equal(boss.station,0);
});

function arena(x,cell,z=1){
  return controls({...level,spawn:{...level.spawn,position:[x,0,z]},
    boss:{...level.boss,strikeRadius:0},cell:cell?{...level.cell,position:cell,stocked:false}:level.cell});
}

for(const [i,supply] of level.supplies.entries()){
  test('Overload: first delivery from '+supply.name,()=>{
    const c=arena(supply.button.position[0]);
    const s=c.aim(supply.button.position,{usePressed:true});
    assert.equal(s.dispenser.state,'dispensing');
    assert.equal(s.dispenser.supply,i);
    assert.equal(c.tick({},220).cell.position[0],supply.x);
  });
}

test('Overload: a continuous laser disables only its target for exactly five seconds',()=>{
  const cap=level.supplies[0].button.position;
  const c=arena(cap[0]);
  assert.deepEqual(c.tick({},407).dispenser.disabled,[0,0]);
  assert.deepEqual(c.tick().dispenser.disabled,[5,0]);
  const s=c.aim(cap,{usePressed:true});
  assert.equal(s.events.find(e=>e.kind==='button').accepted,false);
  assert.equal(s.dispenser.state,'stocked');
  const last=c.tick({},598);
  assert.deepEqual(last.dispenser.disabled,[1/120,0]);
  assert.deepEqual(c.tick().dispenser.disabled,[0,0]);
  assert.equal(c.events.filter(e=>e.kind==='pillarDisabled').length,1);
});

for(const held of [true,false]){
  test('Overload: laser vaporizes a '+(held?'held':'loose')+' cell and restocks',()=>{
    const position=held?[6,.3,10.5]:[6.75,.3,13.5];
    const c=arena(6,position,12);
    if(held){
      c.aim(position,{usePressed:true});
      c.face(.46,-.22);
    }
    const before=c.tick({},held?405:407);
    assert.equal(before.held,held);
    assert.ok(before.cell);
    const hit=c.tick();
    assert.equal(hit.cell,null);
    assert.equal(hit.held,false);
    assert.equal(hit.events.find(e=>e.kind==='dissolve').reason,'laser');
    assert.equal(c.tick({},380).cell.phase,'free');
  });
}

test('Overload: a low portal panel protects the cell behind it',()=>{
  const c=arena(-12,[-13.45,.3,3.7],3.3);
  const s=c.tick({},430);
  assert.ok(s.cell);
  assert.equal(s.boss.phase,'fire');
  assert.ok(Math.abs(s.boss.target[0])<9);
});

test('Overload: a pending drop transfers to the live tube on outage',()=>{
  const cap=level.supplies[0].button.position;
  const c=arena(cap[0]);
  c.tick({},406);
  assert.equal(c.aim(cap,{usePressed:true}).dispenser.state,'dispensing');
  const s=c.tick();
  assert.equal(s.dispenser.supply,1);
  assert.equal(s.cell.position[0],level.supplies[1].x);
  assert.equal(c.tick({},260).cell.phase,'free');
});

test('Overload: the boss targets a nearby pillar from off-axis but ignores one beyond three metres',()=>{
  const [x]=level.supplies[1].button.position;
  const far=arena(x,null,3.5);
  assert.equal(far.tick({},408).boss.targetSupply,null);
  const c=arena(x,null,2.7);
  const lock=c.tick({},360);
  assert.equal(lock.boss.targetSupply,1);
  assert.ok(Math.abs(lock.boss.target[2])<.01);
  assert.deepEqual(c.tick({},48).dispenser.disabled,[0,5]);
});

test('Overload: each volley removes one point, then destroys the host and clears its portal',()=>{
  const c=arena(-12,null,3.3);
  const host=level.hosts.find(h=>h.id===level.stations[0].feed);
  assert.equal(c.aim(host.center,{fireSlot:0}).slots[0]?.hostId,host.id);
  const first=c.tick({},430);
  assert.equal(first.boss.durability[0],4);
  const after=c.tick({},4*1404);
  assert.equal(after.boss.durability[0],0);
  assert.equal(c.events.filter(e=>e.kind==='panelHit'&&e.station===0).length,5);
  assert.equal(after.slots[0],null);
  assert.ok(after.boss.broken.includes(host.solid));
  assert.equal(after.boss.station,1);
  assert.equal(c.aim(host.center,{fireSlot:0}).slots[0],null);
});

test('Overload: five overhead volleys covering every panel force a retry and reset restores all hosts',()=>{
  // Widen the impact footprint so one strike exercises every host at once.
  const c=controls({...level,spawn:{...level.spawn,position:[0,0,12]},boss:{...level.boss,strikeRadius:25}});
  const failed=c.tick({},4000);
  assert.equal(failed.boss.failed,true);
  assert.equal(c.events.filter(e=>e.kind==='shocked').length,4,'final strike ends the run without a respawn');
  assert.deepEqual(failed.boss.durability,[0,0,0,0]);
  assert.equal(c.events.filter(e=>e.kind==='bossStrike').length,5);
  assert.equal(c.tick({moveX:1}).tick,failed.tick);
  const restart=c.tick({resetPressed:true});
  assert.equal(restart.boss.failed,false);
  assert.deepEqual(restart.boss.durability,[5,5,5,5]);
  assert.deepEqual(restart.boss.broken,[]);
});

test('Overload: cross the arena and operate the other button during an outage',()=>{
  const [west,east]=level.supplies;
  const c=arena(east.button.position[0]-2,null,1.55);
  assert.equal(c.tick({},320).boss.targetSupply,1);
  // Leave the locked target and run between the low walls and central base.
  c.walk(4,1.55);
  c.walk(2.5,2.5);
  c.walk(-2.5,2.5);
  c.walk(-4,1.5);
  c.walk(west.button.position[0],1);
  const s=c.aim(west.button.position,{usePressed:true});
  assert.ok(s.dispenser.disabled[1]>0);
  assert.equal(s.dispenser.state,'dispensing');
  assert.equal(c.tick({},220).cell.position[0],west.x);
});
