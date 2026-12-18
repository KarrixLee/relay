import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {boxUV} from './index.js';

// All plates are drawn in their wall's local XY plane. Positive Z faces the
// arena. Keep the deeper, buckled metal above the player's path.
export function addOverloadWalls(root,m,level){
  const batches=new Map();
  const amber=new THREE.MeshBasicMaterial({color:0xff8436,toneMapped:false});
  const origin=new THREE.Vector3();
  let yaw=0, cover=null;
  function put(mat,g){
    if(!batches.has(mat))batches.set(mat,[]);
    g.rotateY(yaw).translate(origin.x,origin.y,origin.z);
    const part=g.index?g.toNonIndexed():g;
    part.userData.cover=cover;
    batches.get(mat).push(part);
    if(g.index)g.dispose();
  }
  function plate(mat,points,z,depth){
    const shape=new THREE.Shape(points.map(([x,y])=>new THREE.Vector2(x,y)));
    put(mat,new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:false}).translate(0,0,z));
  }
  function beam(mat,x,y,u,v,z,width,depth){
    put(mat,new THREE.BoxGeometry(Math.hypot(u-x,v-y),width,depth)
      .rotateZ(Math.atan2(v-y,u-x)).translate((x+u)/2,(y+v)/2,z));
  }

  // Shield cores retain the full height and footprint at the middle. Split
  // the armour at a diagonal, changing which shoulder is sheared on each.
  for(const {id,min,max} of level.solids){
    if(!id.startsWith('baffle.')&&!id.startsWith('shield.'))continue;
    const x=(min[0]+max[0])/2,z=(min[2]+max[2])/2,h=max[1];
    const a=x*z>0?.32:.12,b=.44-a;
    cover=id;
    origin.set(x,0,z);
    yaw=0;
    plate(m.coated,[[-1.2,0],[1.2,0],[1.2,h-b],[1.2-b,h],[-1.2+a,h],[-1.2,h-a]],-.32,.64);
    for(const front of [-1,1]){
      yaw=front===1?0:Math.PI;
      const l=front===1?a:b,r=front===1?b:a;
      plate(m.spalled,[[-1.16,.24],[.38,.24],[-.24,h-.1],[-1.13+l,h-.1],[-1.16,h-l-.06]],.31,.09);
      plate(m.machine,[[.46,.24],[1.16,.24],[1.16,h-r-.06],[1.13-r,h-.1],[-.16,h-.1]],.31,.086);
      beam(m.coated,-1.2,.11,1.2,.11,.345,.21,.11);
      beam(m.coated,-1.08,h-.54,-.3,h-.54,.4,.16,.02);
      beam(amber,-1,h-.54,-.53,h-.54,.415,.048,.012);
      for(let j=0;j<4;j++)beam(m.coated,.59,.5+j*.105,1.04,.5+j*.105,.398,.055,.02);
    }
  }

  cover=null;
  // Torn service chases with exposed ribs, broken return strips and slack
  // cabling. Leave the planet opening and all doors clear.
  for(const [angle,offset,foot,w,lean] of [
    [0,-10,2.6,2.25,1.6],[0,7,4.3,3.1,-1.25],
    [-Math.PI/2,-6,3.6,3.4,1.85],[-Math.PI/2,9,2.7,1.8,-1.4],
    [Math.PI,-8,2.9,2.8,.8],[Math.PI,6,5.3,3.5,1.5],
    [Math.PI/2,-10,3.1,2.2,.9],
  ]){
    yaw=angle;
    origin.set(offset,0,-14).applyAxisAngle(new THREE.Vector3(0,1,0),yaw);
    plate(m.coated,[[-w,foot+1],[-.6,foot],[0,foot+.3],[.48,foot+.1],[w,foot+2],[w+lean,12],[-w+lean,12]],-.08,.18);
    for(const s of [-1,1]){
      const u=w*s;
      beam(m.machine,.46*u,foot+1.1,.8*u+lean,12,.21,.31,.32);
      beam(m.coated,.54*u,foot+1.1,.89*u+lean,12,.4,.084,.09);
      plate(m.spalled,[[u*.5+lean,12],[u*1.24+lean,12],[u*1.1,foot+2+s*.5],
        [u*.84,foot+2.5],[u*.78,foot+2.2],[u*.7,foot+3.1]],.26,.24);
    }
    beam(m.machine,-w*.8,foot+1.5,w*.7+lean,10.9,.32,.32,.32);
    beam(amber,-w*.8,foot+1.5,(lean-w*.1)*.5,(foot+12.4)*.5,.49,.053,.045);
    for(let k=0;k<2;k++){
      const path=new THREE.CatmullRomCurve3([
        new THREE.Vector3(-w*.86+lean,11.95,.38),new THREE.Vector3(-w*.42,foot+1+k*.55,.9),
        new THREE.Vector3(w*.3,foot+.4+k*.43,.71),new THREE.Vector3(w*.9,foot+3,.33)]);
      put(m.coated,new THREE.TubeGeometry(path,16,.06-k*.02,5,false));
    }
  }
  // Keep four material batches. Collapse just the destroyed triangles and
  // restore their original vertices when the player restarts the chamber.
  const ranges=new Map();
  for(const [material,parts] of batches){
    const mesh=new THREE.Mesh(boxUV(mergeGeometries(parts),material===m.spalled?5:2),material);
    mesh.name='overload.armor.'+material.name;
    mesh.receiveShadow=material!==amber;
    root.add(mesh);
    const attr=mesh.geometry.attributes.position;
    let offset=0;
    for(const g of parts){
      const id=g.userData.cover, count=g.attributes.position.array.length;
      if(id){
        if(!ranges.has(id))ranges.set(id,{hidden:false,parts:[]});
        ranges.get(id).parts.push({attr,offset,original:g.attributes.position.array});
      }
      offset+=count;
      g.dispose();
    }
  }
  return (broken=[])=>{
    for(const [id,state] of ranges){
      const hidden=broken.includes(id);
      if(state.hidden===hidden)continue;
      state.hidden=hidden;
      for(const {attr,offset,original} of state.parts){
        if(hidden)attr.array.fill(0,offset,offset+original.length);
        else attr.array.set(original,offset);
        attr.needsUpdate=true;
      }
    }
  };
}
