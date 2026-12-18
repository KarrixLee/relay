import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,Box3} from 'three';
import {createOverseer} from '../../src/chamber/overseer.js';
import {createImpact} from '../../src/fx/impact.js';
import {createLaserTrail} from '../../src/fx/laserTrail.js';
import {createCraters} from '../../src/fx/craters.js';

test('freeze consumes real time once and reduced motion cancels it',()=>{
  const impact=createImpact();
  impact.trigger([{kind:'bossHit',hp:0}]);
  assert.equal(impact.strength(),1);
  assert.equal(impact.advance(.175),0);
  // then slow motion: the first moments run at 28%, full speed again after 1.6 s
  assert.ok(Math.abs(impact.advance(.02)-.005*.28)<1e-8);
  for(let i=0;i<100;i++) impact.advance(.02);
  assert.equal(impact.advance(.02),.02);
  impact.trigger([{kind:'bossHit',hp:0}]);
  assert.equal(impact.advance(.01,true),.01);
  assert.equal(impact.strength(),0);
});

test('breaking a wall freezes the sweep for 115ms',()=>{
  const impact=createImpact();
  impact.trigger([{kind:'coverBreak'}]);
  assert.equal(impact.advance(.1),0);
  assert.ok(Math.abs(impact.advance(.02)-.005)<1e-8);
});

test('the same nine moving assemblies detach, settle on the floor and reattach on reset',()=>{
  const root=new Group();
  const boss=createOverseer(root,{boss:{center:[0,4,0]}});
  const update=phase=>boss.update({boss:{phase,progress:.5,target:[1,1,9]}},1/60);
  update('recharge');
  const nodes=new Set();
  root.traverse(n=>nodes.add(n));
  for(let i=0;i<180;i++)update('dead');
  assert.equal(root.children.length,10);
  for(const piece of root.children.slice(1)){
    assert.ok(nodes.has(piece));
    const bounds=new Box3().setFromObject(piece,true);
    assert.ok(Math.abs(bounds.min.y)<.03, String(bounds.min.y));
  }
  update('idle');
  assert.equal(root.children.length,1);
  assert.equal(root.children[0].visible,true);
  boss.dispose();
  assert.equal(root.children.length,0);
});

test('the laser wake and molten floor marks cool independently and reset',()=>{
  const root=new Group();
  const trail=createLaserTrail(root,[0,4,0],false);
  const marks=createCraters(root);
  const update=(tick,dt,phase,events=[])=>{
    const state={tick,boss:{phase,target:[tick*.1,0,8]}};
    trail.update(state,dt);
    marks.update(state,{dt,events});
  };
  update(1,.02,'fire');
  update(2,.02,'fire',[{kind:'bossStrike',position:[0,0,7]}]);
  const [sheet,mark]=root.children;
  assert.ok(sheet.geometry.drawRange.count>0 && mark.visible);
  update(100,1,'recharge');
  assert.equal(sheet.geometry.drawRange.count,0);
  assert.ok(mark.visible);
  update(0,.01,'idle');
  assert.equal(mark.visible,false);
  marks.dispose();
  trail.dispose();
  assert.equal(root.children.length,0);
});
