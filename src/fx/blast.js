import * as THREE from 'three';

// Draw back to front by layer: rolling smoke, incandescent gas, metal, flare.
// Each quad has a fixed seed. Only time and the blast origin change at runtime.
const vertexShader = /* glsl */`
  uniform float age, size, duration;
  uniform bool finale;
  attribute vec4 seed;
  attribute float layer;
  varying vec2 q;
  varying float kind, life, visibility, id;
  #include <clipping_planes_pars_vertex>
  void main(){
    kind=layer;
    id=seed.w;
    q=position.xy;
    float a=seed.x*6.283185;
    vec3 dir=vec3(cos(a),seed.y*1.6-.55,sin(a));
    vec3 offset=vec3(0.);
    float r=1., rot=a;
    float t=age;
    if(layer<1.5){
      bool smoke=layer<.5;
      if(smoke){
        // Fast outward pressure, then a slower buoyant drift. Keep a few
        // lobes close to the source to feed the column as the rest rises.
        t-=.06+seed.z*seed.z*(finale?1.7:.95);
        life=t/((duration-2.*seed.z*seed.z)*(.81+.19*seed.y));
        float p=clamp(life,0.,1.);
        float spread=1.-exp(-t*1.55);
        offset.xz=dir.xz*(.65+seed.y*2.)*spread;
        offset.x+=p*(.5+seed.w)+.34*sin(5.*p+a);
        offset.y=dir.y*.84*spread+(finale?3.1:6.)*p;
        r=(1.22+seed.w*.68)*(.12+.88*smoothstep(0.,.86,t)+.22*p);
        rot+=p*(seed.z-.5)*4.;
      }else{
        // Ignite clustered pockets in three waves, reusing the same quads.
        float wave=floor(seed.x*(finale?4.:3.));
        t-=seed.z*.18+wave*(finale?.70:.31);
        life=t/((finale?1.68:.83)+seed.y*.46);
        float p=clamp(life,0.,1.);
        offset=dir*(.62+seed.z)*2.1*(1.-pow(1.-p,3.));
        offset.x+=wave*(seed.y>.5?-.94:.94);
        if(finale && wave>2.5)offset.z+=2.2;
        offset.y+=1.12*p+.22*wave;
        r=(1.36+seed.w*.88)*(.16+smoothstep(0.,.27,p));
        rot+=p*(seed.z-.5)*3.;
      }
    }else if(layer<2.5){
      t-=seed.z*.12;
      life=t/(.98+seed.z*.64);
      offset=dir*(3.+seed.w*6.)*t;
      offset.y+=t*(3.-10.*t/size);
      r=.05+.19*seed.z;
      rot+=t*(seed.y-.5)*35.;
    }else if(layer>3.5){
      // A rolling front across the deck, followed by a second ring of
      // rupturing floor vents. The raised puffs stay clear of the eye.
      t-=.16+seed.z*.24;
      life=finale?t/2.8:2.;
      float progress=clamp(life,0.,1.);
      float distanceOut=2.+12.*(1.-pow(1.-progress,3.));
      offset.xz=dir.xz*distanceOut/size;
      offset.y=(-3.65+progress*(1.+seed.w*2.))/size;
      r=(.5+seed.y)*smoothstep(0.,.08,progress);
      rot+=progress*(seed.y-.5)*3.;
    }else{
      life=age/.48;
      rot=0.;
      r=5.+life*3.;
    }
    vec4 mvPosition=modelViewMatrix*vec4(offset*size,1.);
    visibility=smoothstep(.35,2.4,-mvPosition.z);
    if(life<0. || life>=1.) r=0.;
    vec2 xy=q;
    if(layer>1.5 && layer<2.5) xy.y*=.32+seed.w*.43;
    mvPosition.xy+=mat2(cos(rot),sin(rot),-sin(rot),cos(rot))*xy*r*size;
    #include <clipping_planes_vertex>
    gl_Position=projectionMatrix*mvPosition;
  }`;

