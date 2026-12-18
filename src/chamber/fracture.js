import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createSparkPool } from '../fx/common.js';
import { SPACE_ASSETS } from './space.js';

// The west hatch is a window on an effectively infinite sky. Reconstruct its
// direction in world space so the limb and stars stay fixed in portal views.
const skyVertex = /* glsl */`
  varying vec3 ray;
  #include <clipping_planes_pars_vertex>
  void main(){
    vec4 mvPosition=modelViewMatrix*vec4(position,1.);
    ray=(modelMatrix*vec4(position,1.)).xyz-cameraPosition;
    #include <clipping_planes_vertex>
    gl_Position=projectionMatrix*mvPosition;
  }`;
const skyFragment = /* glsl */`
  uniform sampler2D surface, cloud;
  uniform float spin;
  varying vec3 ray;
  #include <clipping_planes_pars_fragment>
  float seed(vec2 p){return fract(sin(dot(p,vec2(43.35,113.91)))*34639.192);}
  void main(){
    #include <clipping_planes_fragment>
    vec3 rd=normalize(ray);
    vec2 uv=vec2(atan(rd.z,-rd.x),asin(clamp(rd.y,-1.,1.)));
    vec3 c=texture2D(cloud,uv*.29+.5).rgb;
    c=c*c*vec3(.55,1.,2.)+.002;
    vec2 grid=uv*66.;
    float h=seed(floor(grid));
    vec2 d=fract(grid)-vec2(.13+.74*fract(h*304.),.13+.74*fract(h*147.));
    float px=clamp(length(fwidth(grid))*.38,.016,.16);
    c+=vec3(.84,.94,1.)*step(.72,h)*exp(-dot(d,d)/(px*px))*(.3+2.2*pow(h,24.));
    vec3 center=normalize(vec3(-1.,-.34,-.14))*1.55;
    float b=dot(rd,center);
    float alt=length(b*rd-center)-1.;
    vec3 blue=vec3(.10,.53,1.42);
    if(b>0. && alt<0.){
      vec3 n=normalize(rd*(b-sqrt(max(0.,b*b-dot(center,center)+1.)))-center);
      vec2 st=vec2(.5+spin+atan(n.z,n.x)*.159155,.5+asin(clamp(n.y,-1.,1.))*.31831);
      vec3 terrain=texture2D(surface,st).rgb;
      float sun=smoothstep(-.15,.73,dot(n,normalize(vec3(.03,.84,-.5))));
      c=(terrain*vec3(.68,1.,1.45)+vec3(.008,.05,.16))*(.08+sun*1.3);
      c=mix(c,blue*1.35,pow(1.-max(0.,dot(-rd,n)),3.));
    }
    if(b>0.) c+=blue*(exp(-abs(alt)*72.)*1.7+.24*exp(-abs(alt)*11.));
    gl_FragColor=vec4(c,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export function createFracture(root, materials, low=false){
  const group=new THREE.Group();
  group.name='fracture';
  root.add(group);
  const owned=[];
  const own=o=>{ owned.push(o); return o; };
  const loader=typeof document==='undefined' ? null : new THREE.TextureLoader();
  function texture(path){
    const t=own(loader ? loader.load(path) : new THREE.Texture());
    t.colorSpace=THREE.SRGBColorSpace;
    t.wrapS=THREE.RepeatWrapping;
    return {value:t};
  }
  const spin={value:0};
  const sky=own(new THREE.ShaderMaterial({
    uniforms:{surface:texture(SPACE_ASSETS.day),cloud:texture(SPACE_ASSETS.sky[1]),spin},
    vertexShader:skyVertex,fragmentShader:skyFragment,clipping:true,depthWrite:false,side:THREE.BackSide,
  }));
  // Direction is normalized per fragment. A closed cube gives the same
  // sky rays as a tessellated sphere, including through the observatory.
  // Opaque geometry fills depth first, shading only visible sky pixels.
  const backdrop=new THREE.Mesh(own(new THREE.BoxGeometry(84,84,84)),sky);
  backdrop.renderOrder=5;
  group.add(backdrop);
  let seed=18209;
  const rnd=()=>((seed=seed*16807%2147483647)/2147483647);
  const hot=own(new THREE.MeshBasicMaterial({color:0xff6611,toneMapped:false}));
  const dark=materials.coated, steel=materials.machine, faces=materials.spalled??materials.wall;
  const batches=new Map();
  function put(mat,g){
    if(!batches.has(mat)) batches.set(mat,[]);
    batches.get(mat).push(g);
  }
  function slab(m,x,y,z,w,h,d,a=0){
    put(m,new THREE.BoxGeometry(w,h,d).rotateX(a).translate(x,y,z));
  }
  function cable(points,r){
    put(dark,new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p))),low?9:15,r,low?4:5,false));
  }
  for(const s of [-1,1]){
    const z=-1.5+s*7.5;
    for(let j=0;j<9;j++){
      slab(faces,-14.56,2.5+j,z,.74,1+.2*rnd(),.3+1.2*rnd(),rnd()*.68-.34);
      slab(steel,-15,2.5+j,z,.25,.08,.94+1.4*rnd(),rnd()*.9-.45);
    }
    const y=s>0?11:2;
    for(let j=0;j<15;j++){
      slab(faces,-14.64,y,-8.5+j,.84,.4+rnd()*1.6,1.1,rnd()*.67-.33);
      slab(dark,-15.33,y,-8.5+j,.3,.9+rnd()*1.5,.09,.25*rnd());
    }
    const tilt=s>0?.21:-.37;
    slab(steel,-15.58,y-s*.47,z-s*2.4,.55,.22,6.1,tilt);
    for(const side of [-1,1]) slab(dark,-15.58,y-s*.47+side*.24,z-s*2.4,.14,.32,6.1,tilt);
    for(let j=0;j<4;j++){
      const start=z-s*(1.2+j*.29);
      cable([[-14.8,11.6,start],[-15,9.3-j*.5,start],[-15.8,9.6-j*.53,start-s*2],[-16,11.6,start-s*4]],.026+.013*rnd());
    }
    // Antenna masts and diagonal bracing sit well behind the torn lip.
    const far=-1.5+s*10;
    for(let i=0;i<8;i++){
      slab(dark,-20,2*i,far,.21,.135,2.2);
      slab(dark,-20,2*i+1,far,.16,.11,2.83,i%2?.785:-.785);
      slab(hot,-19.84,2*i,far,.15,.06,.15);
    }
    for(const k of [-1,1]) slab(dark,-20,7,far+k,.25,18,.21);
  }
  const origins=[[-14.48,8.52,-6.3],[-14.63,9.38,3.08]];
  for(const [x,y,z] of origins){
    cable([[x,11.5,z-1],[x-.24,y+.5,z-.8],[x,y,z]],.075);
    slab(hot,x,y,z,.12,.08,.13);
  }
  // Broken laminates still held by the concrete lip. Use local coordinates
  // along each sill and into the hole, leaving the planet's silhouette clear.
  const glassPositions=[], tints=[];
  function facet(a,b,c,rgba){
    glassPositions.push(...a,...b,...c);
    tints.push(...rgba,...rgba,...rgba);
  }
  function glint(a,b,width,alpha){
    const d=b.clone().sub(a);
    const edge=new THREE.Vector3(0,-d.z,d.y).setLength(width);
    const left=a.clone().add(edge),right=b.clone().addScaledVector(edge,.45);
    const tint=[.54,.9,1,alpha];
    facet(a,b,left,tint);
    facet(left,b,right,tint);
  }
  for(const side of [-1,1]) for(const vertical of [true,false]){
    const length=vertical?9:15;
    const point=(along,inset,depth=0)=>new THREE.Vector3(-14.14-depth,
      vertical?2+along:6.5+side*(4.5-inset), vertical?-1.5+side*(7.5-inset):-9+along);
    // Severed tie rods with a bent end, ridged shank and fresh steel cut.
    for(let i=.35;i<length-.1;i+=.42+rnd()*.51){
      if(rnd()<.27)continue;
      const span=.95+rnd()*1.34, skew=(rnd()-.5)*1.52;
      const curve=new THREE.CatmullRomCurve3([point(i,-.35,.24),point(i,.53,.24),
        point(i+skew*.24,span*.8,.32),point(i+skew,span,.03+rnd()*.85)]);
      const r=.024+rnd()*.025;
      put(dark,new THREE.TubeGeometry(curve,low?6:9,r,low?4:5));
      const axis=new THREE.Vector3(0,1,0);
      for(let j=1;j<=(low?2:7);j++){
        const t=j/(low?2:7);
        // The shank fills the collars. Only the severed tip needs caps.
        const rib=new THREE.CylinderGeometry(r*1.19,r*1.19,.024,low?4:5,1,t<1);
        rib.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(axis,curve.getTangentAt(t)));
        put(steel,rib.translate(...curve.getPointAt(t)));
      }
    }
    for(let i=.12;i<length-.4;){
      const w=Math.min(length-i,.46+1.42*rnd());
      const h=.65+1.73*rnd()**2;
      const a=point(i,-.12), b=point(i+w,-.12);
      const tip=point(i+w*rnd(),h,.44*rnd());
      const knee=point(i+w,.28+h*rnd()*.51,.18*rnd());
      facet(a,b,tip,[.09,.37,.59,.12+rnd()*.27]);
      facet(b,knee,tip,[.2,.62,.87,.23+rnd()*.17]);
      glint(a,tip,.017,.55);
      glint(tip,knee,.029,.91);
      glint(knee,b,.013,.68);
      // A wandering crack crossing the facet with short splinter forks.
      const mix=(p,q,t)=>p.clone().lerp(q,t);
      let prev=mix(a,tip,.61);
      for(let k=1;k<=5;k++){
        const next=mix(prev,mix(b,tip,.3+.45*rnd()),1/(6-k));
        glint(prev,next,.009,.72);
        if(k%2===0)glint(next,mix(next,tip,.27+rnd()*.34),.006,.56);
        prev=next;
      }
      i+=w+.04+rnd()*.28;
    }
  }
  const shards=own(new THREE.BufferGeometry());
  shards.setAttribute('position',new THREE.Float32BufferAttribute(glassPositions,3));
  shards.setAttribute('color',new THREE.Float32BufferAttribute(tints,4));
  const pane=new THREE.Mesh(shards,own(new THREE.MeshBasicMaterial({
    transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
    vertexColors:true,toneMapped:false,
  })));
  pane.name='fracture.laminates';
  group.add(pane);
  for(const [mat,parts] of batches){
    const mesh=new THREE.Mesh(own(mergeGeometries(parts)),mat);
    parts.forEach(g=>g.dispose());
    group.add(mesh);
  }
  // Soft diagonal rays terminate above the floor. Their falloff is analytic,
  // with no post pass, shadows or extra lights.
  if(!low){
    const rays=[];
    for(let i=0;i<5;i++) rays.push(new THREE.PlaneGeometry(13,1.1+1.2*rnd()).rotateZ(-.52).rotateY(.31).translate(-10,6.2,-6.5+i*2.31));
    const shaft=own(new THREE.ShaderMaterial({
      depthWrite:false,transparent:true,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,forceSinglePass:true,clipping:true,
      vertexShader:`
        varying vec2 v;
        #include <clipping_planes_pars_vertex>
        void main(){
          vec4 mvPosition=modelViewMatrix*vec4(position,1.);
          v=uv;
          #include <clipping_planes_vertex>
          gl_Position=projectionMatrix*mvPosition;
        }`,
      fragmentShader:`
        varying vec2 v;
        #include <clipping_planes_pars_fragment>
        void main(){
          #include <clipping_planes_fragment>
          float a=sin(3.141593*v.y)*smoothstep(.0,.13,v.x)*(1.-smoothstep(.14,1.,v.x));
          gl_FragColor=vec4(.12,.48,1.,.125*a*a);
        }`
    }));
    group.add(new THREE.Mesh(own(mergeGeometries(rays)),shaft));
    rays.forEach(g=>g.dispose());
  }
  const sparks=createSparkPool(low?64:180);
  group.add(sparks.mesh);
  let t=0, carry=0;
  return {
    update(dt){
      t+=dt;
      spin.value=(t*.0009)%1;
      const phase=t%1.33;
      carry+=Math.min(.08,dt)*(low?90:290)*Math.exp(-phase*4.5);
      const [x,y,z]=origins[Math.floor(t/1.33)%2],p=sparks.p;
      while(carry>=1){
        carry--;
        p.x=x;p.y=y;p.z=z;p.vx=.32*rnd();p.vy=-1-4*rnd();p.vz=(rnd()-.5)*5;
        p.size=.065+rnd()*.05;p.gravity=1;p.stretch=.058;p.life=.67+rnd()*.56;
        p.r=2;p.g=.25+.55*rnd();p.b=.055;p.flicker=.36;
        sparks.emit();
      }
      sparks.update(t);
    },
    dispose(){group.removeFromParent();sparks.dispose();owned.forEach(o=>o.dispose());}
  };
}
