import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Overload's film layer: glass that reads as glass, sunlight through the
// breach, dust, drifting wreckage, and the core's death as a set piece: a
// shock front through the room, the dome shattering, slow beacons and an alarm.
// Everything is built at load (no lights are added) and costs about ten draws.

const NOISE=/* glsl */`
  float hash(vec2 p){vec3 b=fract(p.xyx*vec3(.1031,.103,.0973));b+=dot(b,b.yzx+33.33);return fract((b.x+b.y)*b.z);}
  float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}`;

const CLIP_V=/* glsl */`#include <clipping_planes_pars_vertex>`;
const CLIP_F=/* glsl */`#include <clipping_planes_pars_fragment>`;

// The dome caves in over the north-east (intact bays 2-6, in view from the stations): a sector of trusses, lamps and glass sags
// up to `depth` m mid-span with crumpled folds, pulled in toward the axis. Rim and oculus hold.
export const DENT = { angle: 58 * Math.PI / 180, width: 48 * Math.PI / 180, depth: 4.2, pull: 1.1 };
// How caved-in the dome is at an undeformed point (0..1), and that point displaced.
export function dentAt(x, y, z) {
  const t = (y - 11.2) / 9.8;
  if (!(t > 0 && t < 1)) return 0;
  let da = Math.atan2(x, -z) - DENT.angle;
  da = Math.atan2(Math.sin(da), Math.cos(da));
  const w = Math.max(0, 1 - Math.abs(da) / DENT.width);
  return w * w * (3 - 2 * w) * Math.pow(Math.sin(Math.PI * t), 1.2);
}
export function caveIn(v) {
  const k = dentAt(v.x, v.y, v.z);
  if (!k) return 0;
  const t = (v.y - 11.2) / 9.8, a = Math.atan2(v.x, -v.z);
  const fold = .3 * Math.sin(a * 31 + t * 7) * Math.sin(t * 19 + 1.7);
  const r = Math.hypot(v.x, v.z), pull = 1 - k * DENT.pull / Math.max(r, 1);
  v.x *= pull; v.z *= pull;
  v.y -= k * (DENT.depth + fold);
  return k;
}
function cave(mesh) {
  const g = mesh?.geometry, p = g?.attributes.position;
  if (!p) return;
  const rest = p.clone(), dent = new Float32Array(p.count), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    dent[i] = caveIn(v.fromBufferAttribute(p, i));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.setAttribute('rest', rest);
  g.setAttribute('dent', new THREE.BufferAttribute(dent, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
}

// Glass, not plastic: almost nothing face-on, a Schlick fresnel at grazing angles, and the
// arena's own lamp races ray-traced into the reflection so they slide as you move. Thin
// dark pane edges (the glass's thickness), light grime, a tight sun glint. Pane coordinates
// come from the undeformed position (`rest`), so the caved-in sector keeps its panes; there
// a share of panes are gone and the rest are cracked.
// `shatter` (0..1): after the core dies each pane webs with cracks, and most drop out.
export function domeGlassMaterial(sun){
  return new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,side:THREE.DoubleSide,clipping:true,toneMapped:false,
    blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,blendDst:THREE.OneMinusSrcAlphaFactor,
    uniforms:{sun:{value:sun.clone()},shatter:{value:0},time:{value:0}},
    vertexShader:/* glsl */`
      attribute vec3 rest; attribute float dent;
      varying vec3 vWorld,vRest,vNormal; varying float vDent;
      ${CLIP_V}
      void main(){
        vec4 w=modelMatrix*vec4(position,1.);
        vWorld=w.xyz;
        vRest=(modelMatrix*vec4(rest,1.)).xyz;
        vDent=dent;
        vNormal=normalize(mat3(modelMatrix)*normal);
        vec4 mvPosition=viewMatrix*w;
        #include <clipping_planes_vertex>
        gl_Position=projectionMatrix*mvPosition;
      }`,
    fragmentShader:/* glsl */`
      uniform vec3 sun; uniform float shatter,time;
      varying vec3 vWorld,vRest,vNormal; varying float vDent;
      ${CLIP_F}
      ${NOISE}
      // A lamp race (a horizontal ring of light) seen along ray o + s*r.
      float race(vec3 o,vec3 r,float y,float radius,float width){
        float s=(y-o.y)/r.y;
        if(s<0.) return 0.;
        float d=length(o.xz+r.xz*s)-radius;
        return exp(-d*d/(width*width));
      }
      void main(){
        #include <clipping_planes_fragment>
        // Pane coordinates from src/chamber/observatory.js: 24 bays, tiers at t = 0, .26, .59, 1
        // on the cone r = 13.65 - 10.55t, y = 11.2 + 9.8t.
        float b=atan(vRest.x,-vRest.z)/(6.2831853/24.);
        float bay=floor(b), u=fract(b);
        float t=(vRest.y-11.2)/9.8;
        float lo=t<.26?0.:t<.59?.26:.59, hi=t<.26?.26:t<.59?.59:1.;
        float v=(t-lo)/(hi-lo);
        float wide=6.2831853*(13.65-10.55*t)/24., tall=14.4*(hi-lo);
        vec2 local=vec2((u-.5)*wide,(v-.5)*tall);
        float id=hash(vec2(bay,lo*10.+3.));
        if(hash(vec2(id,7.))<vDent*.3) discard;
        // Two in three panes break, in a random order across the shatter.
        float breakAt=id<.66?.08+id*1.2:2.;
        if(shatter>breakAt) discard;
        float crack=0.;
        // A few panes were already cracked, and every pane in the cave-in; the rest web over just before they go.
        float old=max(step(.66,id)*step(id,.76)*.55,smoothstep(.15,.45,vDent)*.9);
        float grow=shatter>0.?max(old,breakAt<2.?clamp((shatter-breakAt+.3)/.3,0.,1.):clamp(shatter*1.4-.4,0.,1.)):old;
        if(grow>0.){
          vec2 c=local-(vec2(hash(vec2(id,1.)),hash(vec2(id,2.)))-.5)*vec2(wide,tall)*.5;
          float ang=atan(c.y,c.x)/6.2831853, rad=length(c);
          float spoke=abs(fract(ang*11.+noise(vec2(rad*1.3,id*9.))*.35)-.5)*rad*.57;
          float ring=abs(fract(rad*1.1+noise(vec2(ang*30.,id))*.5)-.5)/1.1;
          float lines=max(1.-smoothstep(.003,.014,spoke),(1.-smoothstep(.002,.01,ring))*step(.45,noise(vec2(ang*40.,rad*2.))));
          crack=lines*(1.-smoothstep(grow*3.2-.3,grow*3.2,rad));
        }
        float edge=min(min(u,1.-u)*wide,min(v,1.-v)*tall);
        float frame=1.-smoothstep(.0,.035,edge);
        vec3 view=normalize(cameraPosition-vWorld), n=normalize(vNormal);
        if(dot(n,view)<0.) n=-n;
        float fres=.04+.96*pow(1.-clamp(dot(n,view),0.,1.),5.);
        vec3 r=reflect(-view,n);
        // What the glass reflects: the dark arena with its lamp races, or space.
        vec3 env=vec3(.02,.024,.03);
        if(r.y<-.02){
          env+=vec3(.55,.95,1.)*race(vWorld,r,9.64,13.12,.07)*1.6;   // gallery lamp race
          env+=vec3(1.,.5,.18)*race(vWorld,r,9.95,12.94,.05)*1.1;     // amber pilot lamps
          env+=vec3(.75,.9,1.)*race(vWorld,r,10.88,13.11,.12)*.6;    // ceramic band
          env+=vec3(.15,.75,.85)*(race(vWorld,r,0.,6.5,.07)+race(vWorld,r,0.,10.75,.07))*.6; // deck seams
          env+=vec3(.05,.052,.058)*race(vWorld,r,0.,0.,9.);           // the lit deck
        }else env+=vec3(.01,.015,.03)*r.y;
        float glint=pow(max(dot(r,sun),0.),900.)*14.;
        float grime=smoothstep(.55,.95,noise(vec2(b*9.,t*2.5)))*(.3+.7*smoothstep(.5,0.,v))+.25*noise(vec2(b*3.,t*14.));
        // Premultiplied: a faint grey-green body, then reflection and glints added on top.
        // Dust on the glass catches the arena's light; it is what shows the surface face-on.
        float dust=.35*noise(vWorld.xz*1.7+vWorld.y)+.65*grime;
        float body=.03+.1*dust+.55*frame+.5*crack;
        vec3 rgb=vec3(.035,.05,.05)*body+vec3(.1,.12,.14)*dust*.55+env*fres*2.2+vec3(1.,.95,.85)*glint
                +vec3(.75,.9,.95)*crack*.6+vec3(.4,.6,.6)*frame*fres;
        gl_FragColor=vec4(rgb,clamp(body+fres*.35,0.,.92));
        #include <colorspace_fragment>
      }`,
  });
}

