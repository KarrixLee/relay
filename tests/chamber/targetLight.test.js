import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,Vector3} from 'three';
import {createTargetLight} from '../../src/chamber/targetLight.js';
import {level} from '../../src/level4.js';

test('a single light guides the next missing wall in either order, including a replacement station',()=>{
  const root = new Group(), guide = createTargetLight(root,level.hosts,false);
  const mesh = root.getObjectByName('overload.targetLight');
  assert.equal(root.children.length,1);
  const state = {boss:{},slots:[null,null]};
  function check(id, live=true) {
    guide.update(state,live,state.boss.feed,1/60);
    assert.equal(mesh.visible,!!id);
    if(!id)return;
    const host=level.hosts.find(h=>h.id===id);
    assert.ok(mesh.position.distanceTo(new Vector3(...host.center)) < .005);
    assert.ok(mesh.getWorldDirection(new Vector3()).dot(new Vector3(...host.normal)) > .999);
  }
  for (const [i,outlet] of level.boss.sequence.entries()){
    const {feed}=level.stations[i];
    state.boss={feed,outlet};
    check(outlet);
    state.slots=[{hostId:outlet},null];
    check(feed);
    state.boss.feed=level.stations[i+1].feed;
    check(state.boss.feed);
    state.slots=[null,{hostId:state.boss.feed}];
    check(outlet);
    state.slots[0]={hostId:outlet};
    check(null);
    state.slots=[null,null];
    check(null,false);
  }
  guide.dispose();
});
