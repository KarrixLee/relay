import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MODELS} from './dressing.js';

const TAU=Math.PI*2;
const box=(x,y,z,w,h,d)=>new THREE.BoxGeometry(w,h,d).translate(x,y,z);
const disk=(radius,z,depth,sides=48)=>new THREE.CylinderGeometry(radius,radius,depth,sides).rotateX(Math.PI/2).translate(0,0,z);
// Narrow wire guards need fewer radial faces than the rounded shroud.
const tube=(radius,z,thickness,arc=TAU,sides=48)=>new THREE.TorusGeometry(radius,thickness,thickness<.03?4:6,sides,arc).translate(0,0,z);

const stations=[[14,4.45,3.4,-Math.PI/2],[-5.2,4.45,-14,0]];

// Cut the kit panel and its recessed seam grid. The impeller guard keeps
// the original collision surface intact.
export function turbineOpenings(solid){
  const station=solid.id==='east'?stations[0]:solid.id==='north.w'?stations[1]:null;
  if(!station)return [solid];
  const axis=station[3]?2:0, x=station[axis], y=station[1];
  const {min,max}=solid;
  return [[min[axis],x-1.9,min[1],max[1]],[x+1.9,max[axis],min[1],max[1]],
    [x-1.9,x+1.9,min[1],y-1.9],[x-1.9,x+1.9,y+1.9,max[1]]].map(([l,r,b,t],i)=>{
      const lo=[...min],hi=[...max];
      lo[axis]=l;hi[axis]=r;lo[1]=b;hi[1]=t;
      return {...solid,id:solid.id+'.vent.'+i,min:lo,max:hi};
    });
}

// One vertex-coloured batch for the dark duct, its ribs and marker lights.
function tunnel(low){
  const parts=[];
  function add(g,hex,brightness=1){
    const c=new THREE.Color(hex).multiplyScalar(brightness);
    const colors=new THREE.BufferAttribute(new Float32Array(g.attributes.position.count*3),3);
    for(let i=0;i<colors.count;i++)colors.setXYZ(i,c.r,c.g,c.b);
    g.setAttribute('color',colors);
    parts.push(g);
  }
  const sides=low?32:48;
  // The backs of the flanges face away down the exhaust. Leave those
  // faces out, keeping a sloped lip for the silhouette at oblique angles.
  const lip=(r,w,z)=>new THREE.CylinderGeometry(1.83,r,w,sides,1,true)
    .rotateX(Math.PI/2).translate(0,0,z);
  add(new THREE.CylinderGeometry(1.83,1.83,10,sides,1,true).rotateX(Math.PI/2).translate(0,0,-4.22),0x0d1621);
  add(new THREE.CircleGeometry(1.84,sides).translate(0,0,-9.18),0x02050a);
  for(let j=0;j<7;j++){
    const z=-.22-j*1.37, fade=.75**j;
    add(lip(1.697,.094,z),0x526675,fade);
    add(lip(1.725,.06,z-.125),0x23384c,fade);
    for(let k=0;k<4;k++){
      add(new THREE.RingGeometry(1.68,1.736,5,1,0,.53).translate(0,0,z+.028).rotateZ(k*Math.PI/2-.26),0x87daff,fade);
    }
  }
  for(let i=0;i<8;i++)add(box(1.717,0,-4.36,.065,.066,9.15).rotateZ((i+.5)*TAU/8),0x354350);
  return parts;
}