// Shafts of planet light through the west breach. Soft sides from the view angle,
// slow streaks along the beam; additive, no depth write.
function shafts(sunDir,low){
  const parts=[];
  const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,-1,0),sunDir);
  const sources=[[-14.2,9.6,-6.5,1.5],[-14.2,8.2,-1.5,2.1],[-14.2,10.2,2.8,1.3],[-14.2,6.6,4.6,1.1],[-14.2,7.4,-4,1]];
  for(const [x,y,z,w] of low?sources.slice(0,3):sources){
    const length=(y-.05)/-sunDir.y;
    // The top (uv.y 1) sits at the opening, the shaft runs along the light and widens a little.
    const g=new THREE.CylinderGeometry(w*.55,w*.8,length,14,1,true).translate(0,-length/2,0).applyQuaternion(q);
    g.translate(x,y,z);
    parts.push(g);
  }
  const geometry=mergeGeometries(parts);
  for(const g of parts)g.dispose();
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,clipping:true,toneMapped:false,
    uniforms:{time:{value:0},power:{value:1},tint:{value:new THREE.Color(0xc9d9ff)},axis:{value:sunDir.clone()}},
    vertexShader:/* glsl */`
      uniform vec3 axis;
      varying vec2 vUv; varying float facing; varying vec3 vWorld;
      ${CLIP_V}
      void main(){
        vUv=uv;
        vec4 w=modelMatrix*vec4(position,1.); vWorld=w.xyz;
        vec3 n=normalize(mat3(modelMatrix)*normal);
        // Soft sides measured across the beam, so a shaft seen end-on (looking toward the sun)
        // stays lit, brighter for the longer path through it.
        vec3 view=normalize(cameraPosition-w.xyz);
        vec3 across=view-axis*dot(view,axis);
        float k=length(across);
        facing=mix(1.,abs(dot(n,across/max(k,1e-4))),smoothstep(.15,.6,k))*(1.+.7*(1.-k));
        vec4 mvPosition=viewMatrix*w;
        #include <clipping_planes_vertex>
        gl_Position=projectionMatrix*mvPosition;
      }`,
    fragmentShader:/* glsl */`
      uniform float time,power; uniform vec3 tint;
      varying vec2 vUv; varying float facing; varying vec3 vWorld;
      ${CLIP_F}
      ${NOISE}
      void main(){
        #include <clipping_planes_fragment>
        float along=smoothstep(0.,.25,vUv.y)*smoothstep(1.,.8,vUv.y)*mix(.3,1.,vUv.y);
        float streak=.55+.45*noise(vec2(vUv.x*26.,vUv.y*2.-time*.05));
        float a=pow(facing,1.5)*along*streak*.22*power;
        gl_FragColor=vec4(tint*a,1.);
      }`,
  });
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name='overload.cine.shafts';
  mesh.renderOrder=3;
  return mesh;
}

// Dust motes drift in the arena air. After the core dies a third of them turn
// to embers and rise. All motion is in the vertex shader.
function dust(count){
  const p=new Float32Array(count*3), s=new Float32Array(count*4);
  let state=91;
  const rnd=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  for(let i=0;i<count;i++){
    const a=rnd()*Math.PI*2, r=Math.sqrt(rnd())*13;
    p.set([Math.sin(a)*r,.3+rnd()*11,Math.cos(a)*r],i*3);
    s.set([rnd(),rnd(),rnd(),rnd()],i*4);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(p,3));
  g.setAttribute('seed',new THREE.BufferAttribute(s,4));
  g.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,6,0),20);
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,clipping:true,toneMapped:false,
    uniforms:{time:{value:0},ember:{value:0},scale:{value:300}},
    vertexShader:/* glsl */`
      uniform float time,ember,scale; attribute vec4 seed; varying vec3 tone; varying float glow;
      ${CLIP_V}
      void main(){
        vec3 q=position;
        bool hot=seed.w<.33;
        float lift=hot?ember*(.6+seed.z*1.4):.05;
        q.y=mod(q.y+time*lift+seed.x*3.,11.5)+.2;
        q.x+=sin(time*(.11+seed.y*.1)+seed.z*6.28)*.7;
        q.z+=cos(time*(.09+seed.x*.1)+seed.y*6.28)*.7;
        vec4 mvPosition=modelViewMatrix*vec4(q,1.);
        float twinkle=.55+.45*sin(time*(1.+seed.z*2.)+seed.x*30.);
        // Brighter on the sunlit west side.
        glow=twinkle*(.25+.75*smoothstep(4.,-10.,q.x));
        tone=mix(vec3(.75,.85,1.),vec3(1.,.42,.1),hot?ember:0.);
        if(hot) glow=mix(glow,1.2*twinkle,ember);
        gl_PointSize=clamp((1.6+seed.y*2.)*(hot?1.+ember*.8:1.)*scale/-mvPosition.z,1.5,10.);
        #include <clipping_planes_vertex>
        gl_Position=projectionMatrix*mvPosition;
      }`,
    fragmentShader:/* glsl */`
      varying vec3 tone; varying float glow;
      ${CLIP_F}
      void main(){
        #include <clipping_planes_fragment>
        float d=length(gl_PointCoord-.5)*2.;
        float a=(1.-smoothstep(.2,1.,d))*glow;
        gl_FragColor=vec4(tone*a,1.);
      }`,
  });
  const points=new THREE.Points(g,material);
  points.name='overload.cine.dust';
  return points;
}

