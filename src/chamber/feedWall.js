import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {boxUV} from './index.js';

// Build four branching fractures once. Reveal a new one with each hit.
function fractures(index) {
  const vertices=[], ends=[0];
  let seed=97+index;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  function crack(x,y,dx,dy,width,n){
    for(let i=0;i<n;i++){
      const nx=x+dx+(random()-.5)*.14, ny=y+dy+(random()-.5)*.14;
      if(Math.abs(nx)>1.195||Math.abs(ny)>1.395)break;
      const k=width*(1-i/n)/Math.hypot(nx-x,ny-y);
      const u=(ny-y)*k,v=(x-nx)*k;
      vertices.push(x-u,y-v,.002,x+u,y+v,.002,nx-u,ny-v,.002,
        nx-u,ny-v,.002,x+u,y+v,.002,nx+u,ny+v,.002);
      if(n>5 && i%3===1)crack(nx,ny,-dy*.75,dx*.75,width*.5,4);
      x=nx;y=ny;
    }
  }
  for(const [x,y] of [[-1,1],[1,-1],[1,1],[-1,-1]]){
    crack(x*1.18,y*1.05,-x*.092,-y*.09,.024,13);
    crack(x*.97,y*1.39,-x*.04,-y*.12,.014,10);
    ends.push(vertices.length/3);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  const mesh=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({color:0x251e24,side:THREE.DoubleSide}));
  return {mesh,ends};
}

export function addFeedWall(frame,host,m,index){
  frame.name=host.solid;
  const {width:w,height:h}=host;
  // Separate these from the static shell so a breach also clears the backing.
  const plate=new THREE.Mesh(boxUV(new THREE.PlaneGeometry(w,h),2),m.host);
  plate.userData.hosts=[host.id];
  plate.receiveShadow=true;
  const casing=new THREE.BoxGeometry(w,h,1).translate(0,0,-.505);
  const rail=new THREE.BoxGeometry(2.22,.17,1.04).translate(0,h/2+.115,-.5);
  const body=new THREE.Mesh(boxUV(mergeGeometries([casing,rail]),2),m.trim);
  body.castShadow=body.receiveShadow=true;
  casing.dispose();rail.dispose();
  const bars=Array.from({length:5},(_,i)=>new THREE.BoxGeometry(.377,.086,1.06).translate((i-2)*.425,h/2+.115,-.5));
  const lights=new THREE.Mesh(mergeGeometries(bars),new THREE.MeshBasicMaterial({toneMapped:false}));
  bars.forEach(g=>g.dispose());
  lights.name='wall.health';
  const {mesh,ends}=fractures(index);
  mesh.name='wall.cracks';
  frame.add(body,plate,lights,mesh);
  let previous;
  return hp=>{
    if(previous===hp)return;
    previous=hp;
    frame.visible=hp>0;
    if(!frame.visible)return;
    lights.geometry.setDrawRange(0,hp*36);
    lights.material.color.setHex(hp<=1?0xff3316:hp<=3?0xff9a32:0x84fff6);
    mesh.visible=hp<5;
    mesh.geometry.setDrawRange(0,ends[5-hp]);
  };
}
