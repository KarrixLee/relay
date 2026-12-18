import * as T from 'three';
import { CAB } from '../sim/lift.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// The two supplied rigs have rigid weights and no clips. Bake the bind pose into
// shared geometry once, retaining the authored UVs and each moving joint's faces.
function parts(scene, classify) {
  scene.updateMatrixWorld(true);
  const groups = [];
  scene.traverse(m => {
    if (!m.isSkinnedMesh) return;
    const {attributes:a,index} = m.geometry, pieces = new Map();
    const joints = m.skeleton.bones.map((bone,i) => {
      const matrix = m.matrixWorld.clone().multiply(m.bindMatrixInverse)
        .multiply(bone.matrixWorld).multiply(m.skeleton.boneInverses[i]).multiply(m.bindMatrix);
      return {part:classify(bone.name),matrix,normal:new T.Matrix3().getNormalMatrix(matrix)};
    });
    const v = new T.Vector3();
    for (let k=0; k<index.count; k++) {
      const i=index.getX(k), joint=joints[a.skinIndex.getX(i)];
      if (!pieces.has(joint.part)) pieces.set(joint.part,{pos:[],normal:[],uv:[],indices:[],used:new Map()});
      const piece=pieces.get(joint.part);
      if (!piece.used.has(i)) {
        piece.used.set(i,piece.used.size);
        v.fromBufferAttribute(a.position,i).applyMatrix4(joint.matrix).toArray(piece.pos,piece.pos.length);
        v.fromBufferAttribute(a.normal,i).applyNormalMatrix(joint.normal).toArray(piece.normal,piece.normal.length);
        piece.uv.push(a.uv.getX(i),a.uv.getY(i));
      }
      piece.indices.push(piece.used.get(i));
    }
    for (const [key,piece] of pieces) {
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position',new T.Float32BufferAttribute(piece.pos,3));
      geometry.setAttribute('normal',new T.Float32BufferAttribute(piece.normal,3));
      geometry.setAttribute('uv',new T.Float32BufferAttribute(piece.uv,2));
      geometry.setIndex(piece.indices);
      const mesh=new T.Mesh(geometry,m.material);
      mesh.name=m.material.name+'.'+key;
      mesh.castShadow=mesh.receiveShadow=true;
      groups.push({key,mesh});
    }
    m.geometry.dispose();
    m.skeleton.dispose();
  });
  if (!groups.some(p=>p.key==='left') || !groups.some(p=>p.key==='right'))
    throw new Error('Transit model is missing its paired joints');
  return groups;
}

function importRig(id,loader,classify,install) {
  let disposed=false;
  const owned=new Set();
  const dispose=()=>{
    disposed=true;
    for (const item of owned) item.dispose();
    owned.clear();
  };
  const load=loader===undefined && typeof document!=='undefined'
    ? url=>new GLTFLoader().loadAsync(url) : loader;
  const ready=load ? load('assets/relay/imports/'+id+'.glb').then(({scene})=>{
    const rig=parts(scene,classify);
    for(const {mesh} of rig){
      owned.add(mesh.geometry); owned.add(mesh.material);
      for(const texture of Object.values(mesh.material)) if(texture?.isTexture) owned.add(texture);
    }
    if(disposed)dispose();
    else install(rig,owned);
  }).catch(error=>console.warn('Could not fit '+id+' model',error)) : Promise.resolve();
  return {ready,dispose};
}

export function fitDoor(door,def,loader) {
  const joint=name=>{
    // The spinner halves exchange sides at 180 degrees. Attach each to
    // its destination leaf so they separate cleanly after the turn.
    if(name.startsWith('central_spinner_left'))return 'spinL';
    if(name.startsWith('central_spinner_right'))return 'spinR';
    if(name.startsWith('portal_door_left'))return 'left';
    if(name.startsWith('portal_door_right'))return 'right';
    return 'frame';
  };
  return importRig('door',loader,joint,(rig,owned)=>{
    for(const leaf of door.leaves) for(const child of leaf.children)child.visible=false;
    // The GLB's +Z face carries the running figure. Mount the ring on the
    // wall so the narrower collision jambs cannot obscure the outer artwork.
    const scale=def.height/3, front=def.depth/2, center=def.position[0];
    const pocket=1.39*scale;
    const leaves=rig[0].mesh.material.clone();
    owned.add(leaves);
    leaves.clippingPlanes=[
      new T.Plane(new T.Vector3(1,0,0),pocket-center),
      new T.Plane(new T.Vector3(-1,0,0),pocket+center),
    ];
    leaves.clipShadows=true;
    leaves.emissiveIntensity=1.65;
    for (const {key,mesh} of rig) {
      const frame=key==='frame';
      mesh.scale.set(scale,scale,frame ? .48 : def.leafDepth/.1862);
      mesh.position.set(0,-.05*scale,front+def.leafDepth/2+(frame ? .116 : .018));
      const left=key==='left'||key==='spinL';
      const parent=frame?door.group:door.leaves[left?0:1];
      if(!frame){
        mesh.material=leaves;
        parent.userData.openX=(left?-1:1)*(pocket+.01);
        if(key==='spinL'||key==='spinR'){
          const axisY=1.0726; // common hub of the two supplied half-discs
          mesh.geometry.translate(0,-axisY,0);
          mesh.position.y+=axisY*scale;
          mesh.rotation.z=-Math.PI*(door.turn??0);
          (door.spinners??=[]).push(mesh);
        }
      }
      parent.add(mesh);
    }
    // Dark jamb returns bridge the round casting to the rectangular lift throat.
    const top=def.height+.008, w=1.51*scale, half=def.width/2;
    const cut=new T.Shape();
    cut.moveTo(-w,0);
    cut.lineTo(-w,top);cut.lineTo(w,top);cut.lineTo(w,0);
    cut.lineTo(half,0);cut.lineTo(half,2.46*scale);
    cut.lineTo(-half,2.46*scale);cut.lineTo(-half,0);
    cut.closePath();
    const collar=new T.Mesh(new T.ExtrudeGeometry(cut,{depth:.035,bevelEnabled:false}),
      new T.MeshStandardMaterial({name:'socket',color:0x333940,metalness:.42,roughness:.46}));
    collar.name='door.socket';
    collar.position.z=front-.03;
    owned.add(collar.geometry);
    owned.add(collar.material);
    collar.receiveShadow=true;
    door.group.add(collar);

    // A stationary faceplate hides the moving leaf corners in the pockets,
    // including from an oblique view through a portal.
    const rim = new T.Shape();
    const radius=1.295*scale, cy=1.023*scale, edge=1.46*scale;
    const start=-Math.asin(cy/radius);
    rim.moveTo(-edge,0);
    rim.lineTo(-edge,2.435*scale);
    rim.lineTo(edge,2.435*scale);
    rim.lineTo(edge,0);
    for(let i=0;i<=96;i++){
      const a=start+(Math.PI-2*start)*i/96;
      rim.lineTo(radius*Math.cos(a),cy+radius*Math.sin(a));
    }
    rim.closePath();
    const mask=new T.Mesh(new T.ExtrudeGeometry(rim,{depth:.016,bevelEnabled:false}),collar.material);
    mask.name='door.pocketCover';
    mask.position.z=front+def.leafDepth+.022;
    mask.receiveShadow=true;
    owned.add(mask.geometry);
    door.group.add(mask);
  });
}