// Hull plates tumbling slowly past the breach and over the dome.
function wreckage(material,count){
  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1,.09,.72),material,count);
  mesh.name='overload.cine.wreckage';
  let state=7;
  const rnd=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  const items=[];
  for(let i=0;i<count;i++){
    // West of the breach (planet side) and high over the dome.
    const west=i%3!==0;
    const a=west?Math.PI*(1.25+rnd()*.5):rnd()*Math.PI*2, r=west?19+rnd()*26:6+rnd()*22;
    items.push({x:Math.sin(a)*r,y:west?-4+rnd()*24:24+rnd()*16,z:Math.cos(a)*r*.9,
      scale:new THREE.Vector3(.5+rnd()*2.6,1+rnd()*1.5,.5+rnd()*1.8),
      spin:new THREE.Vector3(rnd()-.5,rnd()-.5,rnd()-.5).normalize(),rate:.05+rnd()*.18,drift:(rnd()-.5)*.12,phase:rnd()*6});
  }
  const m=new THREE.Matrix4(), q=new THREE.Quaternion(), p=new THREE.Vector3();
  return {mesh,update(t){
    items.forEach((it,i)=>{
      q.setFromAxisAngle(it.spin,it.phase+t*it.rate);
      p.set(it.x+Math.sin(t*.02+it.phase)*1.5,it.y+t*it.drift%4,it.z);
      mesh.setMatrixAt(i,m.compose(p,q,it.scale));
    });
    mesh.instanceMatrix.needsUpdate=true;
  }};
}

// Glass shards rain from the dome once the shock front reaches it and lie on the deck.
function shards(count){
  const tri=new THREE.BufferGeometry();
  tri.setAttribute('position',new THREE.Float32BufferAttribute([-.5,0,-.3, .5,0,-.2, .05,0,.6],3));
  tri.computeVertexNormals();
  const material=new THREE.MeshStandardMaterial({color:0x5d7d8c,metalness:.6,roughness:.05,transparent:true,opacity:.5,
    side:THREE.DoubleSide,emissive:0x040c12,envMapIntensity:4});
  const mesh=new THREE.InstancedMesh(tri,material,count);
  mesh.name='overload.cine.shards';
  mesh.frustumCulled=false;
  let state=303;
  const rnd=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  const items=Array.from({length:count},()=>{
    const bay=rnd()*Math.PI*2, t=.05+rnd()*.9, r=13.65-10.55*t;
    const home=new THREE.Vector3(Math.sin(bay)*r,11.2+9.8*t,-Math.cos(bay)*r);
    caveIn(home);
    return {home,delay:.25+home.distanceTo(new THREE.Vector3(0,4,0))/26+rnd()*.7,size:.07+rnd()*rnd()*.42,
      axis:new THREE.Vector3(rnd()-.5,rnd()-.5,rnd()-.5).normalize(),spin:4+rnd()*10,yaw:rnd()*6.3,
      p:new THREE.Vector3(),v:new THREE.Vector3(),angle:0,landed:false};
  });
  const m=new THREE.Matrix4(), q=new THREE.Quaternion(), s=new THREE.Vector3(), flat=new THREE.Quaternion();
  const hidden=new THREE.Matrix4().makeScale(0,0,0);
  function reset(){
    for(let i=0;i<count;i++)mesh.setMatrixAt(i,hidden);
    mesh.instanceMatrix.needsUpdate=true;
    mesh.visible=false;
  }
  reset();
  return {mesh,reset,update(age,dt){
    mesh.visible=true;
    let moving=false;
    items.forEach((it,i)=>{
      if(age<it.delay){mesh.setMatrixAt(i,hidden);moving=true;return;}
      if(!it.started){it.started=true;it.landed=false;it.p.copy(it.home);
        it.v.set(it.home.x*-.08,-1.5-Math.random()*2,it.home.z*-.08);it.angle=0;}
      if(!it.landed){
        moving=true;
        it.v.y-=9.8*dt;
        it.p.addScaledVector(it.v,dt);
        it.angle+=it.spin*dt;
        q.setFromAxisAngle(it.axis,it.angle);
        if(it.p.y<=.012 || (Math.abs(it.p.x)>13.8||Math.abs(it.p.z)>13.8)&&it.p.y<1){
          it.p.y=.012;it.landed=true;
          q.copy(flat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP,it.yaw));
        }
        mesh.setMatrixAt(i,m.compose(it.p,q,s.setScalar(it.size)));
      }
    });
    mesh.instanceMatrix.needsUpdate=true;
    return moving;
  },clear(){for(const it of items)it.started=false;reset();}};
}

// The shock front: a shell whose limb sweeps outward past the player once.
function shockShell(){
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,toneMapped:false,clipping:true,
    uniforms:{fade:{value:0}},
    vertexShader:/* glsl */`
      varying float limb;
      ${CLIP_V}
      void main(){
        vec4 mvPosition=modelViewMatrix*vec4(position,1.);
        vec3 n=normalize(normalMatrix*normal);
        limb=1.-abs(dot(n,normalize(-mvPosition.xyz)));
        #include <clipping_planes_vertex>
        gl_Position=projectionMatrix*mvPosition;
      }`,
    fragmentShader:/* glsl */`
      uniform float fade; varying float limb;
      ${CLIP_F}
      void main(){
        #include <clipping_planes_fragment>
        float a=pow(limb,3.)*fade;
        gl_FragColor=vec4(vec3(1.,.62,.3)*a*.9+vec3(.5,.8,1.)*pow(limb,12.)*fade*.6,1.);
      }`,
  });
  const mesh=new THREE.Mesh(new THREE.SphereGeometry(1,40,20),material);
  mesh.name='overload.cine.shock';
  mesh.visible=false;
  mesh.renderOrder=4;
  mesh.frustumCulled=false;
  return mesh;
}

