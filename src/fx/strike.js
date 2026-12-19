import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// One draw per mark. The cylinder has to read from inside it as well as
// from the opposite end of the room. Keep the clear centre free of glare.
const vertexShader = /* glsl */`
  uniform float remaining;
  attribute float kind;
  varying float part;
  varying vec2 st;
  #include <clipping_planes_pars_vertex>
  void main(){
    part=kind;
    st=uv;
    vec3 p=position;
    if(kind>1.5){
      float y=uv.y;
      float j=fract(sin(floor(y*64.+.5)*78.21+floor(-remaining*24.))*3642.);
      float bend=(j-.5)*.14+sin(y*29.)*.055;
      p.xz*=remaining>0. ? .11 : 1.05*smoothstep(-.24,-.04,remaining); // wide planes: room for a soft glow round the core
      if(remaining<=0.) p.xz+=vec2(bend,-bend*.65)*smoothstep(0.,.1,y);
    }
    vec4 mvPosition=modelViewMatrix*vec4(p,1.);
    #include <clipping_planes_vertex>
    gl_Position=projectionMatrix*mvPosition;
  }`;

const fragmentShader = /* glsl */`
  uniform float remaining;
  varying float part;
  varying vec2 st;
  #include <clipping_planes_pars_fragment>
  void main(){
    #include <clipping_planes_fragment>
    float countdown=clamp(remaining/.8,0.,1.);
    float heat=1.-countdown;
    float fade=smoothstep(-.24,0.,remaining);
    vec3 red=vec3(1.,.038,.008), gold=vec3(1.,.58,.12);
    vec3 c;
    if(part<.5){
      vec2 p=(st-.5)*2.2;
      float r=length(p);
      float rim=abs(1.-r);
      float timer=abs(countdown-r);
      float hatch=step(.62,fract((p.x+p.y)*8.));
      c=red*((.085+.075*hatch)*(1.-smoothstep(.9,1.,r))
        + .72*exp(-rim*20.)+.5*exp(-timer*28.));
      c+=gold*(1.-smoothstep(.009,.022,rim));
      c+=gold*heat*(1.-smoothstep(.005,.018,timer));
      if(remaining<=0.) c+=gold*exp(-r*3.)+red*exp(-abs(r-fade)*13.);
    }else if(part<1.5){
      float rail=abs(fract(st.x*24.)-.5);
      float band=abs(st.y-.13);
      float fall=fract(st.y*5.-countdown*2.);
      c=red*(.04+.05*heat+.38*(1.-smoothstep(0.,.05,rail))
        + .2*(1.-smoothstep(.0,.055,fall))+.37*exp(-band*112.));
      c*=1.-smoothstep(.19,.31,st.y);
    }else{
      float d=abs(st.x*2.-1.);
      // the same core as before (in half the width), wrapped in a blurred glow that fades to nothing at the edges
      c=remaining>0. ? red*(exp(-d*d*26.)*.9+exp(-d*4.)*.3)*(.25+.55*heat)
        : (red*(exp(-d*6.2)+.3*exp(-d*2.2))+gold*exp(-d*14.5)+vec3(1.,.93,.79)*(1.-smoothstep(.02,.06,d)));
      c*=smoothstep(1.,.75,d);
    }
    gl_FragColor=vec4(c,fade);
    #include <colorspace_fragment>
  }`;

export function createStrike(root,low=false){
  const parts=[
    new THREE.PlaneGeometry(2.2,2.2).rotateX(-Math.PI/2),
    new THREE.CylinderGeometry(1,1,1,low?32:64,1,true).translate(0,.5,0),
    ...[0,Math.PI/2].map(a=>new THREE.PlaneGeometry(2,1,1,low?32:64).translate(0,.5,0).rotateY(a))
  ];
  parts.forEach((g,i)=>g.setAttribute('kind',new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(i),1)));
  const geometry=mergeGeometries(parts);
  parts.forEach(g=>g.dispose());
  const marks=Array.from({length:3},()=>{
    const mat=new THREE.ShaderMaterial({
      uniforms:{remaining:{value:0}},vertexShader,fragmentShader,
      transparent:true,side:THREE.DoubleSide,depthWrite:false,blending:THREE.AdditiveBlending,
    });
    mat.forceSinglePass=true;
    const mesh=new THREE.Mesh(geometry,mat);
    mesh.name='overload.strike';
    mesh.visible=false;
    mesh.renderOrder=6;
    root.add(mesh);
    return mesh;
  });
  return {
    update(snapshot){
      const strikes=snapshot?.boss?.strikes;
      for(let i=0;i<marks.length;i++){
        const hit=strikes?.[i], mesh=marks[i];
        mesh.visible=!!hit && hit.remaining>-.24;
        if(!mesh.visible) continue;
        mesh.position.set(hit.x,hit.y+.03,hit.z);
        mesh.scale.set(hit.radius,12-hit.y-.03,hit.radius);
        mesh.material.uniforms.remaining.value=hit.remaining;
      }
    },
    dispose(){
      geometry.dispose();
      for(const m of marks){m.removeFromParent();m.material.dispose();}
    }
  };
}
