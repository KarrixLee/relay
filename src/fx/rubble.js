import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Broken armour and its concrete backing share a chamfered shard profile.
// Eight barriers, one batch. Once at rest the pieces cost no simulation work.
export function createRubble(root,calm=false){
  const perWall=calm?16:32;
  const profile=new THREE.Shape();
  profile.moveTo(-.5,-.32);
  profile.lineTo(.17,-.5);
  profile.lineTo(.5,.04);
  profile.lineTo(.36,.46);
  profile.lineTo(-.43,.3);
  profile.closePath();
  const shard=new THREE.ExtrudeGeometry(profile,{depth:1,bevelEnabled:false})
    .translate(0,0,-.5).rotateX(-Math.PI/2);
  const positions=shard.attributes.position;
  for(let i=0;i<positions.count;i++)if(positions.getY(i)>0){
    positions.setX(i,positions.getX(i)*.78+.075);
    positions.setZ(i,positions.getZ(i)*.84);
  }
  shard.computeVertexNormals();
  // Split the broad pale face from the exposed steel backing, then carry
  // the baffle's amber strip and its dark mounting rail onto the shards.
  const tint=new THREE.Color();
  function hues(g,face){
    const normals=g.attributes.normal;
    const rgb=new THREE.BufferAttribute(new Float32Array(normals.count*3),3);
    for(let i=0;i<normals.count;i++){
      tint.setHex(face ?? (normals.getY(i)>.9?0xffffff:normals.getY(i)<-.9?0x393f4d:0x73777e));
      rgb.setXYZ(i,tint.r,tint.g,tint.b);
    }
    g.setAttribute('color',rgb);
    return g;
  }
  function label(w,d,y,color){
    return hues(new THREE.PlaneGeometry(w,d).rotateX(-Math.PI/2).translate(-.043,y,.15).toNonIndexed(),color);
  }
  const parts=[hues(shard),label(.39,.141,.523,0x232933),label(.266,.058,.542,0xff8436)];
  const geometry=mergeGeometries(parts);
  for(const g of parts)g.dispose();
  const material=new THREE.MeshStandardMaterial({roughness:.73,metalness:.32,flatShading:true,vertexColors:true});
  const mesh=new THREE.InstancedMesh(geometry,material,perWall*8);
  mesh.name='overload.rubble';
  mesh.frustumCulled=false;
  mesh.receiveShadow=true;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0,new THREE.Color());
  mesh.count=0;
  mesh.userData.warmInstance=true;
  root.add(mesh);

  const pose=new THREE.Object3D();
  const color=new THREE.Color();
  const flying=[];
  let tick=-1;
  function burst(event){
    let seed=(event.tick??tick)+37;
    const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    const [x,y,z]=event.position;
    const lateral=event.sourceId?.startsWith('panel.');
    for(let i=0;i<perWall && mesh.count<perWall*8;i++){
      // The first eight slabs split off the two skins in quarters. The
      // remaining chunks come from the darker core and framing.
      const id=mesh.count++, plate=i<8, beam=i>=8 && i<14;
      const side=i<4?1:-1;
      const width=plate?1.46+rand()*.46:beam?1.04+rand()*.66:.23+rand()**2*.58;
      const depth=plate?.91+rand()*.39:beam?.22+rand()*.13:width*(.43+rand()*.44);
      const height=plate?.126+rand()*.072:.093+rand()*.16;
      const angle=plate?side*Math.PI/2+(i%2?-.72:.72)*side+rand()*.45-.225:rand()*Math.PI*2;
      const speed=(plate?3.1+rand()*2.8:1.3+rand()*5.3)*(calm?.55:1);
      color.setHex(plate?(i%2?0x818898:0xf2e4ce):beam?0x596273:0xa49c92)
        .multiplyScalar(.72+rand()*.5);
      mesh.setColorAt(id,color);
      const dx=plate?(i%2?.59:-.59):rand()*2-1, dz=plate?side*.34:rand()*.6-.3;
      const heading=lateral?angle-Math.PI/2:angle;
      flying.push({id,x:x+(lateral?dz:dx),
        y:plate?y*(i%4<2?.55:1.47):.24+rand()*y*1.65,z:z+(lateral?-dx:dz),
        vx:Math.cos(heading)*speed,vy:(plate?4+rand()*3:rand()*6+.6)*(calm?.5:1),vz:Math.sin(heading)*speed,
        yaw:plate?(lateral?Math.PI/2:0):angle,spin:(rand()<.5?-1:1)*(plate?2+rand()*3:3+rand()*6),
        roll:plate?0:rand()*6,pitch:plate?side*Math.PI/2:rand()*6,
        width,height,depth,bounces:0});
    }
    mesh.instanceColor.needsUpdate=true;
  }
  return {
    update(snapshot,frame){
      if(snapshot.tick<tick){mesh.count=0;flying.length=0;}
      tick=snapshot.tick;
      for(const e of frame.events)if(e.kind==='coverBreak')burst(e);
      if(!flying.length)return;
      const dt=frame.dt;
      for(let i=flying.length-1;i>=0;i--){
        const p=flying[i];
        p.x+=dt*p.vx; p.z+=dt*p.vz;
        p.y+=dt*(p.vy-9*dt);
        p.vy-=18*dt;
        p.yaw+=p.spin*dt;
        p.roll+=dt*p.spin*1.4;
        p.pitch+=dt*p.spin*.65;
        // Catch a tumbling slab on its low edge. Let it flatten as it
        // loses energy, so settled shards never stand across the route.
        const contact=p.height*.5+(p.bounces===0?.4:p.bounces===1?.16:0)*(
          Math.abs(Math.sin(p.roll)*Math.cos(p.pitch))*p.width+Math.abs(Math.sin(p.pitch))*p.depth);
        if(p.y<=contact && p.vy<0){
          p.y=contact+.006;
          p.vy*=-.34; p.vx*=.51; p.vz*=.51; p.spin*=.52;
          p.bounces++;
          if(p.bounces>=3 || p.vy<.65){
            p.y=p.height*.5+.006;
            p.roll=p.pitch=0;
            flying.splice(i,1);
          }
        }
        pose.position.set(p.x,p.y,p.z);
        pose.rotation.set(p.pitch,p.yaw,p.roll,'YXZ');
        pose.scale.set(p.width,p.height,p.depth);
        pose.updateMatrix();
        mesh.setMatrixAt(p.id,pose.matrix);
      }
      mesh.instanceMatrix.needsUpdate=true;
    },
    dispose(){mesh.removeFromParent();mesh.dispose();material.dispose();geometry.dispose();}
  };
}
