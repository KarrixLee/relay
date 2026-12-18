import * as THREE from 'three';

// A sheet between successive clipped rays, with a hotter thread where the
// sweep touched the scenery. The live beam alone retains its white core.
export function createLaserTrail(root, center, calm) {
  const origin = new THREE.Vector3(...center);
  const life = calm ? .24 : .68;
  const capacity = 64;
  const samples = Array.from({length:capacity}, () => ({end:new THREE.Vector3(), time:0}));
  const geometry = new THREE.BufferGeometry();
  const xyz = new THREE.BufferAttribute(new Float32Array(capacity*6),3).setUsage(THREE.DynamicDrawUsage);
  const uv = new THREE.BufferAttribute(new Float32Array(capacity*4),2).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', xyz);
  geometry.setAttribute('uv', uv);
  const indices=[];
  for(let i=2;i<capacity*2;i+=2) indices.push(i-2,i-1,i, i,i-1,i+1);
  geometry.setIndex(indices);
  geometry.setDrawRange(0,0);
  const material = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, side:THREE.DoubleSide, forceSinglePass:true,
    blending:THREE.AdditiveBlending, toneMapped:false, clipping:true,
    uniforms:{gain:{value:calm?.33:.76}},
    vertexShader:`
      varying vec2 path;
      #include <clipping_planes_pars_vertex>
      void main(){
        path=uv;
        vec4 mvPosition=modelViewMatrix*vec4(position,1.);
        #include <clipping_planes_vertex>
        gl_Position=projectionMatrix*mvPosition;
      }`,
    fragmentShader:`
      varying vec2 path;
      uniform float gain;
      #include <clipping_planes_pars_fragment>
      void main(){
        #include <clipping_planes_fragment>
        float age=path.y;
        float fade=pow(max(0.,1.-age),1.7)*smoothstep(0.,.17,path.x);
        float filaments=pow(.5+.5*cos(36.*age+sin(path.x*11.+age*8.)*.65),12.);
        float edge=exp(-abs(1.-path.x)*45.);
        vec3 fire=vec3(1.,.105,.012)*(.48+.38*filaments);
        fire+=vec3(1.,.44,.065)*(edge+exp(-age*15.));
        gl_FragColor=vec4(fire,fade*gain);
        #include <colorspace_fragment>
      }`
  });
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name='overload.trail';
  mesh.frustumCulled=false;
  root.add(mesh);
  const start=new THREE.Vector3();
  let now=0, count=0, head=0, tick=-1;
  return {
    update(snapshot,dt) {
      const b=snapshot.boss;
      if(snapshot.tick<tick || b.phase==='idle') count=0;
      tick=snapshot.tick;
      now+=dt;
      while(count && now-samples[head].time>life){
        head=(head+1)%capacity;
        count--;
      }
      if(b.phase==='fire' && (!count || now-samples[(head+count-1)%capacity].time>=.011)){
        const s=samples[(head+count)%capacity];
        s.end.fromArray(b.target);
        s.time=now;
        count++;
      }
      geometry.setDrawRange(0, Math.max(0,count-1)*6);
      if(count<2)return;
      for(let i=0;i<count;i++){
        const s=samples[(head+i)%capacity], age=(now-s.time)/life;
        start.subVectors(s.end,origin).setLength(2.34).add(origin);
        // Rising heat keeps the wake legible even looking along the sweep.
        const lift=(calm?.32:1.35)*Math.sin(age*2.4);
        start.y+=lift*.45;
        xyz.setXYZ(i*2,start.x,start.y,start.z);
        xyz.setXYZ(i*2+1,s.end.x,s.end.y+lift,s.end.z);
        uv.setXY(i*2,0,age);
        uv.setXY(i*2+1,1,age);
      }
      xyz.needsUpdate=uv.needsUpdate=true;
    },
    dispose(){mesh.removeFromParent();geometry.dispose();material.dispose();}
  };
}
