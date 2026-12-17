import test from 'node:test';
import assert from 'node:assert/strict';
import {createSimulation} from '../../src/sim/index.js';
import {level} from '../../src/level.js';

function controls(scene=level) {
  const sim=createSimulation(scene);
  const events=[];
  function tick(input,n=1){
    let s; for(let i=0;i<n;i++){s=sim.step(input);events.push(...s.events);}
    return s;
  }
  function aim(target,extra={}){
    const s=sim.snapshot();
    const [x,y,z]=target.map((a,i)=>a-s.eye.position[i]);
    return tick({yawDelta:Math.atan2(-x,-z)-s.player.yaw,pitchDelta:Math.atan2(y,Math.hypot(x,z))-s.player.pitch,...extra});
  }
  function walk(x,z){
    const [px,,pz]=sim.snapshot().player.position;
    aim([x,sim.snapshot().eye.position[1],z]);
    tick({moveZ:1},Math.round(Math.hypot(x-px,z-pz)*24));
    return tick({},25);
  }
  return {sim,tick,events,aim,walk};
}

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
  const powered=tick({},180);
  assert.equal(powered.powered,true);
  assert.equal(powered.doorFraction,1);
  walk(-5,-6.5);
  assert.ok(walk(-5,-12).won);
  assert.equal(events.filter(e=>e.kind==='transfer').length,1);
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
  const next=aim([-4,1.65,3],{fireSlot:0});
  assert.equal(next.events[0].kind,'invalid');
  assert.equal(next.slots[0].revision,first.slots[0].revision);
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

test('partially open sliding leaves admit center before either side',()=>{
  const center=padFixture(-5,-9.6).tick({moveZ:1},56);
  assert.ok(center.doorFraction>.3&&center.doorFraction<.6);
  assert.ok(center.player.position[2]<-10);
  for(const x of [-5.5,-4.5]){
    const blocked=padFixture(x,-9.6).tick({moveZ:1},56);
    assert.ok(blocked.player.position[2]>=level.door.position[2]+(level.door.leafDepth ?? level.door.depth)/2+.3-1e-6);
  }
});
