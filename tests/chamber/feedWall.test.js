import test from 'node:test';
import assert from 'node:assert/strict';
import {createOverload} from '../../src/chamber/overload.js';
import {createSimulation} from '../../src/sim/index.js';
import {Group,MeshBasicMaterial,Scene,Texture} from 'three';
import {addFeedWall} from '../../src/chamber/feedWall.js';
import {level} from '../../src/level4.js';

test('all four white walls lose one light and grow cracks on each hit, vanish on the fifth and reset',()=>{
  for(const [i,{feed}] of level.stations.entries()){
    const host=level.hosts.find(h=>h.id===feed);
    const frame=new Group();
    const update=addFeedWall(frame,host,{host:new MeshBasicMaterial(),trim:new MeshBasicMaterial()},i);
    const cracks=frame.getObjectByName('wall.cracks'), lamps=frame.getObjectByName('wall.health');
    let last=-1;
    for(let hp=5;hp>0;hp--){
      update(hp);
      assert.ok(frame.visible);
      assert.equal(lamps.geometry.drawRange.count,36*hp);
      assert.ok(cracks.geometry.drawRange.count>last);
      last=cracks.geometry.drawRange.count;
    }
    update(0);
    assert.equal(frame.visible,false);
    update(5);
    assert.ok(frame.visible);
    assert.equal(cracks.visible,false);
    assert.equal(lamps.geometry.drawRange.count,lamps.geometry.index.count);
  }
});

test('broken walls leave no static host and the stripe follows the next intact wall',()=>{
  const chamber=createOverload(new Scene(),level,{loadModel:null,loadTexture:()=>new Texture(),low:true});
  try {
    const state=createSimulation(level).snapshot();
    const shell=chamber.root.getObjectByName('blockout.host');
    const stripe=chamber.root.getObjectByName('overload.throwStripe');
    for(const [i,station] of level.stations.entries()){
      assert.ok(!shell.userData.hosts.includes(station.feed));
      state.boss.station=i;
      chamber.update(state,1/60);
      assert.deepEqual(stripe.position.toArray(),[station.x,0,station.z]);
      const face=chamber.root.getObjectByName('panel.'+station.feed);
      assert.ok(face.visible);
      state.boss.durability[i]=0;
      state.boss.failed=i===3;
      chamber.update(state,1/60);
      assert.equal(face.visible,false);
    }
    assert.equal(stripe.visible,false);
  }finally{chamber.dispose();}
});
