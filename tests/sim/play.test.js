import test from 'node:test';
import assert from 'node:assert/strict';
import {Quaternion,Vector3} from 'three';
import {level} from '../fixtures/spillway-box.js';
import {controls} from './rig.js';

for(const slot of [0,1])test('solve with near slot '+slot,()=>{
  const {tick,events,aim,walk}=controls();
  aim(level.hosts[0].center,{fireSlot:slot});
  const linked=aim(level.hosts[1].center,{fireSlot:1-slot});
  assert.ok(linked.slots.every(Boolean));
  walk(-1,5.8);
  assert.ok(aim(level.cell.position,{usePressed:true}).held);
  walk(-4,5.8);
  const crossed=walk(-4,1.8);
  assert.ok(crossed.held);
  assert.ok(crossed.player.position[1]>2);
  assert.ok(crossed.cell.position[1]>2);
  walk(-.6,-6.5);
  aim([-2,3.62,-6.5],{usePressed:true});
  const powered=tick({},220);
  assert.equal(powered.powered,true);
  assert.equal(powered.doorFraction,1);
  walk(-.6,-8); walk(-5,-8); // round the cell on the pad: it is solid
  assert.ok(walk(-5,-12).won);
  // The held cell crosses on its own event: exactly one crossing per body.
  assert.equal(events.filter(e=>e.kind==='transfer'&&e.sourceId==='player').length,1);
  assert.equal(events.filter(e=>e.kind==='transfer'&&e.sourceId==='cell').length,1);
  assert.equal(events.filter(e=>e.kind==='won').length,1);
  assert.equal(tick({resetPressed:true}).won,false);
});

test('invalid shots, lone solid panel and hazard recovery',()=>{
  const {tick,events,aim,walk}=controls();
  assert.equal(aim([0,8,0],{fireSlot:0}).slots[0],null);
  aim(level.hosts[0].center,{fireSlot:0});
  walk(-4,5.8);
  assert.ok(walk(-4,2).player.position[2]>=3.3-1e-6);
  tick({resetPressed:true});
  walk(0,-3);
  assert.ok(events.some(e=>e.kind==='fall'));
});

test('floor opening redirects falling player into far chamber',()=>{
  const {aim,walk,tick,events}=controls();
  walk(4,5);
  aim(level.hosts[1].center,{fireSlot:1});
  aim(level.hosts[2].center,{fireSlot:0});
  const result=tick({},65);
  assert.ok(events.some(e=>e.kind==='transfer'));
  assert.ok(result.player.velocity[2]>3);
});

test('walking across C catches its rim and exits the far wall instead of falling through the deck',()=>{
  const {aim,walk,tick,events}=controls();
  walk(4,8);
  aim(level.hosts[1].center,{fireSlot:1});
  aim(level.hosts[2].center,{fireSlot:0});
  aim([4,1.62,5]);
  tick({moveZ:1},120);
  assert.ok(events.some(e=>e.kind==='transfer'));
  assert.ok(!events.some(e=>e.kind==='fall'));
});

test('level eye shot snaps to A, outside wall tolerance preserves previous link',()=>{
  const {aim}=controls();
  const first=aim([-4,1.62,3],{fireSlot:0});
  assert.equal(first.slots[0].hostId,'A');
  assert.equal(aim([-4,2.0,3],{fireSlot:0}).slots[0].hostId,'A','a near miss still opens on A');
  const kept=aim([-4,1.62,3],{fireSlot:0});
  const next=aim([-4,2.5,3],{fireSlot:0});
  assert.equal(next.events[0].kind,'invalid');
  assert.equal(next.slots[0].revision,kept.slots[0].revision);
});

function padFixture(x,z){
  return controls({...level,spawn:{...level.spawn,position:[x,2,z]},
    cell:{...level.cell,position:[-2,2.3,-6.5]}});
}

test('pad follows supported cell, remains stable and releases when cell lifted',()=>{
  const {tick,aim,events}=padFixture(-2,-5.1);
  for(let i=1;i<=200;i++){
    const s=tick({});
    assert.ok(Math.abs(s.cell.position[1]-2.3+s.padDepth)<1e-8);
    assert.equal(s.powered,i>=12);
  }
  assert.equal(tick({}).padDepth,.04);
  assert.equal(events.filter(e=>e.kind==='powered').length,1);
  const lifting=aim([-2,2.26,-6.5],{usePressed:true});
  assert.ok(lifting.held&&!lifting.powered);
  const closed=tick({},100);
  assert.equal(closed.doorFraction,0);
  assert.equal(closed.padDepth,0);
});

test('door half-turn eases to a stop before the leaves start moving',()=>{
  const {tick}=padFixture(-2,-5.1);
  tick({},11); // the pad powers on the twelfth support tick
  const quarter=tick({},9);
  assert.ok(quarter.doorTurn>0 && quarter.doorTurn<.2);
  assert.equal(tick({},9).doorTurn,.5);
  const turn=tick({},18);
  assert.equal(turn.doorTurn,1);
  assert.equal(turn.doorFraction,0);
  assert.equal(tick({},4).doorFraction,0);
  const early=tick({},10).doorFraction;
  assert.ok(early>0 && early<.2);
  assert.equal(tick({},11).doorFraction,.5);
  assert.equal(tick({},21).doorFraction,1);
  const reset=tick({resetPressed:true});
  assert.equal(reset.doorTurn,0);
  assert.equal(reset.doorFraction,0);
});

test('partially open sliding leaves admit center before either side',()=>{
  const center=padFixture(-5,-9.6).tick({moveZ:1},78);
  assert.ok(center.doorFraction>.6&&center.doorFraction<.8);
  assert.ok(center.player.position[2]<-10);
  for(const x of [-5.5,-4.5]){
    const blocked=padFixture(x,-9.6).tick({moveZ:1},78);
    assert.ok(blocked.player.position[2]>=level.door.position[2]+(level.door.leafDepth ?? level.door.depth)/2+.3-1e-6);
  }
});

test('a shot over the other opening replaces it, and C closes both',()=>{
  const {aim,tick,events}=controls();
  aim(level.hosts[0].center,{fireSlot:0});
  const s=aim(level.hosts[0].center,{fireSlot:1});
  assert.equal(s.slots[0],null);
  assert.equal(s.slots[1].hostId,level.hosts[0].id);
  assert.ok(events.some(e=>e.kind==='closed'&&e.slot===0));
  aim(level.hosts[1].center,{fireSlot:0});
  const closed=tick({closePressed:true});
  assert.deepEqual(closed.slots,[null,null]);
});

test('a wall-to-floor crossing reports the camera roll it dropped, around the gaze only',()=>{
  const {aim,walk,events}=controls();
  aim(level.hosts[0].center,{fireSlot:0});
  aim(level.hosts[2].center,{fireSlot:1});
  walk(-4,5.8);
  walk(-4,1.8);
  const t=events.find(e=>e.kind==='transfer'&&e.sourceId==='player');
  assert.ok(t?.roll,'player transfer carries roll');
  const q=new Quaternion(...t.roll), fwd=new Vector3(0,0,-1).applyQuaternion(q);
  assert.ok(fwd.distanceTo(new Vector3(0,0,-1))<0.02,'roll keeps the gaze (within the 0.8 degree pitch clamp)');
  assert.ok(Math.abs(q.w)<0.75,'a 90 degree roll is dropped here');
});
