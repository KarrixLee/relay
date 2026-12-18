import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './labKit.js';

// One batched fault per room. The emergency bars and the broken cord share a
// frame so the hot end stays attached when a fixture is tilted or resized.
const sites = [
  // zone, ceiling anchor, scale, pitch / yaw / roll, spark fall, burst period
  ['obs', [-1.95, 4.52, 46.4], 1, -.18, .24, -.32, 3.26, 2.25],
  ['hall', [-3.1, 6.05, 36], 1.8, .12, -.45, -.53, 2.44, 1.84],
  ['lab', [1.3, 1.96, 14], .98, .24, -.55, .28, 2.85, 3.5],
  ['gauntlet', [-6.9, 1.91, -3], .97, -.12, -.13, .35, 3.05, 2.4],
  ['atrium', [-20, 9.84, -18], 3, -.32, 1.32, -.48, 8.37, 1.93],
  ['ledge', [-22, 9.91, -35.3], 1.85, .24, -.44, .35, 5.94, 3.2],
];

function fixture(parent, at, scale, angles, mats, low, cold, roof, index) {
  const rnd = rng(382 + index*19), batches = new Map();
  const basis = new THREE.Matrix4().compose(new THREE.Vector3(...at),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...angles, 'YXZ')),
    new THREE.Vector3().setScalar(scale));
  const point = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(basis);
  function anchor(x, z) {
    const p = point(x,0,z);
    p.y = roof+.1;
    return p;
  }
  function put(mat, geo) {
    if (!batches.has(mat)) batches.set(mat, []);
    batches.get(mat).push(geo);
  }
  function plate(mat, x, y, z, w, h, d, tilt = 0) {
    put(mat, new THREE.BoxGeometry(w,h,d).rotateZ(tilt).translate(x,y,z).applyMatrix4(basis));
  }
  function wire(points, radius) {
    put(mats.coated, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points),
      low ? 10 : 19, radius * scale, low ? 4 : 6, false));
  }
  // A twisted pair of ceiling cassettes. Leave the middle open to see the
  // loom and the backs of the surviving light bars through the fracture.
  for (const edge of [-1,1]) {
    plate(mats.coated, 0,-.37,edge*.56, 3.16,.17,.09);
    plate(mats.hot, .75,-.409,edge*.61, 1.36,.045,.019);
    for (let j = 0; j < 3; ++j)
      plate(mats.hot, -.4-j*.18,-.409,edge*.61, .11,.045,.019);
    const grip = point(edge*1.46,-.33,.44*edge);
    wire([grip, grip.clone().add(new THREE.Vector3(.12, .37, .1)), anchor(edge*1.18,edge*.42)], .045);
  }
  for (let i = -3; i <= 3; ++i)
    plate(mats.coated, i*.49,-.33,0, .07,.12,1.15);
  plate(mats.machine, -.96,-.46,0, 1.1,.09,1.02,.06);
  plate(mats.machine, .35,-.55,0, .7,.09,1.02,-.31);
  for (let i=0; i<4; ++i) {
    plate(mats.coated, .99,-.474,(i-1.5)*.235,.87,.08,.185);
    if (i !== 1) plate(cold ? mats.cold : mats.hot, .99,-.519,(i-1.5)*.235,.8,.018,.112);
  }
  const end = point(.63,-1.25,.55);
  for (let i=0;i<(low ? 3 : 6);i++) {
    const z = (i-2)*.15, drop = .7 + rnd()*.49;
    wire([anchor(-1.8,z),point(-1.36,-.53,z),point(-.53,-drop,z+.05),
      i === 0 ? end : point(.56,-.56,z-.07), ...(i === 0 ? [] : [anchor(1.83,z)])], .018+rnd()*.021);
  }
  put(mats.hot, new THREE.SphereGeometry(.033*scale,6,4).translate(...end.toArray()));
  for (const [material, geos] of batches) {
    const mesh = new THREE.Mesh(mergeGeometries(geos),material);
    mesh.receiveShadow = true;
    parent.add(mesh);
    geos.forEach(g => g.dispose());
  }
  return {end, lamp: point(.99,-.54,0)};
}

