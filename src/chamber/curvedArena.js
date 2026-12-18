import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {boxUV} from './index.js';

// Remains of the maintenance gallery underneath the observatory. Azimuth is
// measured clockwise from the exit. Open bays on the west frame the planet.
export function addCurvedArena(root,m,level,low=false){
  const groups=new Map();
  const marker=new THREE.MeshBasicMaterial({color:0xff873a,toneMapped:false});
  const light=new THREE.MeshBasicMaterial({color:0xaeefff,toneMapped:false});
  const rad=Math.PI/180;
  function add(mat,g){
    if(!groups.has(mat))groups.set(mat,[]);
    groups.get(mat).push(g);
  }
  // Bend every subdivision of a closed section around the same axis, so
  // broken rail ends and the underside of the deck remain visible from below.
  function arc(mat,start,end,r,y,d,h,sag=0){
    const steps=Math.max(1,Math.ceil((end-start)/(low?6:3)));
    const g=new THREE.BoxGeometry(1,h,d,steps);
    const p=g.attributes.position;
    for(let i=0;i<p.count;i++){
      const u=p.getX(i)+.5,a=(start+(end-start)*u)*rad;
      const radius=r-p.getZ(i);
      p.setXYZ(i,radius*Math.sin(a),y+p.getY(i)-sag*u,-radius*Math.cos(a));
    }
    g.computeVertexNormals();
    add(mat,g);
  }
  function post(mat,a,r,y,w,h,d,lean=0){
    add(mat,new THREE.BoxGeometry(w,h,d).rotateZ(lean).translate(0,y,-r).rotateY(-a*rad));
  }
  const broken=new Set([2,5,10,16,21,26,30,41,44]);
  const missing=new Set([6,7,17,25,31,32,39,40]);
  for(let i=0;i<48;i++){
    const a=i*7.5,b=a+7.5;
    // Clear the launcher side gallery around the east dispenser.
    if((i>=32 && i<39) || i===11 || i===12)continue;
    const damaged=broken.has(i), gap=missing.has(i);
    // A raised eastern run clears the ballistic route from the launcher.
    const east=a>=45 && a<135;
    const floor=east?8.23:6.78;
    const slope=damaged?(east?.21:.62):0;
    const edge=12.19+.33*Math.cos(4*(a+3.75)*rad);
    if(!gap){
      arc(m.machine,a+.05,b-.05,13.8,(floor+9.6)/2,.28,9.6-floor);
      post(m.coated,a,13.54,(floor+9.55)/2,.13,9.55-floor,.26);
      arc(m.coated,a,b,(13.98+edge)/2,floor-.16,13.98-edge,.32,slope);
      arc(m.spalled,a+.06,b-.06,edge,floor-.17,.2,.43,slope);
      arc(m.coated,a,b,edge-.11,floor-.20,.07,.14,slope);
      if(i%5!==3)arc(damaged?marker:light,a+.48,b-.48,edge-.155,floor-.19,.035,.05,slope);
      if(!low){
        post(m.coated,a+.22,edge,floor-.34,.18,.72,.31);
        for(const t of [1.4,5.4])post(m.machine,a+t,edge+.75,floor-.37,.115,.135,1.58);
      }
      // Some of the railing has pitched down with the deck. At torn ends
      // leave a lone leaning stanchion in place of the second upright.
      const height=east?.84:1.07;
      post(m.coated,a+.15,edge,floor+height*.5,.087,height,.092,damaged?.28:0);
      if(!damaged)post(m.coated,a+3.75,edge,floor+height*.5,.055,height,.06);
      for(const f of [1,.48]){
        if(low && f<1)continue;
        arc(m.coated,a,damaged?a+4.2:b,edge,floor+height*f,.081,.076,slope*1.25);
      }
      if(i%4===0)post(marker,a+.15,edge,floor+height,.10,.14,.11);
    }else{
      // Expose the square structure behind the curved skin in the breach.
      arc(m.machine,a,b,13.32,9.27,.28,.16);
      arc(marker,a+.4,b-2,13.14,9.21,.055,.055);
      post(m.coated,b-.48,13.26,8.71,.18,1.3,.17,-.38);
    }
  }
  // Steel saddles carry the side tubes into the raceway under the dome.
  for(const {dispenser:{position:[x,,z],top}} of level.supplies){
    add(m.machine,new THREE.BoxGeometry(1.24,.25,1.15).translate(x,top+.075,z));
    add(m.coated,new THREE.BoxGeometry(1.08,.32,.93).translate(x,top+.31,z));
    add(marker,new THREE.BoxGeometry(.042,.051,.89).translate(x-Math.sign(x)*.62,top+.08,z));
  }
  // Continuous raceways read as a circle even across the missing bays.
  arc(m.coated,-63,234,13.26,9.38,.58,.31);
  arc(m.machine,-63,234,13.02,9.18,.19,.16);
  for(const [start,end] of [[-62,-37],[-30,14],[23,44],[66,120],[132,166],[174,197],[209,232]]){
    arc(marker,start,end,12.91,9.23,.044,.043);
  }
  for(const [mat,parts] of groups){
    const g=mergeGeometries(parts);
    for(const part of parts)part.dispose();
    const mesh=new THREE.Mesh(boxUV(g,mat===m.spalled?5:2),mat);
    mesh.name='overload.gallery.'+(mat===marker?'warning':mat===light?'guide':mat.name);
    mesh.receiveShadow=mat.isMeshStandardMaterial===true;
    root.add(mesh);
  }
}