// Emergency beacons on the gallery rail: a red lens and a slow sweeping beam.
function beacons(m){
  const group=new THREE.Group();
  group.name='overload.cine.beacons';
  const lens=new THREE.MeshBasicMaterial({color:0x3a0805,toneMapped:false});
  const beamMat=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,toneMapped:false,clipping:true,
    uniforms:{power:{value:0}},
    vertexShader:/* glsl */`
      varying float along,facing;
      ${CLIP_V}
      void main(){
        along=uv.y;
        vec4 mvPosition=modelViewMatrix*vec4(position,1.);
        facing=abs(dot(normalize(normalMatrix*normal),normalize(-mvPosition.xyz)));
        #include <clipping_planes_vertex>
        gl_Position=projectionMatrix*mvPosition;
      }`,
    fragmentShader:/* glsl */`
      uniform float power; varying float along,facing;
      ${CLIP_F}
      void main(){
        #include <clipping_planes_fragment>
        float a=pow(along,1.6)*pow(facing,1.2)*.6*power;
        gl_FragColor=vec4(vec3(1.,.09,.03)*a,1.);
      }`,
  });
  const housing=new THREE.CylinderGeometry(.22,.27,.3,14);
  const dome=new THREE.SphereGeometry(.21,14,8,0,Math.PI*2,0,Math.PI/2);
  // A cone 7 m long, apex at the lamp, opening along +X.
  const cone=new THREE.ConeGeometry(1.5,7,20,1,true).translate(0,-3.5,0).rotateZ(Math.PI/2);
  const spinners=[];
  // Bays that still have deck and rail (src/chamber/curvedArena.js); the east run is raised.
  for(const deg of [100,170,215,345]){
    const a=deg*Math.PI/180, r=12.9, y=deg>=45&&deg<135?8.38:6.93;
    const base=new THREE.Group();
    base.position.set(Math.sin(a)*r,y,-Math.cos(a)*r);
    base.add(new THREE.Mesh(housing,m.coated));
    const cap=new THREE.Mesh(dome,lens);cap.position.y=.15;base.add(cap);
    const spinner=new THREE.Group();spinner.position.y=.24;
    const beam=new THREE.Mesh(cone,beamMat);beam.rotation.z=-.25;beam.frustumCulled=false;
    spinner.add(beam);spinner.rotation.y=deg;base.add(spinner);
    spinners.push(spinner);
    group.add(base);
  }
  return {group,update(t,on,calm,dt){
    lens.color.setRGB(.23+.77*on*(calm?1:.7+.3*Math.sin(t*3)),.03+.05*on,.02);
    beamMat.uniforms.power.value=calm?0:on;
    for(const s of spinners)s.rotation.y+=dt*1.35;
  },dispose(){housing.dispose();dome.dispose();cone.dispose();lens.dispose();beamMat.dispose();}};
}

// Heat haze for the beam's touch: orange edges that follow the scorch.
function heat(){
  if(typeof document==='undefined')return {set(){},dispose(){}};
  const el=document.createElement('div');
  el.setAttribute('aria-hidden','true');
  el.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:3;opacity:0;'+
    'background:radial-gradient(ellipse at 50% 50%,rgba(255,130,40,0) 30%,rgba(255,90,20,.32) 58%,rgba(230,45,5,.72) 82%,rgba(120,10,0,.92) 100%)';
  document.body.append(el);
  let last=-1;
  return {set(v){const k=Math.round(v*100)/100;if(k!==last){last=k;el.style.opacity=String(k);}},dispose(){el.remove();}};
}

// Black bars slide in for the core's death and out again.
function letterbox(){
  if(typeof document==='undefined')return {set(){},dispose(){}};
  const el=document.createElement('div');
  el.setAttribute('aria-hidden','true');
  el.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:4';
  const bars=['top','bottom'].map(side=>{
    const bar=document.createElement('div');
    bar.style.cssText=`position:absolute;left:0;right:0;${side}:0;height:11vh;background:#000;transform:scaleY(0);transform-origin:${side}`;
    el.append(bar);
    return bar;
  });
  document.body.append(el);
  let last=-1;
  return {set(v){
    const k=Math.round(v*200)/200;
    if(k===last)return;
    last=k;
    for(const bar of bars)bar.style.transform=`scaleY(${k})`;
  },dispose(){el.remove();}};
}

