import * as THREE from 'three';

// A scorched surface decal. Offset the bottom of the bore with the viewer
// so its far wall is visible at grazing angles, including in portal views.
const vertexShader = /* glsl */`
  varying vec2 point, recess;
  #include <clipping_planes_pars_vertex>
  void main(){
    point=uv*2.-1.;
    vec3 eye=cameraPosition-modelMatrix[3].xyz;
    recess=vec2(eye.x,-eye.z)*.18/max(length(eye),.01);
    vec4 mvPosition=modelViewMatrix*vec4(position,1.);
    #include <clipping_planes_vertex>
    gl_Position=projectionMatrix*mvPosition;
  }`;

const fragmentShader = /* glsl */`
  uniform float age, seed, pulse;
  varying vec2 point, recess;
  #include <clipping_planes_pars_fragment>
  float hash(vec2 p){
    vec3 v=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
    v+=dot(v,v.yzx+33.33);
    return fract((v.x+v.y)*v.z);
  }
  float noise(vec2 p){
    vec2 i=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
               mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
  }
  void main(){
    #include <clipping_planes_fragment>
    float r=length(point);
    if(r>1.) discard;
    vec2 p=point+seed;
    float grain=noise(p*51.);
    float flow=noise(p*8.);
    float jag=(flow-.5)*.14+(grain-.5)*.052;
    float edge=r-.48+jag;
    float aa=max(.007,fwidth(r));
    float heat=exp(-.83*age)*(1.+pulse*.06*sin(age*15.+flow*8.));
    float film=1.-smoothstep(.48,.96,r+jag*1.75);
    float wall=smoothstep(.32,.47,length(point-recess)+jag);
    float seam=abs(edge);
    // Uneven radial fractures run out from the molten lip.
    float angle=atan(point.y,point.x+.00001)*1.750704+seed;
    float vein=abs(fract(angle+1.6*jag)-.5);
    float crack=(1.-smoothstep(.01,.038+aa,vein))*smoothstep(-.03,.02,edge)
                *(1.-smoothstep(.59,.95,r+jag*1.6));
    float lip=1.-smoothstep(.009,.033+aa,seam);
    float halo=exp(-seam*14.);
    float metal=(.55+grain*.55)*(.42+.83*flow);
    float fire=heat*metal*(lip*2.6+halo*.84+crack*1.9+wall*.5*film);
    vec3 color=vec3(.0015,.001,.002)+wall*vec3(.037,.028,.024)*metal;
    color+=vec3(1.,.115,.004)*fire+vec3(.5,.54,.10)*max(0.,fire-1.);
    float alpha=max(film,max(crack,halo))*(1.-smoothstep(3.6,5.4,age));
    gl_FragColor=vec4(color,alpha);
    #include <colorspace_fragment>
  }`;

export function createCraters(root,calm=false){
  // The molten rim sits 48% of the way from centre to edge.
  const diameter=4.1;
  const geometry=new THREE.PlaneGeometry(diameter,diameter).rotateX(-Math.PI/2);
  // At most three strikes per volley. The next volley arrives after cooling.
  const marks=Array.from({length:3},()=>{
    const material=new THREE.ShaderMaterial({
      vertexShader,fragmentShader,transparent:true,depthWrite:false,clipping:true,toneMapped:false,
      uniforms:{age:{value:0},seed:{value:0},pulse:{value:calm?0:1}}
    });
    const mesh=new THREE.Mesh(geometry,material);
    mesh.name='overload.crater';
    mesh.renderOrder=3; // below the additive strike telegraph
    mesh.visible=false;
    root.add(mesh);
    return mesh;
  });
  let tick=-1,next=0;
  return {
    update(snapshot,frame){
      for(const mesh of marks){
        if(!mesh.visible)continue;
        const age=mesh.material.uniforms.age;
        age.value+=frame.dt;
        if(snapshot.tick<tick || age.value>=5.4)mesh.visible=false;
      }
      tick=snapshot.tick;
      for(const event of frame.events){
        if(event.kind!=='bossStrike')continue;
        const mesh=marks[next++%marks.length];
        mesh.position.fromArray(event.position);
        mesh.scale.setScalar(mesh.position.y > .1 ? .7/diameter : 1);
        mesh.position.y+=.023;
        mesh.material.uniforms.age.value=0;
        mesh.material.uniforms.seed.value=(tick%317)*.071;
        mesh.visible=true;
      }
    },
    dispose(){
      for(const m of marks){m.removeFromParent();m.material.dispose();}
      geometry.dispose();
    }
  };
}
