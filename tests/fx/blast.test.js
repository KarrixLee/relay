import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, PerspectiveCamera } from 'three';
import { createBlastKick } from '../../src/fx/laserKick.js';
import { createBlast } from '../../src/fx/blast.js';

const cover={kind:'coverBreak',position:[7,1.6,4.2]};
const death={kind:'bossHit',hp:0,position:[0,4,-2]};
test('the finale has four distinct kicks, all suppressed with reduced motion',()=>{
  const kick=createBlastKick();
  const pulse=(dt,events=[],calm=false)=>kick(new PerspectiveCamera(),{dt,events},calm);
  const small=pulse(0,[cover]);
  assert.ok(small>0 && small<pulse(0,[death]));
  const dip=pulse(.46);
  assert.ok(pulse(.021)>dip);
  const lull=pulse(.60);
  assert.ok(pulse(.025)>lull);
  const settling=pulse(.83);
  assert.ok(pulse(.02)>settling);
  assert.equal(pulse(1.5),0);
  assert.equal(pulse(0,[death],true),0);
  assert.equal(pulse(.33),0);
});

test('blast pool separates the core detonation from simultaneous broken cover and clears on restart',()=>{
  const root=new Group();
  const fx=createBlast(root,false,[0,4,0]);
  const update=(tick,events,dt=.01)=>fx.update({tick},{dt,events});
  const visible=()=>root.children.filter(c=>c.visible);
  update(10,[{...death,hp:1}]);
  assert.equal(visible().length,1);
  assert.equal(visible()[0].material.uniforms.finale.value,false);
  update(20,[],4.6);
  assert.equal(visible().length,0);
  update(30,[cover,death]);
  assert.deepEqual(visible().map(m=>m.position.toArray()),[cover.position,[0,4,0]]);
  update(31,[],5);
  assert.equal(visible().length,2);
  update(32,[],2);
  assert.equal(visible().length,1);
  update(33,[],3);
  assert.equal(visible().length,0);
  update(50,[death]);
  update(0,[]);
  assert.equal(visible().length,0);
  fx.dispose();
  assert.equal(root.children.length,0);
});

test('late rumble preserves aim, holds during hit stop and settles without residual drift',()=>{
  for(const [event,time,duration] of [[cover,1,1.45],[{...death,hp:1},1,1.45],[death,3.2,3.8]]){
    const kick=createBlastKick();
    function pose(dt,events=[]){
      const camera=new PerspectiveCamera();
      kick(camera,{dt,events});
      assert.ok(Math.abs(camera.quaternion.x)+Math.abs(camera.quaternion.y)<1e-10);
      return camera.position;
    }
    pose(0,[event]);
    const late=pose(time);
    assert.ok(late.length()>.001);
    assert.deepEqual(pose(0),late);
    assert.equal(pose(duration-time+.001).length(),0);
  }
});
