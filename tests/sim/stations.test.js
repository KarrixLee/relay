import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import {createBoss} from '../../src/sim/boss.js';
import {level} from '../../src/level4.js';
import {controls} from './rig.js';

test('Overload checks both sides of the portal route and preserves the next station through recovery',()=>{
  const events=[];
  const boss=createBoss({...level.boss,strikeRadius:0},{
    stations:level.stations,event:kind=>events.push(kind),segmentBox:()=>null,
  });
  const step=dt=>boss.step(dt,new Vector3(0,1,12),[.3,.9,.3],[]);
  const shoot=(entry,transferred)=>boss.impact({entry,transferred,p:new Vector3(...level.boss.center)});
  boss.reset();
  for(const [round,station] of level.stations.entries()){
    const outlet=level.boss.sequence[round];
    assert.equal(boss.view().feed,station.feed);
    step(4);
    step(2);
    assert.equal(boss.view().phase,'recharge');
    shoot(level.stations[(round+2)%3].feed,outlet);
    assert.equal(events.at(-1),'bossShield');
    shoot(station.feed,level.boss.sequence[(round+1)%3]);
    assert.equal(events.at(-1),'bossShield');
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

test('Overload: the east button cannot summon the center cube',()=>{
  const station=level.stations[1];
  const [x,,z]=station.button.position;
  const c=controls({...level,spawn:{...level.spawn,position:[x,0,z+1]}});
  const s=c.aim(station.button.position,{usePressed:true});
  assert.ok(!s.events.some(e=>e.kind==='button'));
  assert.equal(s.dispenser.state,'stocked');
  assert.equal(s.cell.position[0],level.stations[0].dispenser.position[0]);
});