// The room comes down once the core dies (state.boss.escape counts the seconds left). Stone, slabs,
// girders and glass plates fall from the dome: four instanced draws, plus one Points draw for the
// dust that bursts where each lands and the glints of every plate that shatters. Each landing
// shakes the view by its weight and distance. Nothing lands on the player or on the straight run
// to the exit lift, which a steady green glow marks in the red room.
const EXIT=new THREE.Vector3(0,0,-14.4);
// The dome's underside over (x, z), dent included (cone r=13.65-10.55t, y=11.2+9.8t).
function domeAt(x,z){
  const t=THREE.MathUtils.clamp((13.65-Math.hypot(x,z))/10.55,0,1);
  const v=new THREE.Vector3(x,11.2+9.8*t,z);
  caveIn(v);
  v.y=Math.min(v.y,16.5)-.5;
  return v;
}
// Distance in plan from (x, z) to the segment a→b.
function toSegment(x,z,a,b){
  const dx=b.x-a.x, dz=b.z-a.z, l=dx*dx+dz*dz||1;
  const k=THREE.MathUtils.clamp(((x-a.x)*dx+(z-a.z)*dz)/l,0,1);
  return Math.hypot(x-a.x-k*dx,z-a.z-k*dz);
}
// Moves each corner of a geometry by a hash of where it is, so shared corners stay joined.
function rough(g,amount,seed){
  const p=g.attributes.position, v=new THREE.Vector3();
  for(let i=0;i<p.count;i++){
    v.fromBufferAttribute(p,i);
    const h=Math.abs(Math.sin(Math.round(v.x*97)*12.9898+Math.round(v.y*97)*78.233+Math.round(v.z*97)*37.719+seed)*43758.5453)%1;
    p.setXYZ(i,v.x*(1+amount*(h-.5)),v.y*(1+amount*(Math.abs(h*7.3%1)-.5)),v.z*(1+amount*(Math.abs(h*3.1%1)-.5)));
  }
  g.computeVertexNormals();
  return g;
}
function collapse(low,calm){
  let seed=4041;
  const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const group=new THREE.Group();
  group.name='overload.cine.collapse';
  const concrete=new THREE.MeshStandardMaterial({color:0x9a948c,roughness:.95,flatShading:true});
  const steel=new THREE.MeshStandardMaterial({color:0x403c38,roughness:.4,metalness:.85,envMapIntensity:1.6});
  const pane=new THREE.MeshStandardMaterial({color:0x6d8c99,metalness:.6,roughness:.05,transparent:true,opacity:.42,
    side:THREE.DoubleSide,depthWrite:false,envMapIntensity:4});
  const girder=mergeGeometries([new THREE.BoxGeometry(.24,.035,2.6).translate(0,.1,0),new THREE.BoxGeometry(.24,.035,2.6).translate(0,-.1,0),
    new THREE.BoxGeometry(.035,.2,2.6)]);
  // size: [min, max] scale; half: resting half height per unit scale; mass: shake and dust per unit scale
  const kinds=[
    {geo:rough(new THREE.IcosahedronGeometry(.5,0),.55,1),mat:concrete,count:low?16:34,odds:.42,size:[.4,1.15],half:.36,mass:1,tumble:true},
    {geo:rough(new THREE.BoxGeometry(1,.3,.75,2,1,2),.35,2),mat:concrete,count:low?6:12,odds:.22,size:[1,2.2],half:.15,mass:2.4},
    {geo:girder,mat:steel,count:low?6:12,odds:.2,size:[.8,1.5],half:.12,mass:1.6},
    {geo:new THREE.BoxGeometry(1.2,.025,.9),mat:pane,count:low?6:12,odds:.16,size:[.8,1.4],half:.013,mass:.45,glass:true},
  ];
  const hidden=new THREE.Matrix4().makeScale(0,0,0), mat4=new THREE.Matrix4(), q=new THREE.Quaternion(), sc=new THREE.Vector3();
  const tint=new THREE.Color();
  for(const k of kinds){
    k.mesh=new THREE.InstancedMesh(k.geo,k.mat,k.count);
    k.mesh.frustumCulled=false;
    k.mesh.castShadow=false;
    if(k.mat===concrete)for(let i=0;i<k.count;i++)k.mesh.setColorAt(i,tint.setScalar(.55+.45*rnd()).multiply(new THREE.Color(1,.97,.92)));
    k.items=Array.from({length:k.count},()=>({alive:false,p:new THREE.Vector3(),v:new THREE.Vector3(),q:new THREE.Quaternion(),
      rest:new THREE.Quaternion(),axis:new THREE.Vector3(),spin:0,s:1,hits:0}));
    k.next=0;
    group.add(k.mesh);
  }
  // Dust and glints: a ring of particles, each burst claims the next few.
  const N=low?160:320;
  const origin=new Float32Array(N*3), dir=new Float32Array(N*3), birth=new Float32Array(N).fill(-99), kind=new Float32Array(N), size=new Float32Array(N);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(origin,3));
  g.setAttribute('dir',new THREE.BufferAttribute(dir,3));
  g.setAttribute('birth',new THREE.BufferAttribute(birth,1));
  g.setAttribute('kind',new THREE.BufferAttribute(kind,1));
  g.setAttribute('size',new THREE.BufferAttribute(size,1));
  g.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,2,0),24);
  const puffMat=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,clipping:true,
    uniforms:{time:{value:0},tint:{value:new THREE.Color()},scale:{value:700}},
    vertexShader:/* glsl */`
      uniform float time,scale; attribute vec3 dir; attribute float birth,kind,size; varying float alpha,glint;
      ${CLIP_V}
      void main(){
        float age=time-birth, life=kind>.5?1.1:2.4;
        vec3 q=position; alpha=0.; glint=kind;
        if(age>=0.&&age<life){
          float k=age/life;
          if(kind<.5){q+=dir*(1.-exp(-age*3.))*1.7;q.y+=age*.4;alpha=(1.-k)*(1.-k)*smoothstep(0.,.05,age);}
          else{q+=dir*age;q.y=max(.02,q.y-8.*age*age);alpha=1.-k;}
        }
        vec4 mvPosition=modelViewMatrix*vec4(q,1.);
        gl_PointSize=alpha>0.?clamp(size*(kind>.5?1.:1.+age*1.6)*scale/-mvPosition.z,1.,320.):0.;
        #include <clipping_planes_vertex>
        gl_Position=projectionMatrix*mvPosition;
      }`,
    fragmentShader:/* glsl */`
      uniform vec3 tint; varying float alpha,glint;
      ${CLIP_F}
      void main(){
        #include <clipping_planes_fragment>
        vec2 d=gl_PointCoord-.5; float r=dot(d,d)*4.;
        if(r>1.)discard;
        if(glint>.5){gl_FragColor=vec4(vec3(1.,.8,.75)*1.4,(1.-r)*alpha);return;}
        gl_FragColor=vec4(tint,(1.-r)*(1.-r)*alpha*.5);
      }`,
  });
  const puffs=new THREE.Points(g,puffMat);
  puffs.frustumCulled=false;
  group.add(puffs);
  let cursor=0, clock=0;
  function burst(p,mass,glass){
    const dusts=Math.round(THREE.MathUtils.clamp(3+mass*5,3,16)), glints=glass?(low?8:16):0;
    for(let n=0;n<dusts+glints;n++){
      const i=cursor++%N, a=rnd()*Math.PI*2, isGlint=n>=dusts;
      const out=isGlint?1.2+rnd()*2.4:(.35+rnd()*.65)*Math.sqrt(mass);
      origin.set([p.x+(rnd()-.5)*.5*Math.sqrt(mass),p.y+.08,p.z+(rnd()-.5)*.5*Math.sqrt(mass)],i*3);
      dir.set([Math.cos(a)*out,isGlint?1.5+rnd()*2.5:.12+rnd()*.3,Math.sin(a)*out],i*3);
      birth[i]=clock+rnd()*.05;kind[i]=isGlint?1:0;size[i]=isGlint?.05+rnd()*.04:(.5+rnd()*.7)*(.6+.35*mass);
    }
    for(const k of ['position','dir','birth','kind','size'])g.attributes[k].needsUpdate=true;
  }
  // A steady green exit glow over the lift door (no light: an emissive bar and an additive halo).
  const sign=new THREE.Group();
  sign.position.set(0,3.2,-13.96);
  const barMat=new THREE.MeshBasicMaterial({color:0x48ff86,toneMapped:false});
  const bar=new THREE.Mesh(new THREE.BoxGeometry(2.3,.1,.04),barMat);
  const haloMat=new THREE.ShaderMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,toneMapped:false,clipping:true,
    uniforms:{power:{value:0}},
    vertexShader:`varying vec2 vUv;
      ${CLIP_V}
      void main(){vUv=uv;vec4 mvPosition=modelViewMatrix*vec4(position,1.);
      #include <clipping_planes_vertex>
      gl_Position=projectionMatrix*mvPosition;}`,
    fragmentShader:`uniform float power; varying vec2 vUv;
      ${CLIP_F}
      void main(){
      #include <clipping_planes_fragment>
      vec2 d=(vUv-.5)*vec2(1.,2.6); float a=exp(-dot(d,d)*9.)*power;
      gl_FragColor=vec4(vec3(.15,1.,.4)*a*.55,1.);}`});
  const halo=new THREE.Mesh(new THREE.PlaneGeometry(5,2.2),haloMat);
  halo.position.set(0,-.4,.06);
  sign.add(bar,halo);
  sign.visible=false;
  group.add(sign);
  let spawnIn=0, quake=0, rumble=0, firstHero=true;
  const lastPlayer=new THREE.Vector3(), vel=new THREE.Vector3(), look=new THREE.Vector3();
  function spawn(player,forward,hero){
    let r=rnd(), kd=kinds[0];
    for(const k of kinds){if(r<k.odds){kd=k;break;}r-=k.odds;}
    if(hero)kd=kinds[1];
    const s=hero?2.6:kd.size[0]+(kd.size[1]-kd.size[0])*rnd()*rnd();
    const fall=1.1, ahead=player.clone().addScaledVector(vel,fall);
    for(let tries=0;tries<8;tries++){
      let x,z;
      if(hero||rnd()<.55){
        // close enough to see: around where the player will be, biased ahead of the view
        const a=Math.atan2(forward.z,forward.x)+(rnd()-.5)*(hero?.7:2.6), d=hero?5.5:2.8+rnd()*5;
        x=ahead.x+Math.cos(a)*d;z=ahead.z+Math.sin(a)*d;
      }else{const a=rnd()*Math.PI*2, d=Math.sqrt(rnd())*12.6;x=Math.sin(a)*d;z=-Math.cos(a)*d;}
      if(Math.hypot(x,z)>12.8||Math.abs(x)<2.7&&Math.abs(z)<2.7)continue;
      if(toSegment(x,z,ahead,EXIT)<1.7+.4*s||toSegment(x,z,player,EXIT)<1.7+.4*s)continue;
      if(Math.hypot(x-ahead.x,z-ahead.z)<2.4+.4*s||Math.hypot(x-player.x,z-player.z)<2.4+.4*s)continue;
      const it=kd.items[kd.next];kd.next=(kd.next+1)%kd.count;
      it.alive=true;it.hits=0;it.s=s;
      it.p.copy(domeAt(x,z));
      it.v.set((rnd()-.5)*.8,-1-rnd()*2,(rnd()-.5)*.8);
      it.axis.set(rnd()-.5,rnd()-.5,rnd()-.5).normalize();
      it.spin=(kd.tumble?3:1.2)+rnd()*3;
      it.q.setFromAxisAngle(it.axis,rnd()*6.3);
      it.rest.setFromAxisAngle(THREE.Object3D.DEFAULT_UP,rnd()*6.3);
      return;
    }
  }
  // Out of time: the last of the ceiling lands on the player, one piece right in front of the view.
  function bury(player,forward){
    for(const [kd,side,ahead,s,h] of [[kinds[1],0,1.3,2.4,3.2],[kinds[0],-1.1,.5,1.2,2.6],[kinds[2],.9,.2,1.4,3.6]]){
      const it=kd.items[kd.next];kd.next=(kd.next+1)%kd.count;
      it.alive=true;it.hits=0;it.s=s;
      it.p.set(player.x+forward.x*ahead-forward.z*side,h,player.z+forward.z*ahead+forward.x*side);
      it.v.set(0,-9,0);
      it.axis.set(rnd()-.5,rnd()-.5,rnd()-.5).normalize();it.spin=2;
      it.q.setFromAxisAngle(it.axis,rnd()*6.3);
      it.rest.setFromAxisAngle(THREE.Object3D.DEFAULT_UP,rnd()*6.3);
    }
    quake=1.4;
  }
  function reset(){
    for(const k of kinds){for(const it of k.items)it.alive=false;for(let i=0;i<k.count;i++)k.mesh.setMatrixAt(i,hidden);k.mesh.instanceMatrix.needsUpdate=true;}
    birth.fill(-99);g.attributes.birth.needsUpdate=true;
    sign.visible=false;haloMat.uniforms.power.value=0;
    spawnIn=quake=rumble=0;firstHero=true;
  }
  reset();
  return {group,reset,
    bury(player,camera){camera?.getWorldDirection(look);look.y=0;if(look.lengthSq()<1e-6)look.set(0,0,-1);bury(player,look.normalize());},
    get shake(){return calm?0:Math.min(1.4,quake+rumble);},
    jolt(v){quake=Math.min(1.4,quake+v);},
    // escape: seconds left (null until the escape starts); age: seconds since it started; player: Vector3
    update(escape,age,player,camera,won,dt,realDt,pulse){
      clock+=dt;
      puffMat.uniforms.time.value=clock;
      puffMat.uniforms.tint.value.setRGB(.42+.3*pulse,.3+.06*pulse,.27+.04*pulse);
      if(realDt>0&&player){vel.subVectors(player,lastPlayer).divideScalar(Math.max(dt,1e-4));if(vel.lengthSq()>100)vel.set(0,0,0);}
      if(player)lastPlayer.copy(player);
      quake*=Math.exp(-realDt*7);
      const live=escape!=null&&escape>0&&!won;
      rumble=live?.18+.22*THREE.MathUtils.clamp(1-escape/10,0,1):Math.max(0,rumble-realDt*.4);
      sign.visible=escape!=null&&age>.2;
      haloMat.uniforms.power.value=sign.visible?Math.min(1,(age-.2)*2):0;
      if(live&&player&&age>.3&&(spawnIn-=dt)<=0){
        camera?.getWorldDirection(look);
        look.y=0;if(look.lengthSq()<1e-6)look.set(0,0,-1);look.normalize();
        spawn(player,look,firstHero&&age>.5);
        if(age>.5)firstHero=false;
        const k=THREE.MathUtils.clamp(1-escape/10,0,1);
        spawnIn=(low?1.6:1)*THREE.MathUtils.lerp(.2,.065,k)*(.6+.8*rnd());
      }
      for(const kd of kinds){
        let any=false;
        kd.items.forEach((it,i)=>{
          if(!it.alive){return;}
          any=true;
          const floor=kd.half*it.s;
          if(it.hits<2){
            it.v.y-=18*dt;
            it.p.addScaledVector(it.v,dt);
            q.setFromAxisAngle(it.axis,it.spin*dt);it.q.premultiply(q);
            if(it.p.y<=floor&&it.v.y<0){
              it.p.y=floor;it.hits++;
              if(it.hits===1){
                const mass=kd.mass*it.s, d=player?Math.hypot(it.p.x-player.x,it.p.z-player.z):20;
                quake=Math.min(1.4,quake+.9*mass/(1+(d/5)**2));
                burst(it.p,mass,kd.glass);
                if(kd.glass){it.alive=false;kd.mesh.setMatrixAt(i,hidden);return;}
              }
              it.v.set(it.v.x*.35,kd.tumble&&it.hits===1?-it.v.y*.25:0,it.v.z*.35);
              it.spin*=.4;
              if(!kd.tumble||Math.abs(it.v.y)<1)it.hits=2;
            }
          }else{
            it.v.multiplyScalar(Math.exp(-dt*6));
            it.p.addScaledVector(it.v,dt);
            if(!kd.tumble)it.q.slerp(it.rest,1-Math.exp(-dt*18));
          }
          kd.mesh.setMatrixAt(i,mat4.compose(it.p,it.q,sc.setScalar(it.s)));
        });
        if(any)kd.mesh.instanceMatrix.needsUpdate=true;
      }
    },
    dispose(){
      for(const k of kinds)k.geo.dispose();
      for(const x of [concrete,steel,pane,puffMat,barMat,haloMat,g,bar.geometry,halo.geometry])x.dispose();
    }};
}