// The simulation owns easing and collision. Rendering is a pure pose so
// a pause, restart or late model load cannot leave the hub out of sync.
export function poseDoor(door,snapshot){
  if(snapshot.doorFraction==null)return false;
  const gap=T.MathUtils.clamp(snapshot.doorFraction,0,1);
  const releasing=door.gap===0 && gap>0;
  door.gap=gap;
  door.turn=gap>0 ? 1 : T.MathUtils.clamp(snapshot.doorTurn??0,0,1);
  if(door.spinners)for(const mesh of door.spinners)mesh.rotation.z=-Math.PI*door.turn;
  for(const leaf of door.leaves)leaf.position.x=leaf.userData.openX*gap;
  return releasing;
}

export function fitLifts(cabs,loader) {
  const joint=name=>name.startsWith('spinnydoor_left')?'left':name.startsWith('spinnydoor_right')?'right':'body';
  return importRig('elevator',loader,joint,rig=>{
    for(const c of cabs){
      for(const child of c.cab.children){
        // The circular car leaves four open corners above the rectangular shaft.
        child.visible=child.name===c.def.id+'.floor';
        if(child.visible)child.position.y=-.018;
      }
      const root=new T.Group();
      root.name=c.def.id+'.import';
      root.position.y=.014;
      root.rotation.y=-Math.PI/2;
      // The parent turns the whole cab toward its landing. Local -Z is
      // always the entrance. Leave the extra platform depth behind the car.
      root.position.z=-(c.def.rearClearance ?? 0)/2;
      const scale=c.def.size[0]/2*.96;
      root.scale.setScalar(scale);
      // Inner edge of the supplied leaves at their closed seam, in model units.
      c.seamRadius=.9657927*scale;
      c.cab.add(root);
      c.rotors=[];
      for(const {key,mesh} of rig){
        const part=mesh.clone();
        root.add(part);
        if(key!=='body') c.rotors.push({mesh:part,side:key==='left'?-1:1});
      }
      turnLift(c,c.doors??1);
    }
  });
}

export function turnLift(c,doors) {
  c.doors=doors;
  if(!c.rotors)return;
  // Convert the linear gap to the rotation of the inner edge of each curved leaf.
  const theta=Math.asin(doors*CAB.door/(2*c.seamRadius));
  for(const r of c.rotors)r.mesh.rotation.y=r.side*theta;
}

// A single reusable batch of short hot streaks from the two latch points.
// Positions follow the door pivot, so the burst is visible through a portal too.
export function latchBurst(door,def){
  const count=48, xyz=new Float32Array(count*6);
  const geo=new T.BufferGeometry();
  const pos=new T.BufferAttribute(xyz,3).setUsage(T.DynamicDrawUsage);
  geo.setAttribute('position',pos);
  const mat=new T.LineBasicMaterial({color:0xffcb78,transparent:true,depthWrite:false,blending:T.AdditiveBlending});
  const sparks=new T.LineSegments(geo,mat);
  sparks.name='door.release';
  sparks.visible=false;
  sparks.frustumCulled=false;
  door.group.add(sparks);
  let t=Infinity;
  return (trigger,dt,enabled)=>{
    if(trigger)t=0;
    if(!enabled)t=Infinity;
    sparks.visible=t<.54;
    if(!sparks.visible)return;
    for(let i=0;i<count;i++){
      const side=i%2?1:-1;
      const time=Math.max(0,t-(i%7)*.018);
      for(let j=0;j<2;j++){
        const a=Math.max(0,time-j*.018);
        pos.setXYZ(i*2+j,
          side*(def.width*.45+a*(1.5*Math.sin(i*4.72)-.35)),
          def.height*.47+a*(1+2*Math.cos(i*7.09))-4.9*a*a,
          def.depth/2+.15+a*(.65+.5*Math.sin(i*2.4)));
      }
    }
    pos.needsUpdate=true;
    mat.opacity=Math.min(1,3*(.54-t));
    t+=dt;
  };
}
