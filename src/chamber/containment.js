import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// A suspended induction gantry, with its stator buried in the deck.
// All fixed geometry is merged by material. The two rotor tracks and the
// targeting dial are independently driven by the boss state.
const TAU = Math.PI * 2;
const bar = (x,y,z,w,h,d) => new THREE.BoxGeometry(w,h,d).translate(x,y,z);
const disk = (r,y,h) => new THREE.CylinderGeometry(r,r,h,80).translate(0,y,0);
const band = (r,w,y,a=TAU) => new THREE.RingGeometry(r,r+w,Math.ceil(96*a/TAU),1,0,a).rotateX(-Math.PI/2).translate(0,y,0);
const tube = (r,w,y) => new THREE.TorusGeometry(r,w,8,80).rotateX(-Math.PI/2).translate(0,y,0);
const at = (g,a) => g.rotateY(a);

export function createContainment(root, materials={}, low=false) {
  const group = new THREE.Group();
  group.name='reactor.gantry';
  root.add(group);
  const owned = [];
  const keep = o => { owned.push(o); return o; };
  const mat = (color,metalness,roughness,opts={}) =>
    keep(new THREE.MeshStandardMaterial({color,metalness,roughness,...opts}));
  const lit = color => keep(new THREE.MeshBasicMaterial({color,toneMapped:false,side:THREE.DoubleSide}));
  const frame = mat(0x394254,.63,.44,{normalMap:materials.machine?.normalMap ?? null});
  const panels = mat(0xdfdfd6,.24,.33,{emissive:0x10131b});
  const copper = mat(0xd38142,.67,.35);
  const amber = lit(0xff9637), strip = lit(0xd8f6ff), ink = mat(0x161b22,.32,.7);
  function batch(name, pieces, material) {
    const g = keep(mergeGeometries(pieces));
    pieces.forEach(p=>p.dispose());
    const m = new THREE.Mesh(g, material);
    m.name='reactor.'+name;
    m.receiveShadow=material.isMeshStandardMaterial===true;
    group.add(m);
    return m;
  }
  // Permanent crown. The centre opens into an 8 m diameter inspection well.
  const girders=[tube(4.23,.22,9.35),tube(5.95,.21,9.55),tube(6.2,.14,10.84),tube(2.48,.16,8.82)];
  const enamel=[], winding=[tube(4.05,.08,9.6),tube(4.05,.08,9.84),tube(4.05,.08,10.08)];
  const lamps=[], seams=[disk(3.9,11.9,.12)];
  for(let i=0;i<12;i++){
    const a=i*TAU/12;
    girders.push(at(bar(5,10.1,0,2.1,1.25,.33),a),
      at(bar(5.86,11.1,0,.43,1.8,.44),a),
      at(new THREE.BoxGeometry(3.65,.28,.34).rotateZ(.61).translate(7.1,10.75,0),a),
      at(new THREE.BoxGeometry(2.47,.29,.35).rotateZ(.4).translate(3.53,9.21,0),a));
    enamel.push(at(bar(5.97,10.1,0,.42,.87,2.78),a),at(bar(4.61,9.48,0,1.22,.39,1.82),a),
      at(new THREE.BoxGeometry(.52,.47,1.01).rotateZ(-.21).translate(2.65,8.63,0),a));
    lamps.push(at(bar(6.19,10.14,0,.045,.063,2.16),a),at(bar(4.64,9.276,0,.28,.038,1.47),a));
    for(const s of [-1,1]){
      seams.push(at(bar(5.89,10.22,s*1.17,.65,1.21,.074),a));
      winding.push(at(bar(5.97,11.45,s*.49,.117,1.09,.134),a));
    }
    if(!low && i%2===0) {
      const cable=new THREE.CatmullRomCurve3([
        new THREE.Vector3(4.55,9.7,-.94),new THREE.Vector3(4.35,8.1,-.31),
        new THREE.Vector3(5.3,8.57,1.2),new THREE.Vector3(6.09,10.1,1.45)]);
      seams.push(at(new THREE.TubeGeometry(cable,20,.06,6,false),a));
    }
  }
  batch('frame',girders,frame);
  batch('jackets',enamel,panels);
  batch('bus',winding,copper);
  batch('slots',seams,ink);
  batch('worklights',lamps,strip);

  // Counter-rotating banks of induction magnets. Lowest tip y = 7.88.
  const magnets=[tube(2.34,.095,8.27),tube(2.17,.09,8.27)], filament=[], gauges=[];
  for(let i=0;i<24;i++){
    const a=i*TAU/24;
    magnets.push(at(bar(2.25,8.25,0,.67,.68,.446),a));
    filament.push(at(bar(2.25,7.896,0,.53,.032,.213),a),
      at(bar(2.592,8.17,0,.032,.49,.21),a));
    gauges.push(at(bar(3.53,9,0,.4,.09,.08),a),at(band(3.63,.13,9,.218),a));
  }
  const rotor=batch('magnets',magnets,frame);
  const poles=batch('poles',filament,amber);
  const outer=batch('commutator',gauges,amber);

  // Base stays inside the central collision box. The lines outside are paint.
  const plate=[disk(1.99,.31,.61),disk(1.67,.734,.247),disk(1.24,.91,.14)];
  const jaw=[], grille=[tube(1.7,.084,.666),tube(1.19,.046,.935)];
  const glow=[tube(.96,.035,.986),tube(1.56,.032,.843),tube(1.979,.022,.47)];
  const paint=[band(2.21,.21,.014),band(3.51,.042,.014)];
  const captions=[], dial=[];
  for(let i=0;i<48;i++){
    const a=i*TAU/48;
    plate.push(at(bar(1.84,.69,0,.275,.19,.125),a));
    grille.push(at(bar(1.89,.7,0,.069,.218,.063),a));
    glow.push(at(bar(.69,.988,0,.289,.01,.04),a));
    paint.push(at(bar(2.66,.014,0,.29,.008,.114),a));
    if(i%4===0){
      jaw.push(at(bar(1.93,.26,0,.12,.358,.556),a));
      captions.push(at(band(3.3,.097,.018,.354),a));
    }
    // Four pairs of inward-facing chevrons, flush with the deck.
    if(i%12===0) for(const side of [-1,1]) for(const x of [3.91,4.26]){
      captions.push(at(new THREE.BoxGeometry(.51,.012,.115).rotateY(side*.91).translate(x,.017,-side*.17),a));
    }
  }
  for(let i=0;i<3;i++) dial.push(at(band(2.94,.101,.025,1.7),i*TAU/3));
  batch('plinth',plate,frame);
  batch('guards',jaw,panels);
  batch('cooler',grille,copper);
  batch('underglow',glow,amber);
  batch('deck',paint,ink);
  batch('markers',captions,strip);
  const indicator=batch('dial',dial,amber);
  const spill=low?null:new THREE.PointLight(0xff853b,30,8,2);
  if(spill){spill.position.set(0,1.42,0);group.add(spill);}
  const idle=new THREE.Color(0xff942e), red=new THREE.Color(0xff2813);
  const cyan=new THREE.Color(0x37eaff), white=new THREE.Color(0xf7edff), off=new THREE.Color(0x372321);
  const goal = new THREE.Color();
  let t=0, velocity=.12;
  return {
    update(snapshot,dt=0){
      const b=snapshot?.boss;
      if(!b) return;
      t+=dt;
      const power=b.phase==='fire'?1:b.phase==='aim'?b.progress:0;
      const cool=b.phase==='recharge',dead=b.phase==='dead';
      const surge=b.phase==='hit'?Math.exp(-6*b.progress):0;
      const target=dead?off:cool?cyan:idle;
      goal.copy(target).lerp(red,power).lerp(white,surge);
      amber.color.lerp(goal,1-Math.exp(-dt*10));
      velocity=THREE.MathUtils.damp(velocity,dead?0:.12+power*.96+surge,3,dt);
      rotor.rotation.y+=velocity*dt;
      poles.rotation.y=rotor.rotation.y;
      outer.rotation.y-=velocity*dt*.72;
      indicator.rotation.y=-outer.rotation.y;
      if(spill){
        spill.color.copy(amber.color);
        spill.intensity=THREE.MathUtils.damp(spill.intensity,dead?0:25+power*44+surge*88+4*Math.sin(t*2),6,dt);
      }
    },
    dispose(){
      group.removeFromParent();
      for(const o of owned) o.dispose();
      owned.length=0;
    }
  };
}
