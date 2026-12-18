import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { createRubble } from '../../src/fx/rubble.js';

const broken = side => ({kind:'coverBreak', sourceId:'baffle.'+side, position:[7*side,1.6,4.2]});

for (const calm of [false,true]) {
  test(`broken cover scatters persistent debris in one batch (calm=${calm})`, () => {
    const root = new Group();
    const fx = createRubble(root,calm);
    const update = (tick,events=[]) => fx.update({tick},{events,dt:1/60});
    const [mesh] = root.children;
    assert.ok(mesh.isInstancedMesh);
    update(2,[{kind:'bossHit',hp:1,position:[0,4,0]}]);
    assert.equal(mesh.count,0);

    update(4,[broken(1)]);
    assert.ok(mesh.count>1);
    const positions = () => mesh.instanceMatrix.array.slice(0,mesh.count*16);
    const initial = positions();
    for(let i=1;i<=660;i++) update(4+i*2);
    assert.ok(mesh.count>1,'large pieces remain after eleven seconds');
    const settled = positions();
    assert.ok(settled.every(Number.isFinite));
    assert.notDeepEqual(settled,initial);
    for(let i=1;i<=60;i++) update(1324+i*2);
    assert.deepEqual(positions(),settled,'settled pieces stop moving');

    const count = mesh.count;
    update(1446,[broken(-1)]);
    assert.ok(mesh.count>count,'another broken wall adds debris');
    assert.equal(root.children.length,1);
    update(0);
    assert.equal(mesh.count,0,'restart clears all pieces');
    fx.dispose();
    assert.equal(root.children.length,0);
  });
}

test('each barrier releases eight wall-sized plates within a fixed budget',()=>{
  const root=new Group(), fx=createRubble(root);
  const [mesh]=root.children;
  const capacity=mesh.instanceMatrix.count;
  for(let tick=1;tick<=8;tick++){
    const start=mesh.count;
    fx.update({tick},{events:[tick<=4?broken(1):{kind:'coverBreak',sourceId:'panel.feed',position:[7.5,1.4,3.3]}],dt:0});
    const a=mesh.instanceMatrix.array;
    let plates=0;
    for(let i=start;i<mesh.count;i++){
      const width=Math.hypot(...a.slice(i*16,i*16+3));
      const depth=Math.hypot(...a.slice(i*16+8,i*16+11));
      if(width>1.4 && depth>.9)plates++;
    }
    assert.equal(plates,8);
  }
  assert.equal(mesh.count,capacity);
  assert.ok(capacity<=256);
  fx.dispose();
});
