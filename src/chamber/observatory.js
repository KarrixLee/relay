import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// The telescope drum sits inside an open oculus. Intersections on the same
// radial and tier lines share coordinates, including the fractured panes.
export function addObservatory(root,m,level,low=false){
  const bays=24, arc=2*Math.PI/bays;
  const at=(bay,r,h)=>new THREE.Vector3(Math.sin(bay*arc)*r,h,-Math.cos(bay*arc)*r);
  const rib=(i,t)=>at(i,13.65-10.55*t,11.2+9.8*t);
  const steel=[], lights=[], glass=[];
  const graphite=0x333d4b, ceramic=0xcad3e0, copper=0xad633c, ice=0xaffaff, amber=0xff7629;
  const runs=new Set([0,1,7,8,14,19,22,23]);
  const broken=new Set([0,1,8,19,23]);
  const v=new THREE.Vector3(), z=new THREE.Vector3(0,0,1), tint=new THREE.Color();
  let seed=510;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  function put(batch,g,color){
    const rgb=new THREE.BufferAttribute(new Float32Array(g.attributes.position.count*3),3);
    tint.setHex(color);
    for(let i=0;i<rgb.count;i++)rgb.setXYZ(i,tint.r,tint.g,tint.b);
    g.setAttribute('color',rgb);
    batch.push(g);
  }
  function beam(a,b,w,d,color,batch=steel){
    const length=v.subVectors(b,a).length();
    const g=new THREE.BoxGeometry(w,d,length);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(z,v.normalize()));
    g.translate((a.x+b.x)*.5,(a.y+b.y)*.5,(a.z+b.z)*.5);
    put(batch,g,color);
  }
  function hoop(i,j,r,h,w,d,color,batch=steel){
    beam(at(i,r,h),at(j,r,h),w,d,color,batch);
  }
  function wire(a,b,sag){
    const middle=a.clone().lerp(b,.48);
    middle.y-=sag;
    middle.x+=.45;
    const path=new THREE.CatmullRomCurve3([a,middle,b]);
    put(steel,new THREE.TubeGeometry(path,low?10:20,.047,5,false),0x17191e);
  }
  const tiers=[0,.26,.59,1];
  for(let i=0;i<bays;i++){
    const damaged=runs.has(i), torn=broken.has(i);
    const rim=damaged?.43+random()*.47:1;
    // The outer race is stepped inward, so its amber pilot lamps are
    // visible from the gallery and from immediately below the rim.
    hoop(i,i+1,13.65,10.83,.65,.68,graphite);
    hoop(i,i+rim,13.47,9.69,.38,.33,graphite);
    hoop(i,i+rim,13.18,10.58,.21,.19,copper);
    hoop(i+.06,i+rim-.04,13.11,10.88,.26,.39,i%3===1?graphite:ceramic);
    if(!damaged || i%2===0)hoop(i+.09,i+rim-.1,13.12,9.64,.11,.068,damaged?amber:ice,lights);
    beam(at(i,13.4,9.35),at(i,13.4,11.23),.33,.4,graphite);
    beam(at(i,13.15,9.6),at(i+.48,13.16,10.76),.14,.14,graphite);
    beam(at(i,12.94,9.72),at(i,12.94,10.17),.07,.07,amber,lights);
    if(!low){
      for(const s of [.22,.3,.38])hoop(i+s,i+s+.04,13.24,10.13,.12,.36,graphite);
    }
    // Radial box trusses. A few have been sheared and folded down.
    const end=torn?.08+random()*.2:1;
    beam(rib(i,0),rib(i,end),.29,.29,graphite);
    beam(rib(i,0).add(new THREE.Vector3(0,-.22,0)),rib(i,end).add(new THREE.Vector3(0,-.22,0)),.105,.105,copper);
    if(torn){
      const tip=rib(i,end), loose=rib(i+.31,end+.17);
      loose.y-=3.8;
      beam(tip,loose,.2,.24,graphite);
      beam(tip,rib(i-.18,end+.06),.095,.095,copper);
      beam(rib(i,.87),rib(i,1),.3,.3,graphite);
      wire(loose,at(i+1,13.3,10.3),1.5+random());
      if(!low)wire(tip,rib(i,.87),3.2);
    }else if(i%3===0){
      const under=new THREE.Vector3(0,-.23,0);
      beam(rib(i,.06).add(under),rib(i,.56).add(under),.07,.07,ice,lights);
    }
    for(let k=0;k<3;k++){
      const t=tiers[k], next=tiers[k+1];
      if(k && !torn)beam(rib(i,t),rib(i+1,t),.16,.16,graphite);
      if(torn && k!==0)continue;
      const ragged=damaged||broken.has((i+1)%bays)||random()<.23;
      const extent=torn?.16:ragged?.55:1;
      // An uneven upper edge, with splinters attached to both sides.
      const points=[rib(i,t),rib(i+1,t)];
      const n=ragged?9:1;
      for(let j=n;j>=0;j--){
        const y=t+(next-t)*extent*(ragged?.14+1.45*random():1);
        points.push(rib(i,y).lerp(rib(i+1,y),j/n));
      }
      const pos=[];
      for(const p of points)pos.push(...p.toArray());
      const g=new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
      const side=points[1].clone().sub(points[0]).normalize();
      const coords=points.map(p=>new THREE.Vector2(v.subVectors(p,points[0]).dot(side),p.y));
      g.setIndex(THREE.ShapeUtils.triangulateShape(coords,[]).flat());
      g.computeVertexNormals();
      put(glass,g,random()<.5?0x317ba4:0x4c9ac7);
      if(ragged)for(let j=2;j<points.length-1;j++){
        if(!low || j%3===0)beam(points[j],points[j+1],.018,.018,0x80c8e9,lights);
      }
    }
    hoop(i,i+1,3.1,21,.46,.4,graphite);
    if(!damaged)hoop(i+.04,i+.95,2.93,20.72,.09,.07,ice,lights);
    // Suspension rods pick up the ends of the existing reactor gantry.
    if(i%2===0 && !torn){
      beam(at(i,8.53,11.75),rib(i,.485),.19,.19,graphite);
      beam(at(i,5.9,11.76),rib(i,.485),.09,.09,copper);
    }
  }
  function finish(parts,material,name){
    const geometry=mergeGeometries(parts);
    for(const part of parts)part.dispose();
    const mesh=new THREE.Mesh(geometry,material);
    mesh.name='observatory.'+name;
    root.add(mesh);
  }
  finish(steel,new THREE.MeshStandardMaterial({vertexColors:true,metalness:.49,roughness:.43,emissive:0x070b13}),'trusses');
  finish(lights,new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:false}),'lights');
  finish(glass,new THREE.MeshStandardMaterial({vertexColors:true,transparent:true,opacity:.49,depthWrite:false,
    side:THREE.DoubleSide,forceSinglePass:true,roughness:.16,metalness:.36,emissive:0x092540}),'glass');
}
