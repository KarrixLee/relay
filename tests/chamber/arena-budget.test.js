import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Matrix4 } from 'three';
import { wallFace } from '../../src/chamber/labKit.js';
import { createOverseer } from '../../src/chamber/overseer.js';
import { level } from '../../src/level4.js';

test('arena panels retain their outward face and closed back along all four walls',()=>{
  for(const a of [0,2]) for(const sign of [-1,1]){
    const parts=[];
    wallFace({a,sign,plane:14*sign,rect:[0,4,0,4],space:level.spaces[0],solid:{id:'budget'}},
      (role,g)=>parts.push([role,g]),{arena:true,damage:()=>.05});
    const tiles=parts.filter(([role,g])=>role==='panel' && !g.index && g.attributes.position.count===60);
    assert.ok(tiles.length);
    for(const [,tile] of tiles){
      const {position,normal}=tile.attributes;
      // Triangle order may be reversed to accommodate either wall axis.
      let min=Infinity,max=-Infinity;
      for(let i=0;i<position.count;i++){
        const d=sign*position.getComponent(i,a);
        if(normal.getComponent(i,a)*sign>.99)max=Math.max(d,max);
        if(normal.getComponent(i,a)*sign<-.99)min=Math.min(d,min);
      }
      assert.ok(Math.abs(max-min-.03)<.00001);
    }
    for(const [,g] of parts)g.dispose();
  }
});

test('the live shell uses four instanced finishes that follow all six articulated plates',()=>{
  const root=new Group();
  const boss=createOverseer(root,level);
  const update=phase=>boss.update({boss:{phase,progress:.5,target:[1,2,10]}},1/30);
  for(const phase of ['aim','recharge','dead','aim']){
    update(phase);
    root.updateMatrixWorld(true);
    const batches=[];
    root.traverseVisible(o=>{if(o.isInstancedMesh)batches.push(o)});
    assert.equal(batches.length,phase==='dead'?0:4);
    for(const mesh of batches){
      assert.equal(mesh.count,6);
      const pieces=[];
      root.traverse(o=>{if(o.geometry===mesh.geometry && !o.isInstancedMesh)pieces.push(o)});
      assert.equal(pieces.length,6);
      for(const [i,piece] of pieces.entries()){
        const posed=new Matrix4();
        mesh.getMatrixAt(i,posed);
        posed.premultiply(mesh.matrixWorld);
        assert.ok(posed.elements.every((n,j)=>Math.abs(n-piece.matrixWorld.elements[j])<1e-5));
      }
    }
  }
  boss.dispose();
});