// A matching pair of exhaust turbines. Local +Z points toward the arena.
// Each stage is batched by finish, with one moving mesh per impeller.
export function createTurbines(root,m,low=false){

  const frames=stations.map(([x,y,z,yaw])=>{
    const frame=new THREE.Group();
    frame.name='overload.turbine';
    frame.rotation.y=yaw;
    frame.position.set(x,y,z);
    root.add(frame);
    return frame;
  });
  const lamps=new THREE.MeshBasicMaterial({color:0xff992e,toneMapped:false});
  const alloy=new THREE.MeshStandardMaterial({color:0xb8b7af,roughness:.39,metalness:.61,
    emissive:0x171a20,side:THREE.DoubleSide});
  const owned=new Set([lamps,alloy]);
  function batch(parts,material){
    const geometry=mergeGeometries(parts);
    for(const g of parts)g.dispose();
    owned.add(geometry);
    return frames.map(frame=>{
      const mesh=new THREE.Mesh(geometry,material);
      mesh.receiveShadow=material!==lamps;
      frame.add(mesh);
      return mesh;
    });
  }

  const duct=new THREE.MeshBasicMaterial({side:THREE.DoubleSide,vertexColors:true,toneMapped:false});
  owned.add(duct);
  for(const mesh of batch(tunnel(low),duct))mesh.name='turbine.duct';
  const flange=new THREE.Shape();
  flange.moveTo(-1.94,-1.94);flange.lineTo(1.94,-1.94);flange.lineTo(1.94,1.94);flange.lineTo(-1.94,1.94);flange.closePath();
  const throat=new THREE.Path();
  throat.absarc(0,0,1.81,0,TAU,false);
  flange.holes.push(throat);
  const steel=[new THREE.ShapeGeometry(flange,28).translate(0,0,.04),
    new THREE.CylinderGeometry(2.09,2.09,.7,56,1,true).rotateX(Math.PI/2).translate(0,0,.39),
    new THREE.RingGeometry(1.81,2.09,56).translate(0,0,.735),tube(1.96,.62,.13),tube(1.82,.79,.062),disk(.47,.75,.26)];
  const cast=[tube(2.04,.47,.105),tube(.48,.84,.06),disk(.31,.91,.1,12)];
  const light=[new THREE.RingGeometry(.337,.383,32).translate(0,0,.915),
    new THREE.RingGeometry(1.716,1.764,48).translate(0,0,.55)];
  const fan=[];
  const blades=low?8:11;
  for(let i=0;i<blades;i++){
    // Twist the leading edges toward the viewer, sweeping the tips back.
    const g=new THREE.PlaneGeometry(1,1,low?1:3,low?3:7);
    const p=g.attributes.position;
    for(let k=0;k<p.count;k++){
      const t=p.getY(k)+.5, u=p.getX(k), r=.29+1.43*t;
      const a=(i+u*(.56-.19*t)+.44*t*t)*TAU/blades;
      p.setXYZ(k,r*Math.cos(a),r*Math.sin(a),.63+u*(.23-.12*t)+.046*Math.sin(u*Math.PI));
    }
    g.computeVertexNormals();
    fan.push(g);
  }
  const rotors=batch(fan,alloy);
  for(const rotor of rotors)rotor.name='turbine.rotor';
  // Segmented shroud, motor bolts, amber inspection slots, and wire guards.
  for(let i=0;i<12;i++){
    const a=i*TAU/12;
    cast.push(new THREE.RingGeometry(1.86,2.12,6,1,a,.49).translate(0,0,.76));
    steel.push(box(2.02,0,.76,.31,.056,.09).rotateZ(a));
    if(i%3!==1)light.push(new THREE.RingGeometry(1.955,2.005,5,1,0,.27).translate(0,0,.787).rotateZ(a+.12));
    if(!low){
      cast.push(disk(.037,.9,.065,6).translate(.405,0,0).rotateZ(a));
      steel.push(disk(.039,.78,.05,6).translate(2.027,0,0).rotateZ(a+.068));
    }
    if(i%2===0)steel.push(box(1.14,0,.814,1.42,.052,.08).rotateZ(a));
  }
  for(let i=1;i<=(low?3:6);i++)steel.push(tube(.48+1.31*i/(low?3:6),.84,.015,TAU,low?28:28+4*i));
  for(const side of [-1,1]){
    for(const y of [-1.48,1.48]){
      steel.push(box(side*1.84,y,.25,.87,.6,.44));
      cast.push(box(side*1.99,y,.49,.43,.48,.08));
      for(let k=-1;k<=1;k++)light.push(box(side*1.99,y+.117*k,.541,.27,.032,.025));
    }
    steel.push(box(side*2.43,0,.14,.48,4.38,.27));
    for(const y of [-2,2])cast.push(box(side*2.43,y,.36,.51,.37,.44));
    if(low)cast.push(new THREE.CylinderGeometry(.105,.105,4,10).translate(side*2.43,0,.38));
  }
  batch(steel,m.coated);
  batch(cast,m.machine);
  batch(light,lamps);
  let disposed=false;
  async function plumbing(){
    if(low||typeof document==='undefined')return;
    const {scene}=await new GLTFLoader().loadAsync(MODELS.pipes);
    const pipe=scene.getObjectByName('pipe_200cm_metal');
    const clip=scene.getObjectByName('pipe_support_metal');
    const resources=new Set();
    scene.traverse(o=>{
      if(!o.isMesh)return;
      resources.add(o.geometry);
      resources.add(o.material);
      for(const v of Object.values(o.material))if(v?.isTexture)resources.add(v);
    });
    if(disposed||!pipe?.isMesh||!clip?.isMesh){
      for(const resource of resources)resource.dispose();
      return;
    }
    const parts=[];
    for(const s of [-1,1])for(const dx of [-.102,.102]){
      for(const y of [-2,0])parts.push(pipe.geometry.clone().scale(1.75,1,1.75).translate(s*2.43+dx,y,.44));
      for(const y of [-.98,.98])parts.push(clip.geometry.clone().scale(1.75,1.75,1.75).translate(s*2.43+dx,y,.265));
    }
    batch(parts,pipe.material);
    const keep=new Set([pipe.material,...Object.values(pipe.material)]);
    for(const resource of resources)if(keep.has(resource))owned.add(resource);else resource.dispose();
  }
  let speed=.9;
  return {
    ready:plumbing().catch(error=>console.warn('Turbine pipe kit unavailable',error)),
    update(snapshot,dt){
      const phase=snapshot.boss?.phase;
      speed=THREE.MathUtils.damp(speed,phase==='dead'?0:phase==='fire'?2.4:.9,phase==='dead'?1.2:3,dt);
      const turn=speed*dt*(low?.35:1);
      rotors[0].rotation.z+=turn;
      rotors[1].rotation.z-=turn;
      lamps.color.setHex(0xff992e).multiplyScalar(Math.min(1,speed*1.5));
    },
    dispose(){
      disposed=true;
      for(const frame of frames)frame.removeFromParent();
      for(const item of owned)item.dispose();
      owned.clear();
    }
  };
}
