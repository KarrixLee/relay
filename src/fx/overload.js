import * as THREE from 'three';
import { createSparkPool, createRingPool, rand } from './common.js';

// One indexed mesh for the lance, two helical tendrils and both optical flares.
// Its ribbons face each viewing camera (including the two portal passes).
const vertexShader = /* glsl */`
  uniform vec3 uFrom, uTo, uAxis, uSide, uUp;
  uniform float uTime, uFire, uCharge;
  attribute float aPart;
  varying vec2 v;
  varying float part, distanceAlong, fade;
  #include <clipping_planes_pars_vertex>
  void main() {
    part = aPart;
    v = uv * 2. - 1.;
    float len = distance(uFrom, uTo);
    distanceAlong = uv.x * len;
    vec4 mvPosition;
    if(part < 2.5) {
      vec3 p = mix(uFrom, uTo, uv.x);
      float w = mix(.097, .85, uFire);
      if(part > .5) {
        float theta = distanceAlong * 2.55 - uTime * 12. + (part-1.) * 3.141593;
        float radius = .23 * sin(3.141593 * uv.x) * (1. + .17 * sin(theta * 2.3));
        p += radius * (cos(theta) * uSide + sin(theta) * uUp);
        w = .052 * uFire;
      }
      mvPosition = modelViewMatrix * vec4(p, 1.);
      vec3 axis = mat3(modelViewMatrix) * uAxis;
      vec3 normal = cross(axis, mvPosition.xyz);
      mvPosition.xyz += normal * inversesqrt(max(dot(normal,normal), .000001)) * v.y * w;
    } else {
      bool muzzle = part < 3.5;
      mvPosition = modelViewMatrix * vec4(muzzle ? uFrom : uTo, 1.);
      float scale = muzzle ? .36 + 1.1*uCharge + .55*uFire : .21 + .3*uCharge + .75*uFire;
      mvPosition.xy += v * vec2(1.7, 1.) * scale;
    }
    fade = smoothstep(.12, .9, -mvPosition.z);
    #include <clipping_planes_vertex>
    gl_Position = projectionMatrix * mvPosition;
  }`;

const fragmentShader = /* glsl */`
  uniform float uTime, uFire, uCharge;
  varying vec2 v;
  varying float part, distanceAlong, fade;
  #include <clipping_planes_pars_fragment>
  void main() {
    #include <clipping_planes_fragment>
    vec3 red = vec3(1., .065, .003);
    vec3 amber = vec3(1., .36, .018);
    vec3 white = vec3(1., .96, .73);
    vec3 light;
    float d = abs(v.y);
    if(part < .5) {
      float pulse = .5 + .5 * cos(8.*distanceAlong - 21.*uTime);
      if(uFire < .5) {
        float markers = smoothstep(.22,.52,pulse);
        light = red * (.38*exp(-d*3.) + (1.-smoothstep(.04,.18,d))*(.36+.64*markers));
        light *= .52+.6*uCharge;
      } else {
        light = red * exp(-d*5.) * (.88+.18*pulse)
          + amber * 1.25 * exp(-d*12.)
          + white * (1.-smoothstep(.046,.112+.018*pulse,d));
      }
    } else if(part < 2.5) {
      light = amber * (1.-smoothstep(.0,1.,d)) + white * exp(-d*8.);
    } else {
      vec2 q = v*vec2(1.7,1.);
      float r = length(q);
      float flare = exp(-abs(q.y)*65.-abs(q.x)*2.6);
      float iris = exp(-abs(r-(.58-.32*uCharge))*86.) * (1.-uFire);
      light = (red*exp(-r*3.7)+amber*exp(-r*9.)+white*(2.*exp(-r*22.)+.72*flare)+amber*iris)
        * (.42+.68*uCharge+.36*uFire) * (1.-smoothstep(.76,1.,max(abs(v.x),abs(v.y))));
    }
    if(part < 2.5) light *= 1.-smoothstep(.70,1.,d);
    gl_FragColor = vec4(light * fade,1.);
    #include <colorspace_fragment>
  }`;

