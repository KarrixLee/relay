import {createTurbines} from './turbines.js';
import {addObservatory} from './observatory.js';
import {addCurvedArena} from './curvedArena.js';
import {createRubble} from '../fx/rubble.js';
import {createLaserTrail} from '../fx/laserTrail.js';
import {createCraters} from '../fx/craters.js';
import {createBlast} from '../fx/blast.js';
import {addOverloadWalls} from './overloadWalls.js';
import {createStrike} from '../fx/strike.js';
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {createBlockout} from './blockout.js';
import {createFields,fieldParts} from './lockdown.js';
import {createOverseer} from './overseer.js';
import {createContainment} from './containment.js';
import {createFracture} from './fracture.js';
import {createOverloadFX} from '../fx/overload.js';
import {createCinematic} from './cinematic.js';

export function createOverload(scene,level,opts={}) {
  // Replace only the visual boxes. The simulation keeps their cover volumes.
  const solids=level.solids.filter(s=>!s.id.startsWith('baffle.')&&!s.id.startsWith('shield.'))
    .map(s=>s.id==='ceiling'?{...s,surface:'prop'}:s);
  const base=createBlockout(scene,{...level,solids},opts);
  const {root,materials:m}=base, low=opts.low||false;
  addObservatory(root,m,level,low);
  addCurvedArena(root,m,level,low);
  // Anchor the outer cell tubes to a solid lip around the circular opening.
  const soffit=new THREE.Shape();
  soffit.moveTo(-14,-14);soffit.lineTo(-14,14);soffit.lineTo(14,14);soffit.lineTo(14,-14);soffit.closePath();
  const aperture=new THREE.Path();
  aperture.absarc(0,0,13.58,0,Math.PI*2,false);
  soffit.holes.push(aperture);
  root.add(new THREE.Mesh(new THREE.ShapeGeometry(soffit,64).rotateX(Math.PI/2).translate(0,12,0),m.coated));
  const updateWalls=addOverloadWalls(root,m,level);
  const calm=low||globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const turbines=createTurbines(root,m,calm);
  const boss=createOverseer(root,level,m,calm);
  const gantry=createContainment(root,m,calm);
  const breach=createFracture(root,m,calm);
  const blast=createBlast(root,calm,level.boss.center);
  const rubble=createRubble(root,calm);
  const trail=createLaserTrail(root,level.boss.center,calm);
  const craters=createCraters(root,calm);
  const strike=createStrike(root,calm);
  const laser=createOverloadFX(root,level,calm);
  const fields=createFields(level,{calm});
  for(const it of fields.items) root.add(it.mesh);
  const bronze=new THREE.MeshStandardMaterial({color:0xad6044,roughness:.48,metalness:.7});
  for(const [role,parts] of Map.groupBy(level.fields.flatMap(fieldParts),a=>a[0])){
    const gs=parts.map(([,g])=>g.index?g.toNonIndexed():g);
    root.add(new THREE.Mesh(mergeGeometries(gs),m[role]??bronze));
    for(const g of gs)g.dispose();
  }
  // Raised link panels hang on twin struts. Only the live circuit glows.
  const stations=level.stations??[{x:0,feed:'feed'}];
  const feeds=new Set(stations.map(station=>station.feed));
  const struts=[], lamps=[];
  const panel=(w,h,d,x,y,z)=>new THREE.BoxGeometry(w,h,d).translate(x,y,z);
  for(const h of level.hosts){
    const frame=new THREE.Group();
    frame.position.fromArray(h.center);
    frame.rotation.y=Math.atan2(h.normal[0],h.normal[2]);
    root.add(frame);
    const lamp=new THREE.MeshBasicMaterial({toneMapped:false});
    const strips=[];
    for(const side of [-1,1]){
      strips.push(panel(.055,2.8,.04,side*1.23,0,.01),panel(2.5,.055,.04,0,side*1.43,.01));
      if(!feeds.has(h.id)){
        const [x,,z]=h.center,[a,,c]=h.normal;
        struts.push(panel(.16,5,.16,x-.5*a+side*.87*c,9.5,z-.5*c-side*.87*a));
        struts.push(panel(.28,.63,.28,x-.5*a+side*.87*c,7.3,z-.5*c-side*.87*a));
      }
    }
    frame.add(new THREE.Mesh(mergeGeometries(strips),lamp));
    lamps.push({id:h.id,lamp});
  }
  root.add(new THREE.Mesh(mergeGeometries(struts),m.coated));
  // Recessed concentric seams echo the observatory collar on the deck.
  const rings=[];
  for(const r of [6.45,6.61,10.7,10.88,13.34]){
    rings.push(new THREE.RingGeometry(r,r+.046,128).rotateX(-Math.PI/2).translate(0,.009,0));
  }
  for(let i=0;i<120;i++){
    const a=i*Math.PI/60, major=i%5===0;
    rings.push(panel(major?.095:.044,.006,major?.37:.13,0,.008,10.42).rotateY(a));
  }
  root.add(new THREE.Mesh(mergeGeometries(rings),m.coated));
  for(const g of rings)g.dispose();
  const stripe=[];
  for(const side of [-1,1]){
    stripe.push(panel(.6,.008,.065,side*.54,.016,12));
    for(let i=0;i<6;i++)stripe.push(panel(.04,.008,.27,side*.38,.016,11.55-i*.5));
    for(let i=0;i<3;i++)stripe.push(new THREE.BoxGeometry(.32,.008,.07)
      .rotateY(-side*.58).translate(side*.132,.016,11.95-i*.32));
  }
  // The throw stripe follows the active feed. Arrows on the clear path
  // behind the field ends point from the previous station to the new one.
  const stripeMesh=new THREE.Mesh(mergeGeometries(stripe),new THREE.MeshBasicMaterial({color:0x80e8ef,toneMapped:false}));
  root.add(stripeMesh);
  const path=new THREE.Mesh(new THREE.PlaneGeometry(1,.52).rotateX(-Math.PI/2),
    new THREE.ShaderMaterial({
      uniforms:{clock:{value:0},lengthM:{value:1},pulse:{value:calm?0:1}},
      vertexShader:`
        varying vec2 pathUV;
        #include <clipping_planes_pars_vertex>
        void main(){
          pathUV=uv;
          vec4 mvPosition=modelViewMatrix*vec4(position,1.);
          #include <clipping_planes_vertex>
          gl_Position=projectionMatrix*mvPosition;
        }`,
      fragmentShader:`
        varying vec2 pathUV;
        uniform float clock,lengthM,pulse;
        #include <clipping_planes_pars_fragment>
        void main(){
          #include <clipping_planes_fragment>
          float x=pathUV.x*lengthM;
          float v=abs(pathUV.y-.5);
          float line=abs(fract(x*1.22+v*.47)-.5);
          float body=1.-smoothstep(.052,.052+max(.016,fwidth(line)),line);
          if(body<.01) discard;
          float glow=.68+.32*pulse*cos(1.85*x-clock*6.);
          gl_FragColor=vec4(vec3(.08,.92,1.)*glow,body);
          #include <colorspace_fragment>
        }`,
      transparent:true,depthWrite:false,clipping:true,toneMapped:false,
    }));
  path.name='overload.transferRoute';
  path.visible=false;
  root.add(path);
  for(const g of [...stripe,...struts])g.dispose();
  m.host.emissive.setHex(0x676f78);
  const sun=root.getObjectByName('light.sun');
  sun.position.set(-16,12,-3);
  sun.target.position.set(0,0,4);
  sun.intensity=low?1.2:2;
  sun.shadow.mapSize.set(1024,1024);
  root.getObjectByName('light.west').color.setHex(0x4caaff);
  root.getObjectByName('light.start').color.setHex(0xff5130);
  root.getObjectByName('light.corridor').intensity=22;
  const cine=createCinematic(root,m,{low,calm:!!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches});
  const bodies=[{half:[.3,.9,.3]},{half:[.31,.31,.31]}];
  // Behind the observation glass, show a safe warning shot across the
  // upper bulkhead. Real attacks always use the simulation's clipped ray.
  const demo={boss:{phase:'idle',target:[-5,5,14],progress:0,hp:3}};
  let clock=0, visual;
  return {...base,ready:Promise.all([base.ready,turbines.ready]),
    update(s,dt=0){
      base.update(s,dt);
      if(!s?.boss)return;
      bodies[0].position=s.player.position;bodies[1].position=s.cell?.position;
      turbines.update(s,dt);
      updateWalls(s.boss.broken);
      strike.update(s);
      fields.update(dt,bodies);
      visual=s;
      if(s.boss.phase==='idle' && s.player.position[2]>=14 && !calm){
        clock+=dt;
        const cycle=clock%5;
        demo.boss.phase=cycle<2.7?'aim':cycle<4.1?'fire':'recharge';
        demo.boss.progress=cycle<2.7?cycle/2.7:cycle<4.1?(cycle-2.7)/1.4:(cycle-4.1)/.9;
        demo.boss.target[0]=-4.6-4*Math.sin(cycle*.65);
        visual=demo;
      }
      boss.update(visual,dt);gantry.update(visual,dt);breach.update(dt);
      const index=s.boss.station??0, station=stations[index];
      const live=!s.powered && s.boss.phase!=='dead';
      for(const {id,lamp} of lamps)lamp.color.setHex(!live?0x57ffd6:id===station.feed||id===s.boss.outlet?0x60eeff:0x433740);
      stripeMesh.visible=live;
      // Leave lateral clearance for dodging past the cube at the side bays.
      stripeMesh.position.set(station.x,0,index===0?0:.15);
      path.visible=live && index>0;
      if(path.visible){
        const from=stations[index-1].x, to=station.x, length=Math.abs(to-from);
        path.position.set((from+to)/2,.026,12.7);
        path.rotation.y=to>from?0:Math.PI;
        path.scale.x=length;
        path.material.uniforms.lengthM.value=length;
        path.material.uniforms.clock.value+=dt;
      }
    },
    fx(s,frame,camera){
      laser.update(visual??s,frame.dt,camera,frame.events);
      rubble.update(s,frame);
      trail.update(s,frame.dt);
      craters.update(s,frame);
      blast.update(s,frame);
      cine.update(s,frame.events,frame.dt,frame.realDt??frame.dt);
      cine.burn(s,frame,camera);
      for(const e of frame.events)if(e.kind==='fieldPass'||e.kind==='fieldCleared'||e.reason==='field')fields.impact(null,e.position,1);
    },
    dispose(){
      cine.dispose();turbines.dispose();rubble.dispose();craters.dispose();trail.dispose();
      fields.dispose();blast.dispose();strike.dispose();laser.dispose();breach.dispose();gantry.dispose();boss.dispose();base.dispose();
    }};
}