// A soft bloom under the reactor's floor rings, dial and chevrons (src/chamber/containment.js):
// the meshes' own triangles drawn top-down on a canvas through a wide blur, laid on the deck as one
// additive plane each. The dial's plane rides the dial and takes its colour as it changes. No post
// pass: two draws and two small textures.
function glowFrom(mesh,radius,size=512){
  if(!mesh||typeof document==='undefined')return null;
  const canvas=document.createElement('canvas');canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d'), px=size/(2*radius), W=size*2;
  const pos=mesh.geometry.attributes.position, idx=mesh.geometry.index;
  ctx.beginPath();
  const n=idx?idx.count:pos.count;
  for(let i=0;i<n;i+=3){
    for(let k=0;k<3;k++){
      const v=idx?idx.getX(i+k):i+k, x=(pos.getX(v)+radius)*px-W, y=(pos.getZ(v)+radius)*px;
      k?ctx.lineTo(x,y):ctx.moveTo(x,y);
    }
    ctx.closePath();
  }
  // Drawn off the canvas: only the shadow lands, so the glow is pure blur. A tight pass and a wide one.
  ctx.fillStyle='#fff';ctx.shadowColor='#fff';ctx.shadowOffsetX=W;
  for(const [blur,alpha] of [[size/60,.9],[size/20,.75],[size/9,.5]]){ctx.globalAlpha=alpha;ctx.shadowBlur=blur;ctx.fill();}
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.NoColorSpace;
  const material=new THREE.ShaderMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,toneMapped:false,clipping:true,
    uniforms:{map:{value:map},color:{value:mesh.material.color},power:{value:1}},
    vertexShader:`varying vec2 vUv;
      ${CLIP_V}
      void main(){vUv=uv;vec4 mvPosition=modelViewMatrix*vec4(position,1.);
      #include <clipping_planes_vertex>
      gl_Position=projectionMatrix*mvPosition;}`,
    fragmentShader:`uniform sampler2D map; uniform vec3 color; uniform float power; varying vec2 vUv;
      ${CLIP_F}
      void main(){
      #include <clipping_planes_fragment>
      float g=texture2D(map,vUv).a;
      gl_FragColor=vec4(color*g*g*power*1.6,1.);}`});
  const plane=new THREE.Mesh(new THREE.PlaneGeometry(2*radius,2*radius).rotateX(-Math.PI/2).translate(0,.034,0),material);
  plane.name=mesh.name+'.glow';
  plane.renderOrder=2;
  mesh.add(plane);
  return {plane,dispose(){plane.removeFromParent();plane.geometry.dispose();material.dispose();map.dispose();}};
}

