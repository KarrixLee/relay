import {createWreck} from './wreck.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// A spherical induction motor in a segmented ceramic shroud. All dimensions
// are in metres. Local +Z is the firing axis; the rotor stays on the beam origin.
const TAU = Math.PI * 2;
const smooth = THREE.MathUtils.smoothstep;
const torus = (r, w, z, sweep = TAU, n = 64) =>
  new THREE.TorusGeometry(r, w, w<.035?5:8, n, sweep).translate(0, 0, z);
const drum = (r, h, z) => new THREE.CylinderGeometry(r, r, h, 56).rotateX(Math.PI/2).translate(0, 0, z);
const block = (w,h,d,x,y,z) => new THREE.BoxGeometry(w,h,d).translate(x,y,z);

// Spherical armour segment; parameterize from the pupil toward the rear.
// Curved corners and the beveled edges catch the emergency lamps.
function plate(radius, from, to, width, thickness, low) {
  const columns = low ? 8 : 16;
  // Keep full latitude resolution on armour, not on 4 cm running lights.
  const rows = to-from < .08 ? 3 : low ? 10 : 20;
  const g = new THREE.PlaneGeometry(1,1,columns,rows);
  const pos = g.attributes.position;
  for (let j=0; j<=rows; j++) for (let i=0; i<=columns; i++) {
    const v=j/rows, u=i/columns, theta=from+(to-from)*v;
    const edge = Math.min(j, rows-j, i, columns-i);
    const inset = Math.max(0, 1-Math.min(v,1-v)*14);
    const a=(u-.5)*(width-.11*inset*inset);
    const r=radius - (edge===0 ? thickness : 0);
    pos.setXYZ(j*(columns+1)+i,r*Math.sin(theta)*Math.cos(a),r*Math.sin(theta)*Math.sin(a),r*Math.cos(theta));
  }
  g.computeVertexNormals();
  return g;
}