// Sparks, hot contact bloom, smoke and drifting airborne dust share a draw.
// The ribbons follow the projected tangent to the ballistic path, including
// when the opening is viewed through a portal.
function particles(site, low, clock) {
  const {end, lamp, scale, period, fall, cold, offset} = site;
  const geometry = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(1,1);
  geometry.setIndex(plane.index);
  geometry.setAttribute('position',plane.attributes.position);
  const seed = [], rnd = rng(781);
  for (const [kind, count] of [low ? 14 : 34,1, low ? 3 : 8,low ? 22 : 90,1, cold && !low ? 3 : 0].entries())
    for (let i=0;i<count;i++) seed.push(kind,rnd(),rnd(),rnd());
  geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(new Float32Array(seed),4));
  geometry.instanceCount = seed.length/4;
  const material = new THREE.ShaderMaterial({
    uniforms: { clock, end:{value:end}, lamp:{value:lamp}, scale:{value:scale}, cycle:{value:period},
      offset:{value:offset}, fall:{value:fall}, tint:{value: new THREE.Color(cold ? 0x9fdeff : 0xff5021)} },
    transparent:true, depthWrite:false, blending:THREE.AdditiveBlending, clipping:true,
    vertexShader: `
      #include <clipping_planes_pars_vertex>
      attribute vec4 seed;
      uniform float clock, scale, cycle, offset, fall;
      uniform vec3 end, lamp, tint;
      varying vec2 uv2d;
      varying vec3 glow;
      varying float kind;
      void main() {
        uv2d=position.xy*2.;
        kind=seed.x;
        vec3 s=seed.yzw;
        float t=clock+offset;
        float phase=mod(t,cycle);
        vec3 p=end;
        vec2 quad=position.xy;
        float a=s.x*6.283185;
        vec2 dir=vec2(cos(a),sin(a));
        if (kind<.5) {
          float age=phase-.32*s.z*s.z;
          vec3 vel=vec3(dir.x,0.,dir.y)*(.4+1.75*s.y);
          vel.y=2.7*s.y-1.85;
          p+=vel*age;
          p.y-=5.9*age*age;
          vel.y-=11.8*age;
          vec2 tangent=(modelViewMatrix*vec4(vel,0.)).xy;
          vec2 axis=normalize(tangent+vec2(.0001));
          quad=axis*position.y*(.055+.025*length(tangent))+vec2(axis.y,-axis.x)*position.x*.044;
          glow=vec3(3.,1.16,.22)*step(0.,age)*smoothstep(0.,.42,p.y-end.y+fall)*(.5+s.z);
        } else if (kind<1.5) {
          quad*=1.65;
          glow=vec3(1.,.42,.12)*(.09+${low ? '0.18' : '1.25'}*exp(-phase*7.)*(.62+.38*cos(phase*69.)));
        } else if (kind<2.5) {
          float f=fract(t*.23+s.z);
          p+=vec3(dir.x*.48*f+.3*f,f*1.19,dir.y*.35*f)*scale;
          quad*=scale*(.45+f);
          glow=mix(vec3(.51,.62,.72),vec3(1.,.37,.08),exp(-phase*3.))*.19*sin(f*3.14159);
        } else if(kind<3.5) {
          float f=fract(t*.065+s.z);
          p=lamp+vec3(dir.x*s.y*1.45+.14*sin(t+s.x*23.),-f*(fall+scale*.8),dir.y*s.y*1.45)*vec3(scale,1.,scale);
          quad*=.009+.021*s.y;
          glow=mix(tint,vec3(1.),.3)*.68*sin(f*3.14159);
        } else if(kind<4.5) {
          p=lamp;
          quad*=scale*2.4;
          glow=tint*.55;
        } else {
          // Stray blue light through the broken slats. Rotate each veil about
          // its own shaft axis to keep it soft when seen from the side.
          float f=.5-position.y;
          vec3 ray=vec3(.25-s.x*.42,-1.,s.y*.29-.29);
          p=lamp+ray*(fall+scale*.86)*f;
          vec3 axis=mat3(modelViewMatrix)*ray;
          vec2 side=vec2(-axis.y,axis.x)/max(.001,length(axis.xy));
          quad=side*position.x*scale*(.36+f*1.35);
          glow=tint*.14*min(1.,length(axis.xy)*2.);
        }
        vec4 mvPosition=modelViewMatrix*vec4(p,1.);
        glow*=smoothstep(.28,1.15,-mvPosition.z);
        mvPosition.xy+=quad;
        gl_Position=projectionMatrix*mvPosition;
        #include <clipping_planes_vertex>
      }`,
    fragmentShader:`
      #include <clipping_planes_pars_fragment>
      varying vec2 uv2d;
      varying vec3 glow;
      varying float kind;
      void main() {
        #include <clipping_planes_fragment>
        float r=dot(uv2d,uv2d);
        float alpha=max(0.,1.-r);
        if (kind>4.5) {
          float v=.5+.5*uv2d.y;
          float density=exp(-4.*uv2d.x*uv2d.x)*v*smoothstep(0.,.3,v);
          gl_FragColor=vec4(glow,density*smoothstep(0.,.06,1.-v));
        } else if (kind<.5) {
          float head=smoothstep(-1.,.65,uv2d.y);
          gl_FragColor=vec4(mix(glow,glow*vec3(1.,1.6,3.5),head),alpha*head);
        } else if (kind>1.5 && kind<2.5) {
          vec2 q=uv2d;
          float w=sin(q.x*12.+cos(q.y*7.))*cos(q.y*11.+sin(q.x*6.));
          gl_FragColor=vec4(glow,alpha*alpha*(.65+.3*w));
        } else gl_FragColor=vec4(glow,alpha*alpha*exp(-r*4.));
      }`,
  });
  const mesh = new THREE.Mesh(geometry,material);
  mesh.frustumCulled = false; // zone groups perform PVS culling
  mesh.renderOrder = 3;
  return mesh;
}