const fragmentShader = /* glsl */`
  varying vec2 q;
  varying float kind, life, visibility, id;
  #include <clipping_planes_pars_fragment>
  float hash(vec2 p){
    vec3 b=fract(p.xyx*vec3(.1031,.103,.0973));
    b+=dot(b,b.yzx+33.33);
    return fract((b.x+b.y)*b.z);
  }
  float noise(vec2 p){
    vec2 i=floor(p), f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
               mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
  }
  void main(){
    #include <clipping_planes_fragment>
    float radius=length(q);
    if(radius>1. && (kind<1.5 || kind>3.5)) discard;
    vec3 rgb;
    float alpha;
    if(kind<1.5 || kind>3.5){
      vec2 p=q*3.+vec2(id*47.,life*2.);
      float n=.62*noise(p)+.26*noise(p*2.5)+.12*noise(p*6.);
      float d=radius+.65*(n-.5);
      float edge=1.-smoothstep(.22,1.,max(d,radius*.87));
      if(kind>3.5){
        rgb=mix(vec3(1.,.29,.027),vec3(.14,.101,.094),smoothstep(.08,.44,life))*(.42+n);
        alpha=edge*.76*(1.-smoothstep(.23,1.,life));
      }else if(kind<.5){
        rgb=vec3(.064,.071,.088)*(.22+1.65*n)
          +vec3(.88,.13,.009)*exp(-10.*life)*n;
        alpha=edge*.72*smoothstep(0.,.055,life)*(1.-smoothstep(.32,1.,life));
      }else{
        float heat=clamp(1.33-d*.85-life*.98,0.,1.);
        rgb=mix(vec3(.75,.024,.001),vec3(1.,.56,.04),smoothstep(.12,.72,heat));
        rgb+=vec3(.1,.55,1.)*smoothstep(.66,1.,heat);
        alpha=edge*(1.-smoothstep(.25,1.,life));
      }
    }else if(kind<2.5){
      float cut=q.x+.36*q.y;
      if(abs(cut)>.94) discard;
      rgb=vec3(.028,.023,.019)+vec3(1.,.25,.01)*(1.-life)*smoothstep(.35,.96,cut+id*.42);
      alpha=1.-smoothstep(.72,1.,life);
    }else{
      float flare=exp(-radius*4.)+.63*exp(-70.*abs(q.y)-3.*abs(q.x));
      rgb=vec3(1.,.7,.29);
      alpha=min(1.,flare*2.)*(1.-smoothstep(.62,1.,radius))*exp(-4.*life);
    }
    gl_FragColor=vec4(rgb,alpha*visibility);
    #include <colorspace_fragment>
  }`;

function blastGeometry(calm){
  const positions=[],seeds=[],layers=[],indices=[];
  let state=37;
  const random=()=>((state=Math.imul(state,1664525)+1013904223)>>>0)/4294967296;
  const counts=calm?[7,6,18,0,0]:[15,23,68,1,32];
  counts.forEach((count,layer)=>{
    for(let i=0;i<count;i++){
      const n=layers.length;
      const seed=[i*.618034%1,random(),i?random():0,random()];
      positions.push(-1,-1,0, 1,-1,0, 1,1,0, -1,1,0);
      for(let j=0;j<4;j++){seeds.push(...seed);layers.push(layer);}
      indices.push(n,n+1,n+2,n,n+2,n+3);
    }
  });
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('seed',new THREE.Float32BufferAttribute(seeds,4));
  g.setAttribute('layer',new THREE.Float32BufferAttribute(layers,1));
  g.setIndex(indices);
  return g;
}

export function createBlast(root,calm=false,core){
  const geometry=blastGeometry(calm);
  const pool=Array.from({length:5},()=>{
    const material=new THREE.ShaderMaterial({
      vertexShader,fragmentShader,transparent:true,depthWrite:false,toneMapped:false,
      clipping:true,uniforms:{age:{value:0},size:{value:1},duration:{value:0},finale:{value:false}}
    });
    const mesh=new THREE.Mesh(geometry,material);
    mesh.name='overload.blast';
    mesh.frustumCulled=false;
    mesh.renderOrder=2;
    mesh.visible=false;
    root.add(mesh);
    return mesh;
  });
  let lastTick=-1,next=0;
  return {
    update(snapshot,frame){
      const reset=snapshot.tick<lastTick;
      lastTick=snapshot.tick;
      for(const mesh of pool){
        if(!mesh.visible)continue;
        const u=mesh.material.uniforms;
        u.age.value+=frame.dt;
        if(reset || u.age.value>=u.duration.value)mesh.visible=false;
      }
      for(const e of frame.events){
        const strike=e.kind==='bossHit', fatal=strike && e.hp===0;
        if(!strike && e.kind!=='coverBreak')continue;
        const mesh=pool[strike?4:next++%4];
        mesh.position.fromArray(fatal && core ? core : e.position);
        const u=mesh.material.uniforms;
        u.age.value=fatal ? .21 : .145;
        u.finale.value=fatal;
        u.duration.value=fatal ? 10 : strike ? 4.5 : 7;
        u.size.value=fatal ? 1.87 : strike ? 1.04 : .98;
        mesh.visible=true;
      }
    },
    dispose(){
      geometry.dispose();
      for(const mesh of pool){mesh.removeFromParent();mesh.material.dispose();}
    }
  };
}