export function createOverseer(root, level, materials={}, low=false) {
  const group = new THREE.Group();
  group.name = 'overseer';
  group.position.fromArray(level.boss.center);
  root.add(group);
  const owned = new Set();
  const own = o => { owned.add(o); return o; };
  const metal = (name,color,roughness,metalness,extra={}) => own(new THREE.MeshStandardMaterial({
    name:'overseer.'+name,color,roughness,metalness,...extra,
  }));
  const shell = metal('ceramic',0xfffbf3,.29,.16,{side:THREE.DoubleSide,emissive:0x242529});
  const iron = metal('iron',0x323946,.42,.65,{side:THREE.DoubleSide,normalMap:materials.machine?.normalMap ?? null});
  const copper = metal('bus',0xe28844,.32,.73,{emissive:0x351604});
  const obsidian = metal('lens',0x0a121f,.13,.47);
  const lamp = own(new THREE.MeshBasicMaterial({name:'overseer.lamp',color:0xff6418,toneMapped:false}));
  const hot = own(new THREE.MeshBasicMaterial({name:'overseer.pupil',color:0xffe4bc,toneMapped:false}));
  function mesh(parent,g,m) {
    const obj=new THREE.Mesh(own(g),m);
    obj.castShadow = !low && m===shell;
    obj.receiveShadow=m.isMeshStandardMaterial===true;
    parent.add(obj);
    return obj;
  }
  function batch(parent,geos,m) {
    const g=mergeGeometries(geos);
    geos.forEach(o=>o.dispose());
    return mesh(parent,g,m);
  }
  const cage = new THREE.Group();
  group.add(cage);
  const petal = new THREE.Group();
  // Split shell with a recessed conducting channel, wrapping around the rear.
  batch(petal, [plate(2.18,.48,1.36,.956,.052,low), plate(2.14,1.42,2.63,.94,.052,low)],shell);
  const spine = [plate(2.08,.435,2.72,.992,.036,low)];
  const bands = [plate(2.195,.67,.71,.917,0,low)];
  const traces = [plate(2.097,1.37,1.405,.84,0,low),plate(2.1,.445,.466,.81,0,low)];
  for(const side of [-1,1]) {
    spine.push(torus(1.95,.085,0,2.22,32).rotateZ(-1.14).rotateX(Math.PI/2).rotateZ(.38*side));
    bands.push(torus(1.975,.029,0,2.05,26).rotateZ(-1.08).rotateX(Math.PI/2).rotateZ(.435*side));
    for(let k=0;k<4;k++) {
      const t=.92+k*.078;
      spine.push(block(.054,.215,.054,2.175,0,0).rotateY(t-Math.PI/2).rotateZ(.31*side));
    }
    traces.push(block(.024,.036,.41,2.179,0,0).rotateY(-.41).rotateZ(.19*side));
  }
  batch(petal,spine,iron);
  batch(petal,bands,copper);
  batch(petal,traces,lamp);
  const petals=[];
  for(let i=0;i<6;i++){
    const joint=new THREE.Group();
    joint.rotation.z=i*TAU/6;
    cage.add(joint);
    const blade=i===0?petal:petal.clone();
    joint.add(blade);
    petals.push(blade);
  }

  // Six identical plates articulate on separate hinges. Draw four instanced
  // finishes during combat, retaining each original joint for the wreck.
  const finishes=petal.children.map(source=>{
    const mesh=own(new THREE.InstancedMesh(source.geometry,source.material,petals.length));
    mesh.name='overseer.instances.'+source.material.name;
    mesh.castShadow=source.castShadow;
    mesh.receiveShadow=source.receiveShadow;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3(),3.6);
    cage.add(mesh);
    return mesh;
  });
  const matrix=new THREE.Matrix4();
  function posePetals(){
    for(let i=0;i<petals.length;i++){
      const blade=petals[i];
      blade.visible=false;
      blade.parent.updateMatrix();
      blade.updateMatrix();
      matrix.multiplyMatrices(blade.parent.matrix,blade.matrix);
      for(const mesh of finishes)mesh.setMatrixAt(i,matrix);
    }
    for(const mesh of finishes)mesh.instanceMatrix.needsUpdate=true;
  }
  posePetals();

  const eye = new THREE.Group();
  group.add(eye);
  const sockets = [drum(.874,.78,1.345),torus(.809,.093,1.767),torus(.6,.064,1.85)];
  const coils = [torus(.85,.018,1.844),torus(.49,.022,1.939)];
  const leds = [torus(.718,.016,1.85), torus(.456,.02,1.951)];
  for(let i=0;i<36;i++){
    const a=i*TAU/36;
    sockets.push(block(.205,.066,.115,.8,0,1.822).rotateZ(a));
    (i%3===0?leds:coils).push(block(.122,.022,.016,.8,0,1.886).rotateZ(a));
  }
  batch(eye,sockets,iron);
  batch(eye,coils,copper);
  const dial=batch(eye,leds,lamp);
  batch(eye,[drum(.712,.112,1.792),drum(.54,.154,1.875),torus(.365,.071,1.98)],obsidian);
  const pupil = new THREE.Group();
  eye.add(pupil);
  batch(pupil,[torus(.282,.032,2.016),drum(.225,.04,2.012)],lamp);
  mesh(pupil,new THREE.SphereGeometry(.169,32,16).scale(1,1,.46).translate(0,0,2.035),hot);

  // Independent gimbals accelerate into the discharge. Broken arcs leave the
  // spherical target visible even when the player flanks the motor.
  const orbits = [];
  for(let i=0;i<2;i++) {
    const mount = new THREE.Group(), rotor=new THREE.Group();
    group.add(mount); mount.add(rotor);
    mount.rotation.x = i ? -.77 : .66;
    mount.rotation.y = i ? -.5 : .33;
    const tracks=[], rails=[], ribs=[];
    const r=2.31+i*.14;
    for(let k=0;k<3;k++) {
      const a=TAU*k/3;
      rails.push(torus(r,.036,0,1.48,28).rotateZ(a));
      tracks.push(torus(r+.043,.012,0,1.4,28).rotateZ(a+.04));
      for (let j=0;j<5;j++) ribs.push(block(.145,.05,.11,r,0,0).rotateZ(a+.075*j));
    }
    batch(rotor,rails,iron);
    batch(rotor,ribs,copper);
    batch(rotor,tracks,lamp);
    orbits.push(mount);
  }
  const coreMat = own(new THREE.ShaderMaterial({
    uniforms:{t:{value:0},energy:{value:1},tint:{value:new THREE.Color()}},
    vertexShader:`
      varying vec3 p, n, view;
      void main(){
        p=position;
        vec4 mv=modelViewMatrix*vec4(position,1.);
        view=-mv.xyz;
        n=normalMatrix*normal;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader:`
      uniform float t, energy;
      uniform vec3 tint;
      varying vec3 p, n, view;
      void main(){
        float fres=1.-abs(dot(normalize(n),normalize(view)));
        float u=p.y*7.+sin(p.z*5.-t)+cos(5.*p.x+t*.6);
        float strands=pow(.5+.5*sin(u*3.+t*2.),8.);
        vec3 fire=tint*(.62+strands*.36+fres*.55)+vec3(.76)*pow(fres,3.);
        gl_FragColor=vec4(mix(vec3(.018),fire,energy),1.);
      }`
  }));
  mesh(group,new THREE.SphereGeometry(1.12,low?24:48,low?16:32),coreMat);

  // Additive diffraction, depth-tested so neither cover nor the iris housing
  // leaks light when approached from behind.
  const bloom = own(new THREE.ShaderMaterial({
    uniforms:{tint:{value:new THREE.Color()},energy:{value:1}},
    transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    vertexShader:`varying vec2 p;
      void main(){p=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 p;uniform vec3 tint;uniform float energy;
      void main(){
        float a=exp(-length(p)*5.)+.47*exp(-abs(p.y)*45.-abs(p.x)*3.);
        gl_FragColor=vec4(tint*a*energy*(1.-smoothstep(.65,1.,length(p))),1.);
      }`
  }));
  mesh(eye,new THREE.PlaneGeometry(4.8,4.8).translate(0,0,2.125),bloom);
  // A soft halo hugging the shell's outline, always facing the camera: one quad at the centre, so
  // the shell's near side hides its middle and only the rim bloom shows. It takes the lamp colour.
  const halo = own(new THREE.ShaderMaterial({
    uniforms:{tint:{value:new THREE.Color()},energy:{value:.4}},
    transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    vertexShader:`varying vec2 p;
      void main(){p=position.xy;vec4 c=modelViewMatrix*vec4(0.,0.,0.,1.);c.xy+=position.xy;gl_Position=projectionMatrix*c;}`,
    fragmentShader:`varying vec2 p;uniform vec3 tint;uniform float energy;
      void main(){
        float d=length(p), out_=max(d-2.15,0.);
        float a=(exp(-out_*2.4)*.75+exp(-out_*.8)*.25)*smoothstep(1.3,2.15,d)*(1.-smoothstep(3.6,4.2,d));
        gl_FragColor=vec4(tint*a*energy,1.);
      }`
  }));
  const haloMesh=mesh(group,new THREE.PlaneGeometry(8.4,8.4),halo);
  haloMesh.frustumCulled=false;
  haloMesh.renderOrder=2;

  const front=new THREE.Vector3(0,0,1), dir=new THREE.Vector3();
  const aim=new THREE.Quaternion();
  const idle=new THREE.Color(0xff8027), attack=new THREE.Color(0xff220a), exposed=new THREE.Color(0x23eaff);
  const white=new THREE.Color(0xfff5d7);
  const wreck=createWreck(root,petals,eye,orbits,low);
  let time=0, opening=0, death=0;
  return {
    update(snapshot,dt=0) {
      const b=snapshot?.boss;
      if(!b) return;
      time+=dt;
      const charging=b.phase==='aim', shot=b.phase==='fire', open=b.phase==='recharge';
      const hit=b.phase==='hit', dead=b.phase==='dead';
      if(dead){
        death+=dt;
        group.visible=false;
        wreck.update(dt);
        for(const blade of petals)blade.visible=true;
        lamp.color.copy(attack).multiplyScalar(Math.exp(-death*1.8));
        hot.color.copy(white).multiplyScalar(Math.exp(-death*3.4));
        bloom.uniforms.energy.value=0;
        return;
      }
      wreck.reset();
      group.visible=true;
      death=0;
      const power=shot ? 1 : charging ? smooth(b.progress,0,1) : 0;
      const flash=hit ? 1-smooth(b.progress,0,.09) : 0;
      opening=THREE.MathUtils.damp(opening,open?1:0,12,dt);
      if (b.target) {
        dir.fromArray(b.target).sub(group.position);
        if(dir.lengthSq()>.001) {
          aim.setFromUnitVectors(front,dir.normalize());
          group.quaternion.slerp(aim,shot ? 1 : 1-Math.exp(-dt*15));
        }
      }
      cage.rotation.z+=dt*(.105+.44*power+.22*opening);
      const pulse=.5+.5*Math.sin(time*2.3);
      for(let i=0;i<petals.length;i++){
        const blade=petals[i];
        blade.position.x=.023*pulse+opening*(.81+.17*(i%2))+flash*.2;
        blade.position.z=-opening*.74;
        blade.rotation.y=opening*.72;
      }
      posePetals();
      for(let i=0;i<orbits.length;i++){
        const orbit=orbits[i];
        orbit.rotation.z+=dt*(i?1:-1)*(.42+power*2.2+opening*.9);
        orbit.scale.setScalar(1+.11*opening);
      }
      dial.rotation.z+=dt*(.27+power*2);
      eye.scale.setScalar(1-.76*opening);
      eye.position.z=-opening*.55;
      pupil.scale.x=pupil.scale.y=.86+.1*pulse+.33*power;
      lamp.color.copy(idle).lerp(attack,power).lerp(exposed,opening).lerp(white,flash);
      hot.color.copy(white);
      bloom.uniforms.tint.value.copy(lamp.color);
      bloom.uniforms.energy.value=.69+power*1.65;
      halo.uniforms.tint.value.copy(lamp.color);
      halo.uniforms.energy.value=.9+1.2*power+.6*opening+flash;
      coreMat.uniforms.t.value=time;
      coreMat.uniforms.tint.value.copy(lamp.color);
      coreMat.uniforms.energy.value=.22+.78*opening;
    },
    dispose(){
      wreck.reset();
      group.removeFromParent();
      for(const o of owned) o.dispose();
      owned.clear();
    }
  };
}
