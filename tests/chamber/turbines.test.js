import test from 'node:test';
import assert from 'node:assert/strict';
import {Scene,Texture,Raycaster,Vector3} from 'three';
import {createOverload} from '../../src/chamber/overload.js';
import {level} from '../../src/level4.js';

test('both impellers leave open sightlines through the kit wall into a deep exhaust',()=>{
  const chamber=createOverload(new Scene(),level,{low:true,loadModel:null,loadTexture:()=>new Texture()});
  try{
    const root=chamber.root;
    root.updateMatrixWorld(true);
    const frames=root.getObjectsByProperty('name','overload.turbine');
    assert.equal(frames.length,2);
    for(const frame of frames){
      const direction=new Vector3(0,0,-1).transformDirection(frame.matrixWorld);
      let clear=0;
      for(let i=0;i<32;i++){
        const a=i*Math.PI/16;
        const eye=frame.localToWorld(new Vector3(1.2*Math.cos(a),1.2*Math.sin(a),3));
        const [hit]=new Raycaster(eye,direction).intersectObject(root,true);
        if(hit?.object.name==='turbine.duct' && hit.distance>11)clear++;
      }
      assert.ok(clear>=8,'at least a quarter of the sampled rays see the far end');
    }
  }finally{chamber.dispose();}
});
