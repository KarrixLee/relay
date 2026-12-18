import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// One draw per live fault. The pool follows the deck and the halo faces
// the current camera, including the virtual cameras behind portals.
export function pillarGlowGeometry(){
  const pool = new THREE.PlaneGeometry(3.4,3.4).rotateX(-Math.PI/2);
  const halo = new THREE.PlaneGeometry(2.1,2.1);
  const geometry = mergeGeometries([pool,halo]);
  pool.dispose();
  halo.dispose();
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0,-.45,0),2.5);
  return geometry;
}

export function pillarGlowMaterial(){
  return new THREE.ShaderMaterial({
    uniforms:{strength:{value:0}},
    transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    clipping:true, toneMapped:false,
    vertexShader:`
      varying vec2 p;
      varying float floorPatch;
      #include <clipping_planes_pars_vertex>
      void main(){
        p=uv*2.-1.;
        floorPatch=normal.y;
        vec4 mvPosition=modelViewMatrix*vec4(0.,0.,0.,1.);
        if(normal.y>.5){
          mvPosition=modelViewMatrix*vec4(position.x,-.987,position.z,1.);
        }else{
          mvPosition.xy+=position.xy;
          mvPosition.z+=.12;
        }
        #include <clipping_planes_vertex>
        gl_Position=projectionMatrix*mvPosition;
      }`,
    fragmentShader:`
      uniform float strength;
      varying vec2 p;
      varying float floorPatch;
      #include <clipping_planes_pars_fragment>
      void main(){
        #include <clipping_planes_fragment>
        float r2=dot(p,p);
        vec3 violet=vec3(.43,.22,1.);
        vec3 ice=vec3(.44,.85,1.);
        vec3 glow;
        if(floorPatch>.5){
          glow=violet*.5*exp(-5.8*r2)+ice*.29*exp(-17.*r2);
        }else{
          float streak=exp(-7.*p.x*p.x-760.*p.y*p.y);
          glow=violet*.32*exp(-4.8*r2)+ice*(.28*exp(-23.*r2)+.14*streak);
        }
        gl_FragColor=vec4(glow,strength*(1.-smoothstep(.64,1.,r2)));
      }`,
  });
}