function lanceGeometry(low) {
  const uv = [], part = [], index = [];
  for (let k=0; k<5; k++) {
    if (low && (k===1 || k===2)) continue;
    const segments = k===1 || k===2 ? 112 : 1;
    for (let i=0; i<=segments; i++) {
      const j = part.length;
      part.push(k,k);
      uv.push(i/segments,0,i/segments,1);
      if (i) index.push(j-2,j,j-1, j,j+1,j-1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(part.length*3),3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part,1));
  g.setIndex(index);
  return g;
}

export function createOverloadFX(root, level, low=false) {
  const group = new THREE.Group();
  group.name = 'overload.fx';
  const center = new THREE.Vector3().fromArray(level.boss.center);
  const axis = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3();
  const from = new THREE.Vector3(), to = new THREE.Vector3(), direction = new THREE.Vector3();
  const uniforms = {
    uFrom:{value:from}, uTo:{value:to}, uAxis:{value:axis}, uSide:{value:side}, uUp:{value:up},
    uTime:{value:0}, uCharge:{value:0}, uFire:{value:0},
  };
  const mat = new THREE.ShaderMaterial({uniforms, vertexShader, fragmentShader, clipping:true,
    side:THREE.DoubleSide, forceSinglePass:true, transparent:true, depthWrite:false,
    blending:THREE.AdditiveBlending, toneMapped:false});
  const lance = new THREE.Mesh(lanceGeometry(low), mat);
  lance.name = 'overload.lance';
  lance.frustumCulled = false;
  const count = lance.geometry.index.count;
  lance.geometry.setDrawRange(0,0);
  const sparks = createSparkPool(low ? 144 : 544);
  const rings = createRingPool(8);
  rings.mesh.material.forceSinglePass = true;
  const light = low ? null : new THREE.PointLight(0xff490e,0,6,2);
  if (light) group.add(light);
  group.add(lance, sparks.mesh, rings.mesh);
  root.add(group);
  let time=0, previous='', budget=0, glow=0;

  function shower(origin, n, speed, inward, impact, radius=2.31) {
    const p = sparks.p;
    for(let i=0; i<n; i++){
      const az = rand()*Math.PI*2, y = rand()*2-1, radial = Math.sqrt(1-y*y);
      direction.set(Math.cos(az)*radial,y,Math.sin(az)*radial);
      if (impact && direction.dot(axis)>0) direction.reflect(axis);
      const dist = inward ? 1+rand()*1.8 : impact ? .05 : radius;
      p.x = origin.x+direction.x*dist;
      p.y = origin.y+direction.y*dist;
      p.z = origin.z+direction.z*dist;
      p.life = inward ? .45 : .27+rand()*.65;
      const v = inward ? -dist/.34 : speed*(.27+.73*rand());
      p.vx = direction.x*v; p.vy = direction.y*v; p.vz = direction.z*v;
      p.r=1.8; p.g=.14+.62*rand(); p.b=.01+.1*rand();
      p.gravity=inward ? 0 : .75; p.drag=inward ? 0 : 1.15;
      p.stretch=inward ? .035 : .052; p.flicker=.23; p.size=.035+.065*rand();
      sparks.emit();
    }
  }

  function shock(at, radius, life, flat) {
    const p=rings.p;
    p.x=at.x; p.y=at.y; p.z=at.z;
    p.ny=flat ? 1 : 0;
    p.life=life; p.radius=radius; p.width=.045;
    p.r=1.25; p.g=.36; p.b=.05;
    rings.emit();
  }

  const debrisOrigin = new THREE.Vector3();
  const fronts=[.48,1.1,1.95];
  let sinceRupture=0, wave=0;
  // Dense jets from severed conduits, then cooling embers. Reuse the
  // laser's existing GPU particle buffer while the emitter is offline.
  function ejection(i){
    const a=i*2.4;
    debrisOrigin.copy(center);
    debrisOrigin.x+=Math.cos(a)*4;
    debrisOrigin.z+=Math.sin(a)*4;
    debrisOrigin.y=1.7+i*.9;
    shock(debrisOrigin,8,1.1,true);
    const p=sparks.p;
    for(let j=0;j<(low?28:152);j++){
      const theta=a+Math.floor(j/18)*2.4+rand()*.14;
      const speed=5+rand()*13;
      p.x=debrisOrigin.x;p.y=debrisOrigin.y;p.z=debrisOrigin.z;
      p.vx=Math.cos(theta)*speed;p.vy=1+rand()*12;p.vz=Math.sin(theta)*speed;
      p.life=1.3+rand()*1.9;
      p.r=2.4;p.g=.32+rand()*.74;p.b=.07;
      p.gravity=.82;p.drag=.87;p.stretch=.115;p.flicker=.19;p.size=.07+rand()*.11;
      sparks.emit();
    }
  }
  function update(snapshot,dt,camera,events=[]) {
    const b=snapshot?.boss;
    const phase=b?.phase ?? 'idle', fire=phase==='fire', aim=phase==='aim';
    time += dt;
    const charge=fire ? 1 : aim ? THREE.MathUtils.clamp(b.progress ?? 0,0,1) : 0;
    uniforms.uTime.value=time;
    uniforms.uCharge.value=charge;
    uniforms.uFire.value=fire ? 1 : 0;
    const changed=phase!==previous;
    if (changed) budget=0;
    glow *= Math.exp(-dt*6);
    if (phase==='idle' && changed) {
      // Drop effects left over from the previous encounter on restart.
      time += 2;
      glow=0;
    }
    sparks.update(time);
    rings.update(time);
    let active=false;
    if ((aim || fire) && b.target) {
      to.fromArray(b.target);
      axis.subVectors(to, center);
      active=axis.lengthSq()>2.35*2.35;
      if (active) {
        axis.normalize();
        if (Math.abs(axis.y)>.99) up.set(0,0,1); else up.set(0,1,0);
        side.crossVectors(axis,up).normalize();
        up.crossVectors(side,axis);
        from.copy(center).addScaledVector(axis,2.34);
        to.addScaledVector(axis,-.01);
        if (fire && changed) {
          shock(from,2.35,.36,false);
          shock(to,1.75,.32,false);
          shower(to,low ? 24 : 90,9,false,true);
        }
        budget+=Math.min(dt,.12)*(fire ? 410 : 80+200*charge)*(low ? .25 : 1);
        const n=Math.floor(budget);
        budget-=n;
        shower(fire ? to : from,n,8,aim,fire);
        if (light) {
          light.position.copy(fire ? to : from).addScaledVector(axis,fire ? -.48 : .42);
          glow=fire ? 30+3*Math.sin(36*time) : 3+21*charge*charge;
        }
      }
    }
    lance.geometry.setDrawRange(0,active ? count : 0);
    if (changed && (phase==='hit' || phase==='dead')) {
      const dead=phase==='dead';
      sinceRupture=0;wave=0;
      shock(center,dead ? 21 : 8,dead ? 1.85 : .74,true);
      shock(center,dead ? 8 : 4.5,dead ? .95 : .52,false);
      shower(center,low ? 105 : dead ? 404 : 220,dead ? 17 : 11,false,false);
      if (light) {
        light.position.copy(center);
        glow=dead ? 490 : 148;
      }
    }
    for (const event of events) if (event.kind==='coverBreak') {
      debrisOrigin.fromArray(event.position);
      shock(debrisOrigin,3.7,.48,true);
      shower(debrisOrigin,low ? 32 : 125,12,false,false,.45);
    }
    if(phase==='dead'){
      sinceRupture+=dt;
      while(wave<fronts.length && sinceRupture>=fronts[wave]){
        ejection(wave++);
        if(light){light.position.copy(debrisOrigin);glow=370;}
      }
    }
    if(light){
      light.distance=phase==='dead'?22:phase==='hit'?11:6;
      light.intensity=glow;
    }
    sparks.update(time);
    rings.update(time);
    previous=phase;
  }
  function dispose(){
    group.removeFromParent();
    lance.geometry.dispose(); mat.dispose();
    sparks.dispose(); rings.dispose();
    light?.dispose();
  }
  return {update,dispose};
}