export function createCinematic(root,m,{low=false,calm=false}={}){
  const sunLight=root.getObjectByName('light.sun');
  const toSun=sunLight.position.clone().sub(sunLight.target.position).normalize();
  for(const name of ['trusses','lights','glass'])cave(root.getObjectByName('observatory.'+name));
  const glass=root.getObjectByName('observatory.glass');
  const glassMat=domeGlassMaterial(toSun);
  if(glass){glass.material.dispose();glass.material=glassMat;}
  const shaft=shafts(toSun.clone().negate(),low);
  const motes=low?null:dust(520);
  const debris=wreckage(m.machine??m.coated,low?14:34);
  const rain=shards(low||calm?60:170);
  const shell=shockShell();
  const lamps=beacons(m);
  const fall=collapse(low,calm);
  const glows=[glowFrom(root.getObjectByName('reactor.markers'),5),glowFrom(root.getObjectByName('reactor.dial'),3.6,384)].filter(Boolean);
  for(const o of [shaft,motes,debris.mesh,rain.mesh,shell,lamps.group,fall.group])if(o)root.add(o);
  const bars=letterbox(), haze=heat();
  const player=new THREE.Vector3();
  let cam=null;
  let hit=0, lastScorch=0, burnTime=0;
  // Every point light in the room turns emergency red and pulses; nothing is added.
  const points=[];
  root.traverse(o=>{if(o.isPointLight)points.push({light:o,color:o.color.clone(),intensity:o.intensity});});
  const hemi=root.getObjectByName('light.hemi')??root.children.find(o=>o.isHemisphereLight), hemiColor=hemi?.color.clone(), hemiBase=hemi?.intensity;
  let envBase=null;
  // The gallery's cyan guide strips (src/chamber/curvedArena.js) switch to emergency red.
  const guide=root.getObjectByName('overload.gallery.guide')?.material, guideColor=guide?.color.clone();
  // The dome's lamps are vertex coloured; their material colour multiplies them toward red.
  const domeLamps=root.getObjectByName('observatory.lights')?.material;
  const warn=new THREE.Color(1,.2,.13);
  const red=new THREE.Color(0xff2a14), dim=new THREE.Color(0x6a2620);
  const sunBase=sunLight.intensity;
  let time=0, age=-1, escAt=-1, buried=false;
  function reset(){
    age=-1;
    glassMat.uniforms.shatter.value=0;
    shell.visible=false;
    rain.clear();
    bars.set(0);
    for(const p of points){p.light.color.copy(p.color);p.light.intensity=p.intensity;}
    if(hemi){hemi.color.copy(hemiColor);hemi.intensity=hemiBase;}
    if(envBase!==null&&root.parent)root.parent.environmentIntensity=envBase;
    if(guide)guide.color.copy(guideColor);
    domeLamps?.color.setRGB(1,1,1);
    sunLight.intensity=sunBase;
    if(motes)motes.material.uniforms.ember.value=0;
    shaft.material.uniforms.power.value=1;
    lamps.update(time,0,calm,0);
    fall.reset();
    escAt=-1;
    buried=false;
  }
  return {
    // events: frame events (bossHit with hp 0 starts the finale); dt: game time.
    update(snapshot,events,dt,realDt=dt){
      time+=realDt;
      glassMat.uniforms.time.value=time;
      shaft.material.uniforms.time.value=time;
      if(motes)motes.material.uniforms.time.value=time;
      debris.update(time);
      const dead=snapshot?.boss?.phase==='dead';
      if(!dead && age>=0)reset();
      for(const e of events)if(e.kind==='bossHit'&&e.hp===0&&age<0)age=0;
      if(age<0){lamps.update(time,0,calm,realDt);return;}
      age+=dt;
      // The escape starts once the explosion has played out (state.boss.escape turns from null to seconds).
      const escape=snapshot.boss.escape??null, won=!!snapshot.won;
      if(escape!=null&&escAt<0){escAt=age;fall.jolt(1.3);}
      const since=escAt<0?-1:age-escAt;
      // Shock front: out to 36 m in one second, fading as it goes.
      const k=Math.min(1,age/1.05);
      shell.visible=k<1;
      shell.position.set(0,4,0);
      shell.scale.setScalar(.5+36*(1-Math.pow(1-k,2.4)));
      shell.material.uniforms.fade.value=(calm?.35:.85)*(1-k)*(1-k);
      glassMat.uniforms.shatter.value=Math.min(1,Math.max(0,(age-.25)/2.2));
      rain.update(age,dt);
      // Bars in over 0.7 s, hold, out by 6.5 s (instant under reduced motion).
      const box=calm?(age<5.5?1:0):Math.min(THREE.MathUtils.smoothstep(age,0,.7),1-THREE.MathUtils.smoothstep(age,5.2,6.5));
      bars.set(box);
      const alarm=since<0?0:THREE.MathUtils.smoothstep(since,0,.45);
      // Emergency pulse: 1.25 a second (photosensitivity: under 3), a quick rise and a long fall,
      // between 45% and full red, never toward white. Reduced motion holds it steady.
      const beat=(Math.max(0,since)*1.25)%1, pulse=calm?1:beat<.1?beat/.1:Math.exp(-(beat-.1)*4);
      const throb=1-.55*alarm*(1-pulse), flare=calm?1.2:.25+1.75*pulse;
      for(const p of points){
        p.light.color.copy(p.color).lerp(red,alarm);
        p.light.intensity=p.intensity*THREE.MathUtils.lerp(1,flare,alarm);
      }
      if(hemi){hemi.color.copy(hemiColor).lerp(dim,alarm);hemi.intensity=hemiBase*(1-.35*alarm*(1-.4*pulse));}
      if(root.parent){envBase??=root.parent.environmentIntensity??1;root.parent.environmentIntensity=envBase*(1-.7*alarm);}
      if(guide)guide.color.copy(guideColor).lerp(red,alarm).multiplyScalar(.35+.65*throb);
      domeLamps?.color.setRGB(1,1,1).lerp(warn,alarm).multiplyScalar(.5+.5*throb);
      if(snapshot.player?.position)player.fromArray(snapshot.player.position);
      if(snapshot.boss.collapsed&&!buried){buried=true;fall.bury(player,cam);}
      fall.update(escape,since,snapshot.player?.position?player:null,cam,won,dt,realDt,pulse*alarm);
      sunLight.intensity=sunBase*(1-.7*alarm);
      shaft.material.uniforms.power.value=1+alarm*.6;
      if(motes)motes.material.uniforms.ember.value=alarm;
      lamps.update(time,alarm,calm,realDt*(1+1.2*alarm));
    },
    // Touching the core's beam (state.boss.scorch, 1 on contact): a jolt on first contact,
    // a shaking, swaying view while it fades, heat at the screen edges, and blur.
    // Called after the camera is posed; reduced motion keeps only the heat.
    burn(snapshot,frame,camera){
      cam=camera;
      // Landings and the rumble under the collapse: small, quick, never a roll to fight.
      const q=fall.shake;
      if(q>.005){
        const t=time;
        camera.rotateX(.022*q*Math.sin(t*41));
        camera.rotateY(.012*q*Math.sin(t*33+1.1));
        camera.rotateZ(.016*q*Math.sin(t*29+2.3));
        camera.translateY(.035*q*Math.sin(t*53));
        camera.updateMatrixWorld();
        frame.kick=Math.max(frame.kick??0,.9*Math.max(0,q-.25));
      }
      const scorch=snapshot?.boss?.scorch??0, dt=frame.realDt??frame.dt;
      if(scorch>lastScorch+.02 && lastScorch<.9)hit=1;
      lastScorch=scorch;
      hit*=Math.exp(-dt*7);
      if(hit<.01)hit=0;
      haze.set(Math.min(1,.75*Math.pow(scorch,1.3)+.25*(snapshot?.shock??0)));
      if(!scorch && !hit)return;
      burnTime+=dt;
      if(!calm){
        const s=.016*scorch, t=burnTime;
        camera.rotateX(-.06*hit+s*Math.sin(t*47));
        camera.rotateY(s*Math.sin(t*39+1.3));
        camera.rotateZ(.035*hit*Math.sin(t*31)+.03*scorch*Math.sin(t*2.6));
        camera.translateY(-.04*hit);
        camera.updateMatrixWorld();
        frame.kick=Math.max(frame.kick??0,1.6*hit+.5*scorch);
        frame.impact=Math.max(frame.impact??0,.3*hit);
      }
    },
    dispose(){
      bars.dispose();haze.dispose();lamps.dispose();fall.dispose();for(const g of glows)g.dispose();
      for(const o of [shaft,motes,debris.mesh,rain.mesh,shell]){
        if(!o)continue;
        o.removeFromParent();o.geometry.dispose();o.material.dispose();
      }
      lamps.group.removeFromParent();
      glassMat.dispose();
    },
  };
}
