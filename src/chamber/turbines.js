import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MODELS} from './dressing.js';

const TAU=Math.PI*2;
const box=(x,y,z,w,h,d)=>new THREE.BoxGeometry(w,h,d).translate(x,y,z);
const disk=(radius,z,depth,sides=48)=>new THREE.CylinderGeometry(radius,radius,depth,sides).rotateX(Math.PI/2).translate(0,0,z);
const tube=(radius,z,thickness,arc=TAU,sides=56)=>new THREE.TorusGeometry(radius,thickness,6,sides,arc).translate(0,0,z);

// A matching pair of exhaust turbines. Local +Z points toward the arena.
// Each stage is batched by finish, with one moving mesh per impeller.
export function createTurbines(root,m,low=false){
  const stations=[[14,4.45,0,-Math.PI/2],[-5.2,4.45,-14,0]];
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

  const steel=[disk(2.09,.23,.54),tube(1.96,.62,.13),tube(1.82,.79,.062),disk(.47,.75,.26)];
  const cast=[tube(2.04,.47,.105),tube(.48,.84,.06),disk(.31,.91,.1,12)];
  const light=[tube(.36,.9,.023),tube(1.74,.535,.024)];
  const fan=[];
  const blades=low?12:18;
  for(let i=0;i<blades;i++){
    // Twist the leading edges toward the viewer, sweeping the tips back.
    const g=new THREE.PlaneGeometry(1,1,low?1:3,low?3:7);
    const p=g.attributes.position;
    for(let k=0;k<p.count;k++){
      const t=p.getY(k)+.5, u=p.getX(k), r=.29+1.43*t;
      const a=(i+u*.91+.61*t*t)*TAU/blades;
      p.setXYZ(k,r*Math.cos(a),r*Math.sin(a),.63+u*(.23-.12*t)+.046*Math.sin(u*Math.PI));
    }
    g.computeVertexNormals();
    fan.push(g);
  }
  const rotors=batch(fan,alloy);
  batch([disk(1.81,.51,.012)],m.seam);
  // Segmented shroud, motor bolts, amber inspection slots, and wire guards.
  for(let i=0;i<12;i++){
    const a=i*TAU/12;
    cast.push(new THREE.RingGeometry(1.86,2.12,6,1,a,.49).translate(0,0,.76));
    steel.push(box(2.02,0,.76,.31,.056,.09).rotateZ(a));
    if(i%3!==1)light.push(tube(1.98,.771,.025,.27,6).rotateZ(a+.12));
    if(!low){
      cast.push(disk(.037,.9,.065,6).translate(.405,0,0).rotateZ(a));
      steel.push(disk(.039,.78,.05,6).translate(2.027,0,0).rotateZ(a+.068));
    }
    if(i%2===0)steel.push(box(1.14,0,.814,1.42,.052,.08).rotateZ(a));
  }
  for(let i=1;i<=(low?3:6);i++)steel.push(tube(.48+1.31*i/(low?3:6),.84,.015));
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
