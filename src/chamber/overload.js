import {createTargetLight} from './targetLight.js';
import {addFeedWall} from './feedWall.js';
import {createTurbines,turbineOpenings} from './turbines.js';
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
import {floorGlow} from '../fx/floorGlow.js';
import {addBrokenFloor} from './brokenFloor.js';
import {createDucts} from './ducts.js';

export function createOverload(scene,level,opts={}) {
  // Replace only the visual boxes. The simulation keeps their cover volumes.
  const stations=level.stations;
  const feeds=new Map(stations.map((s,i)=>[s.feed,i]));
  const panels=new Set(level.hosts.filter(h=>feeds.has(h.id)).map(h=>h.solid));
  // boss.base is collision only: as a drawn solid it would hide the square of deck under the round drum.
  const solids=level.solids.filter(s=>!panels.has(s.id)&&!s.id.startsWith('baffle.')&&!s.id.startsWith('shield.')&&!s.id.startsWith('duct.')&&s.id!=='boss.base')
    .flatMap(turbineOpenings)
    .map(s=>s.id==='ceiling'?{...s,surface:'prop'}:s)
    // The curved arena stands in for the flat north wall, so the exit lobby's walls and roof run on
    // through its thickness to the door's socket plate; stopping at the wall's back left a slot to space.
    .map(s=>/^vestibule\.(west|east|roof)$/.test(s.id)?{...s,min:s.id==='vestibule.roof'?[-1.5,s.min[1],s.min[2]]:s.min,
      max:[s.id==='vestibule.roof'?1.5:s.max[0],s.max[1],level.door.position[2]+level.door.depth/2-.03]}:s);
  const base=createBlockout(scene,{...level,solids,hosts:level.hosts.filter(h=>!feeds.has(h.id))},opts);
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
  for(const [role,parts] of Map.groupBy(level.fields.flatMap(f=>fieldParts(f,true)),a=>a[0])){
    const gs=parts.map(([,g])=>g.index?g.toNonIndexed():g);
    root.add(new THREE.Mesh(mergeGeometries(gs),m[role]??bronze));
    for(const g of gs)g.dispose();
  }
  // Raised link panels hang on twin struts. Only the live circuit glows.
  const walls=[];
  const struts=[];
  const targetLight=createTargetLight(root,level.hosts,calm);
  const panel=(w,h,d,x,y,z)=>new THREE.BoxGeometry(w,h,d).translate(x,y,z);
  for(const h of level.hosts){
    if(h.normal[1])continue; // Grated floor panels use the recessed frame in blockout.
    const frame=new THREE.Group();
    frame.position.fromArray(h.center);
    frame.rotation.y=Math.atan2(h.normal[0],h.normal[2]);
    root.add(frame);
    for(const side of [-1,1]){
      if(!feeds.has(h.id)){
        const [x,,z]=h.center,[a,,c]=h.normal;
        struts.push(panel(.16,5,.16,x-.5*a+side*.87*c,9.5,z-.5*c-side*.87*a));
        struts.push(panel(.28,.63,.28,x-.5*a+side*.87*c,7.3,z-.5*c-side*.87*a));
      }
    }
    if(feeds.has(h.id)){
      const i=feeds.get(h.id);
      walls[i]=addFeedWall(frame,h,m,i);
    }
  }
  root.add(new THREE.Mesh(mergeGeometries(struts),m.coated));
  // Recessed concentric seams echo the observatory collar on the deck.
  const rings=[];
  // Break the decorative deck markings at the edges of both grates.
  const grates=level.solids.filter(s=>s.surface==='grate');
  // The tiled deck has only a top face. Line the recesses so the sky
  // cannot show through under the grates at grazing angles.
  for(const {min,max} of grates){
    const x=(min[0]+max[0])/2,z=(min[2]+max[2])/2;
    const w=max[0]-min[0],d=max[2]-min[2];
    for(const sign of [-1,1]){
      rings.push(panel(.04,.54,d,x+sign*(w/2-.02),-.31,z));
      rings.push(panel(w,.54,.04,x,-.31,z+sign*(d/2-.02)));
    }
  }
  const overGrate=(x,z,pad)=>grates.some(({min,max})=>x>min[0]-pad&&x<max[0]+pad&&z>min[2]-pad&&z<max[2]+pad);
  for(const r of [6.45,6.61,10.7,10.88,13.34]){
    const ring=new THREE.RingGeometry(r,r+.046,128).rotateX(-Math.PI/2).translate(0,.009,0);
    const keep=[], pos=ring.attributes.position;
    for(let i=0;i<128;i++){
      if(overGrate(pos.getX(i),pos.getZ(i),.05)||overGrate(pos.getX(i+1),pos.getZ(i+1),.05))continue;
      keep.push(...ring.index.array.subarray(i*6,i*6+6));
    }
    ring.setIndex(keep);
    rings.push(ring);
  }
  for(let i=0;i<120;i++){
    const a=i*Math.PI/60, major=i%5===0;
    if(overGrate(Math.sin(a)*10.42,Math.cos(a)*10.42,.2))continue;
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
  // Stripe points inward along the active wall's normal.
  const stripeMesh=new THREE.Mesh(mergeGeometries(stripe).translate(0,0,-12),new THREE.MeshBasicMaterial({color:0x80e8ef,toneMapped:false}));
  stripeMesh.name='overload.throwStripe';
  root.add(stripeMesh);
  const stripeGlow=floorGlow(stripeMesh,[stripeMesh],stripeMesh.material.color);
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
  const wreck=addBrokenFloor(root,{sun});
  const ducts=createDucts(root,level,{low,calm,load:opts.loadModel});
  const cine=createCinematic(root,m,{low,calm:!!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches});
  const bodies=[{half:[.3,.9,.3]},{half:[.31,.31,.31]}];
  // Behind the observation glass, show a safe warning shot across the
  // upper bulkhead. Real attacks always use the simulation's clipped ray.
  const demo={boss:{phase:'idle',target:[-5,5,14],progress:0,hp:3}};
  let clock=0, visual;
  return {...base,ready:Promise.all([base.ready,turbines.ready,ducts.ready]),
    update(s,dt=0){
      base.update(s,dt);
      if(!s?.boss)return;
      bodies[0].position=s.player.position;bodies[1].position=s.cell?.position;
      turbines.update(s,dt);
      ducts.update(s,dt);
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
      const live=!s.powered && s.boss.phase!=='dead' && !s.boss.failed;
      for(let i=0;i<walls.length;i++)walls[i](s.boss.durability?.[i]??5);
      targetLight.update(s,live,station.feed,dt);
      stripeMesh.visible=live;
      if(live){
        stripeMesh.position.set(station.x,0,station.z);
        stripeMesh.rotation.y=Math.sign(station.x)*Math.PI/2;
      }
    },
    fx(s,frame,camera){
      laser.update(visual??s,frame.dt,camera,frame.events);
      rubble.update(s,frame);
      trail.update(s,frame.dt);
      craters.update(s,frame);
      blast.update(s,frame);
      ducts.fx(s,frame,camera);
      cine.update(s,frame.events,frame.dt,frame.realDt??frame.dt);
      cine.burn(s,frame,camera);
      for(const e of frame.events)if(e.kind==='fieldPass'||e.kind==='fieldCleared'||e.reason==='field')fields.impact(null,e.position,1);
    },
    dispose(){
      targetLight.dispose();wreck.dispose();ducts.dispose();cine.dispose();stripeGlow?.dispose();turbines.dispose();rubble.dispose();craters.dispose();trail.dispose();
      fields.dispose();blast.dispose();strike.dispose();laser.dispose();breach.dispose();gantry.dispose();boss.dispose();base.dispose();
    }};
}