export function createRupture(root, level, materials, low) {
  const hot = new THREE.MeshBasicMaterial({color:new THREE.Color(4,.17,.025),toneMapped:false});
  const cold = new THREE.MeshBasicMaterial({color:new THREE.Color(1.4,2.2,3),toneMapped:false});
  const clock = {value:0};
  const faults = sites.map(([zone, at, scale, x, y, z, fall, period], i) => {
    const group = new THREE.Group();
    group.name = 'rupture.'+zone;
    (root.getObjectByName('zone.'+zone) || root).add(group);
    const blue = zone==='atrium' || zone==='hall';
    const roof = zone === 'hall' ? level.solids?.find(s => s.id === 'ceiling.hall.void')?.min[1] ?? 8.5 : at[1]+.2;
    const site = {...fixture(group,at,scale,[x,y,z],{...materials,hot,cold},low,blue,roof,i),
      group, scale, fall, period, offset: i*.57, cold:blue};
    site.fx = particles(site, low, clock);
    group.add(site.fx);
    return site;
  });
  const flash = low ? null : new THREE.PointLight(0xff702b,0,5,2);
  if (flash) root.add(flash);
  return {
    update(dt,camera) {
      clock.value+=dt;
      if (!flash || !camera) return;
      let best=0;
      flash.intensity=0;
      for (const {group,end,offset,period} of faults) {
        if (!group.parent.visible) continue;
        const phase=(clock.value+offset)%period;
        const power=19*Math.exp(-phase*7)*(.62+.38*Math.cos(phase*69));
        const weight=power/(1+camera.position.distanceToSquared(end));
        if (weight<=best) continue;
        best=weight;
        flash.position.copy(end);
        flash.intensity=power;
      }
    },
    dispose() {
      flash?.removeFromParent();
      for (const {group,fx} of faults) {
        group.removeFromParent();
        group.children.forEach(m=>m.geometry.dispose());
        fx.material.dispose();
      }
      hot.dispose();
      cold.dispose();
    },
  };
}
