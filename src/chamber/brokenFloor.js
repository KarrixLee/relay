import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Overload's smashed floor, all paint: the deck stays flat and solid underfoot. Each break is baked
// once into a heightfield tile (R depth below the plate top, G signed distance to the hole, B torn
// concrete and its slab's tone, A cracks) and one decal draw ray-marches it, so tilted and sunk slabs, the fracture
// walls, the cavity and two mats of rusty rebar (sagging and snapped over the hole) all move with
// the view like real depth. Hairline cracks and dust run out over the intact plates, and a ring
// of flat rubble chunks (under 3 cm) lies round each break. Two draws, no lights, nothing per frame.

// [x, z, radius, seed]: open deck clear of the pads, dispensers, reactor plinth and markings,
// stations, grates, fields, baffles, shields, doors and the exit walk.
export const BREAKS = [
  [-3.9, -10.3, 1.7, 11], [5.0, -5.7, 2.1, 23], [-5.9, 0.9, 1.5, 37],
  [-7.0, 10.7, 1.05, 41], [9.7, -6.0, 1.2, 53], [-10.0, -6.9, 1.1, 67],
  [2.5, 9.7, 1.5, 79], [-2.3, 8.7, 1.0, 83], [2.9, -10.6, 1.0, 97],
];
const PX = 384, COLS = 3, DEEP = 0.46, PLATE = 0.02, CELL = 0.55, Y = 0.012;
const tileSize = (R) => 2 * (R + 1.3);

function rng(seed) {
  let s = seed * 2654435761 >>> 0 || 1;
  return () => ((s = Math.imul(s ^ s >>> 15, 1 | s) + 0x6d2b79f5 >>> 0) >>> 0) / 4294967296;
}
const hash = (x, z) => { let h = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
function noise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), f = x - i, g = z - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// Chamfer distance (metres) from every texel to the nearest texel where mask is set.
function distance(mask, n, px, on = 1) {
  const d = new Float32Array(n * n), D = Math.SQRT2;
  for (let k = 0; k < n * n; k++) d[k] = mask[k] === on ? 0 : 1e9;
  for (let j = 1; j < n - 1; j++) for (let i = 1, k = j * n + 1; i < n - 1; i++, k++)
    d[k] = Math.min(d[k], d[k - 1] + 1, d[k - n] + 1, d[k - n - 1] + D, d[k - n + 1] + D);
  for (let j = n - 2; j > 0; j--) for (let i = n - 2, k = j * n + i; i > 0; i--, k--)
    d[k] = Math.min(d[k], d[k + 1] + 1, d[k + n] + 1, d[k + n + 1] + D, d[k + n - 1] + D);
  for (let k = 0; k < n * n; k++) d[k] *= px;
  return d;
}

// One break into its atlas tile. Local metres from the break's centre; row v runs along +z.
function bake(data, W, ox, oy, [, , R, seed]) {
  const rnd = rng(seed), M = tileSize(R), px = M / PX, h = M / 2, cells = Math.ceil(M / CELL) + 2;
  const ph = [rnd() * 6.3, rnd() * 6.3, rnd() * 6.3];
  const rim = (t) => R * (0.86 + 0.1 * Math.sin(3 * t + ph[0]) + 0.07 * Math.sin(5 * t + ph[1]) + 0.04 * Math.sin(9 * t + ph[2]));
  // Jittered-grid seeds: 0 intact plate, 1 slab (tilted, mostly down into the hole), 2 gone.
  const seeds = [];
  let nearest = null;
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    const x = -h + (i - 1 + 0.15 + 0.7 * rnd()) * CELL, z = -h + (j - 1 + 0.15 + 0.7 * rnd()) * CELL;
    const d = Math.hypot(x, z), r = rim(Math.atan2(z, x)), k = d / r;
    const s = { x, z, kind: k > 1 ? 0 : k < 0.52 && rnd() < 0.88 ? 2 : 1, shade: 0.5 + 0.5 * rnd() };
    const ux = d > 1e-3 ? -x / d : 1, uz = d > 1e-3 ? -z / d : 0;
    // most slabs drop toward the hole; a few kick up at the hole edge instead
    const kick = rnd() < 0.28, slope = (0.12 + 0.4 * rnd()) * (1.2 - 0.6 * k) * (kick ? -0.6 : 1);
    const a = 0.004 + (kick ? 0.06 : 0.05) * rnd() * (1.2 - k);
    // the slab's high edge sits just under the plate top, the rest of it leans away down
    s.plane = (px_, pz) => -PLATE - a - slope * ((px_ - x) * ux + (pz - z) * uz) - Math.abs(slope) * 0.28;
    seeds.push(s);
    if (!nearest || d < Math.hypot(nearest.x, nearest.z)) nearest = s;
  }
  if (!seeds.some((s) => s.kind === 2)) nearest.kind = 2;
  const at = (i, j) => seeds[Math.min(cells - 1, Math.max(0, j)) * cells + Math.min(cells - 1, Math.max(0, i))];
  const H = new Float32Array(PX * PX), A = new Float32Array(PX * PX), B = new Float32Array(PX * PX), hole = new Uint8Array(PX * PX);
  const reach = R * 1.07 + 0.5; // the rim at its widest plus a cell
  // a cell's surface at a point: plate top, the slab's leaning plane (pitted), or the rubble bed
  const surf = (s, x, z, qx, qz) => s.kind === 1 ? Math.max(-0.4, Math.min(-PLATE, s.plane(qx, qz))) + 0.012 * (noise(x * 9 + s.x, z * 9) - 0.5)
    : s.kind === 2 ? -0.41 + 0.15 * (noise(x * 7 + seed, z * 7) * 0.7 + noise(x * 19, z * 19 - seed) * 0.3) ** 2 : 0;
  for (let v = 0; v < PX; v++) for (let u = 0; u < PX; u++) {
    const x = -h + (u + 0.5) * px, z = -h + (v + 0.5) * px;
    if (x * x + z * z > reach * reach) continue; // intact plate
    // warp the lookup so the fracture lines wander like broken concrete, not straight Voronoi edges
    const jag = 0.025 * (noise(x * 13, z * 13 + seed) - 0.5);
    const qx = x + 0.09 * (noise(x * 3.1 + seed, z * 3.1) - 0.5) + jag, qz = z + 0.09 * (noise(x * 3.1, z * 3.1 - seed) - 0.5) - jag;
    const gi = Math.floor((qx + h) / CELL) + 1, gj = Math.floor((qz + h) / CELL) + 1;
    let f1 = 1e9, f2 = 1e9, c = null, c2 = null;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const s = at(gi + di, gj + dj), ex = qx - s.x, ez = qz - s.z, d = ex * ex + ez * ez;
      if (d < f1) { f2 = f1; c2 = c; f1 = d; c = s; } else if (d < f2) { f2 = d; c2 = s; }
    }
    f1 = Math.sqrt(f1); f2 = Math.sqrt(f2);
    const edge = (f2 - f1) / 2, k = v * PX + u;
    let y = surf(c, x, z, qx, qz), crack = 0;
    // blend with the neighbour across the last texel of the edge, so the steps come out smooth, not stair-stepped
    if (edge < px) { const t = 0.5 + 0.5 * edge / px; y = y * t + surf(c2, x, z, qx, qz) * (1 - t); }
    if (c.kind === 1) {
      if (edge < 0.016) { crack = 1 - edge / 0.016; y -= 0.05 * crack * crack; } // a chipped groove along each fracture
      B[k] = c.shade;
    } else if (c.kind === 2) { B[k] = 0.5; hole[k] = 1; }
    H[k] = Math.min(0, Math.max(-DEEP, y)); A[k] = crack;
  }
  // hairline cracks running out over the intact plates from the torn edge
  for (let n = 0; n < 7 + Math.floor(R * 4); n++) {
    let t = rnd() * Math.PI * 2, r = rim(t) * 0.95, x = Math.cos(t) * r, z = Math.sin(t) * r, dir = t + (rnd() - 0.5) * 0.8, w = 1.6;
    for (let len = 0.5 + rnd() * 1.1, s = 0; s < len && Math.abs(x) < h - 0.08 && Math.abs(z) < h - 0.08; s += 0.012) {
      dir += (rnd() - 0.5) * 0.35; x += Math.cos(dir) * 0.012; z += Math.sin(dir) * 0.012; w = 1.6 * (1 - s / len) + 0.5;
      const cu = (x + h) / px - 0.5, cv = (z + h) / px - 0.5;
      for (let dv = -2; dv <= 2; dv++) for (let du = -2; du <= 2; du++) {
        const iu = Math.round(cu) + du, iv = Math.round(cv) + dv, f = 1 - Math.sqrt((iu - cu) ** 2 + (iv - cv) ** 2) / w;
        if (f > 0 && iu >= 0 && iv >= 0 && iu < PX && iv < PX && !B[iv * PX + iu]) A[iv * PX + iu] = Math.max(A[iv * PX + iu], Math.min(1, f * 1.4));
      }
    }
  }
  const out = distance(hole, PX, px, 1), inn = distance(hole, PX, px, 0);
  for (let v = 0; v < PX; v++) for (let u = 0; u < PX; u++) {
    const k = v * PX + u, o = ((oy + v) * W + ox + u) * 4, sd = hole[k] ? inn[k] : -out[k];
    data[o] = Math.round((H[k] + DEEP) / DEEP * 255);
    data[o + 1] = Math.round(Math.min(1, Math.max(0, 0.5 + sd / 0.8)) * 255);
    data[o + 2] = Math.round(B[k] * 255);
    data[o + 3] = Math.round(A[k] * 255);
  }
  return { rim, rnd };
}

const vertexShader = /* glsl */`
  attribute vec4 tile; attribute vec3 info;
  varying vec3 vWorld; varying vec4 vTile; varying vec3 vInfo;
  #include <fog_pars_vertex>
  #include <clipping_planes_pars_vertex>
  void main(){
    vTile=tile; vInfo=info;
    vec4 world=modelMatrix*vec4(position,1.); vWorld=world.xyz;
    vec4 mvPosition=viewMatrix*world;
    #include <clipping_planes_vertex>
    gl_Position=projectionMatrix*mvPosition;
    #include <fog_vertex>
  }`;

const fragmentShader = /* glsl */`
  #define DEEP ${DEEP.toFixed(3)}
  #define PX ${PX.toFixed(1)}
  #define STEPS 26
  uniform sampler2D map; uniform vec2 atlas; uniform vec3 sun; uniform float exposure, ambient;
  varying vec3 vWorld; varying vec4 vTile; varying vec3 vInfo;
  #include <fog_pars_fragment>
  #include <clipping_planes_pars_fragment>
  float lod;
  float hash(vec2 p){vec3 v=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));v+=dot(v,v.yzx+33.33);return fract((v.x+v.y)*v.z);}
  float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
  vec4 T(vec2 xz){vec2 l=clamp((xz-vTile.xy)/vInfo.x,.004,.996);return textureLod(map,vTile.zw+l*atlas,lod);}
  float H(vec2 xz){return (T(xz).r-1.)*DEEP;}
  // A bar of one mat (yr: its height; ax: 1 runs along x). The bar sags where the hole opened
  // under it and some are snapped off over the hole. Returns the bar's normal, w = hit.
  vec4 bar(float yr,float ax,vec2 p0,vec2 dxz,float hitY,float seed,out vec2 at){
    const float S=.19,RB=.012;
    vec2 p=p0+dxz*(-yr); float sag=0.,open=0.;
    for(int k=0;k<2;k++){
      open=smoothstep(.48,.8,T(p).g);
      float c=mix(p.x,p.y,ax), id=floor(c/S+.5);
      sag=open*open*(.04+.14*hash(vec2(id,seed+ax)));
      p=p0+dxz*(sag-yr);
    }
    at=p;
    if(hitY>yr-sag-RB*.4)return vec4(0); // the ray met concrete before the bar
    float a=mix(p.y,p.x,ax), c=mix(p.x,p.y,ax)+.02*sin(a*2.3+seed*7.+ax*3.);
    float id=floor(c/S+.5), off=(c-id*S)/RB;
    if(abs(off)>1.)return vec4(0);
    if(hash(vec2(id+ax*31.,floor(a/.33)+seed))<.12+.4*open)return vec4(0); // snapped lengths, most over the hole
    float up=sqrt(1.-off*off);
    return vec4(ax>.5?vec3(0.,up,off):vec3(off,up,0.),1.);
  }
  float barShadow(vec2 hit,float hitY,vec3 L){
    float s=1.;
    for(int m=0;m<2;m++){
      float yr=m==0?-.075:-.099, ax=float(m==0);
      if(hitY>yr)continue;
      vec2 q=hit+L.xz/L.y*(yr-hitY); float c=mix(q.x,q.y,ax);
      float off=abs(c-floor(c/.19+.5)*.19);
      s*=mix(1.,.45,1.-smoothstep(.009,.016,off));
    }
    return s;
  }
  void main(){
    #include <clipping_planes_fragment>
    vec2 p0=vWorld.xz, luv=(p0-vTile.xy)/vInfo.x*PX;
    lod=max(0.,log2(max(length(dFdx(luv)),length(dFdy(luv)))));
    float seed=vInfo.z;
    vec4 t0=T(p0);
    float h0=(t0.r-1.)*DEEP;
    vec3 L=normalize(sun);
    vec4 outc;
    float rr=length(p0-vTile.xy-vInfo.x*.5)/vInfo.y;
    if(t0.b<.02 && h0>-.004){
      // intact plates round the break: hairline cracks, soot and powder
      float crack=t0.a;
      float soot=(1.-smoothstep(.85,1.45,rr))*(.4+.6*noise(p0*3.3+seed));
      float dust=(1.-smoothstep(.95,1.9,rr))*smoothstep(.3,.75,noise(p0*2.1-seed)+.25*noise(p0*17.));
      float grit=step(.965,hash(floor(p0*90.)))*(1.-smoothstep(.95,1.35,rr))*.6;
      vec3 c=mix(vec3(.012,.011,.01),vec3(.30,.29,.27),clamp(dust*.8+grit-crack,0.,1.));
      float a=max(crack*.92,max(soot*.45,max(dust*.3,grit*.5)));
      if(a<.01)discard;
      outc=vec4(c*exposure,a);
    }else{
      vec3 V=normalize(vWorld-cameraPosition);
      float vy=min(V.y,-.06); vec2 dxz=V.xz/(-vy);
      float yP=0.,hP=h0,hitY=h0; vec2 hit=p0;
      for(int i=1;i<=STEPS;i++){
        float y=-DEEP*float(i)/float(STEPS); vec2 p=p0+dxz*(-y); float h=H(p);
        if(y<=h){
          // bisect the crossing so the fracture walls come out clean, not as stacked steps
          float lo=yP, hi=y;
          for(int j=0;j<5;j++){float m=.5*(lo+hi); if(m<=H(p0+dxz*(-m)))hi=m; else lo=m;}
          hitY=.5*(lo+hi); hit=p0+dxz*(-hitY); break;
        }
        yP=y; hP=h;
      }
      const float e=.016;
      float hpx=H(hit+vec2(e,0.)), hnx=H(hit-vec2(e,0.)), hpz=H(hit+vec2(0.,e)), hnz=H(hit-vec2(0.,e));
      float hx=hpx-hnx, hz=hpz-hnz, curve=(hpx+hnx+hpz+hnz-4.*H(hit))/(e*e);
      vec3 n=normalize(vec3(-hx,2.*e,-hz));
      vec4 th=T(hit);
      float wall=smoothstep(.35,.8,1.-n.y);
      float plateEdge=wall*step(-.022,hitY)*(1.-th.b); // the torn edge of the plate (2 cm of steel)
      float depth=clamp(-hitY/.42,0.,1.);
      // concrete: grey with aggregate, scorched toward the hole; fracture faces rougher and paler
      vec2 q=mix(hit,vec2(hit.x+hit.y,hitY*1.6),wall); // fracture faces: grain runs across the face, not down it
      float agg=noise(q*38.+seed)*.6+noise(q*110.)*.4;
      float blot=noise(hit*2.7+seed*3.);
      vec3 alb=vec3(.27,.26,.245)*(.6+.55*agg)*(.7+.5*blot)*mix(1.,th.b*2.2-.6,step(.3,th.b)*(1.-wall));
      alb=mix(alb,vec3(.19,.18,.17)*(.6+.7*agg),wall);
      alb*=mix(1.,.35,(1.-smoothstep(.25,.9,rr))*(1.-wall));
      alb*=1.+(clamp(-curve*.012,0.,.9)-clamp(curve*.01,0.,.6))*(1.-wall); // chipped pale rims on the slab edges, grime in the creases
      alb=mix(alb,vec3(.21,.2,.19)*(.7+.6*noise(hit*24.)),step(-.2,-hitY)*(1.-wall)); // rubble bed
      alb=mix(alb,vec3(.11,.11,.12),plateEdge);
      alb*=1.-.75*th.a*(1.-wall); // fracture grooves
      // ambient occlusion from the heightfield round the hit, plus depth into the cavity
      float occ=0.;
      for(int k=0;k<4;k++){vec2 o=vec2(k==0?.07:k==1?-.07:0.,k==2?.07:k==3?-.07:0.);occ+=max(0.,H(hit+o)-hitY);}
      float ao=(1.-clamp(occ*3.2,0.,.75))*mix(1.,.16,depth*depth*.9+depth*.1);
      // sun shadow from the slabs and the bars
      vec3 nl=normalize(vec3(n.xz*mix(3.,1.,wall),n.y).xzy); // tilt exaggerated so the slabs read
      float lit=max(dot(nl,L),0.);
      if(lit>0.){
        for(int k=1;k<=6;k++){float s=.035*float(k); if(hitY+s>0.)break; if(H(hit+L.xz/L.y*s)>hitY+s+.004){lit*=.2;break;}}
        lit*=barShadow(hit,hitY,L);
      }
      vec3 col=alb*(ambient*ao+mix(1.5,.8,wall)*lit*mix(1.,ao,.5));
      // rebar: two mats under the plates, rusty and ribbed
      vec2 at; vec4 b=bar(-.075,1.,p0,dxz,hitY,seed,at);
      float bax=1.;
      if(b.w<.5){b=bar(-.099,0.,p0,dxz,hitY,seed,at);bax=0.;}
      if(b.w>.5){
        float along=mix(at.y,at.x,bax), pit=noise(at*45.);
        vec3 rust=mix(vec3(.36,.15,.06),vec3(.14,.07,.04),smoothstep(.35,.75,pit))*(.78+.32*step(.5,fract(along*26.)));
        float bd=clamp((-hitY-.06)/.35,0.,1.);
        float bl=max(dot(b.xyz,L),0.), spec=pow(max(dot(reflect(V,b.xyz),L),0.),18.)*.35;
        col=1.6*rust*(ambient*(.75+.25*b.y)+bl)+spec*vec3(.9,.7,.55);
        col*=mix(1.,.8,bd);
      }
      outc=vec4(col*exposure,1.);
    }
    gl_FragColor=outc;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

// addBrokenFloor(root, { sun }) → { dispose }. sun: the chamber's key light (its direction shades the slabs).
export function addBrokenFloor(root, { sun } = {}) {
  if (typeof document === 'undefined') return { dispose() {} };
  const rows = Math.ceil(BREAKS.length / COLS), W = COLS * PX, Hh = rows * PX, data = new Uint8Array(W * Hh * 4);
  for (let i = 0; i < W * Hh; i++) data[i * 4] = 255; // unused tiles: flat
  const pos = [], tile = [], info = [], index = [], chunks = [];
  BREAKS.forEach((b, i) => {
    const [x, z, R, seed] = b, M = tileSize(R), col = i % COLS, row = Math.floor(i / COLS);
    const { rim, rnd } = bake(data, W, col * PX, row * PX, b);
    const x0 = x - M / 2, z0 = z - M / 2, n = pos.length / 3;
    for (const [dx, dz] of [[0, 0], [M, 0], [M, M], [0, M]]) {
      pos.push(x0 + dx, Y, z0 + dz); tile.push(x0, z0, col / COLS, row / rows); info.push(M, R, seed % 97);
    }
    index.push(n, n + 3, n + 2, n, n + 2, n + 1);
    // flat chunks of slab and grit flung onto the plates round the torn edge
    for (let k = 0; k < Math.round(34 * R); k++) {
      const t = rnd() * Math.PI * 2, r = rim(t) * (1.02 + 0.55 * rnd() ** 1.6), s = 0.018 + 0.06 * rnd() ** 2.2;
      const g = new THREE.IcosahedronGeometry(1, 0);
      const p = g.attributes.position;
      for (let v = 0; v < p.count; v++) p.setXYZ(v, p.getX(v) * (0.75 + 0.5 * rnd()), Math.max(0, p.getY(v) + 0.35), p.getZ(v) * (0.75 + 0.5 * rnd()));
      g.scale(s, Math.min(0.022, s * (0.35 + 0.3 * rnd())), s * (0.6 + 0.6 * rnd())).rotateY(rnd() * 6.3).translate(x + Math.cos(t) * r, 0, z + Math.sin(t) * r);
      chunks.push(g);
    }
  });
  const map = new THREE.DataTexture(data, W, Hh, THREE.RGBAFormat);
  map.colorSpace = THREE.NoColorSpace;
  map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter; map.generateMipmaps = true;
  map.needsUpdate = true;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('tile', new THREE.Float32BufferAttribute(tile, 4));
  geometry.setAttribute('info', new THREE.Float32BufferAttribute(info, 3));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  const L = sun ? sun.position.clone().sub(sun.target.position).normalize() : new THREE.Vector3(-0.7, 0.6, -0.3).normalize();
  const material = new THREE.ShaderMaterial({
    vertexShader, fragmentShader, transparent: true, depthWrite: false, clipping: true, fog: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), map: { value: map }, atlas: { value: new THREE.Vector2(1 / COLS, 1 / rows) },
      sun: { value: L }, exposure: { value: 0.24 }, ambient: { value: 0.26 } },
  });
  const decal = new THREE.Mesh(geometry, material);
  decal.name = 'overload.brokenFloor';
  decal.renderOrder = 1;
  const merged = mergeGeometries(chunks);
  for (const g of chunks) g.dispose();
  merged.computeVertexNormals();
  const stone = new THREE.MeshStandardMaterial({ name: 'overload.rubble', color: 0x4d4a46, roughness: 1, flatShading: true });
  const rubble = new THREE.Mesh(merged, stone);
  rubble.name = 'overload.brokenFloor.rubble';
  rubble.receiveShadow = true;
  root.add(decal, rubble);
  return {
    dispose() { decal.removeFromParent(); rubble.removeFromParent(); geometry.dispose(); material.dispose(); map.dispose(); merged.dispose(); stone.dispose(); },
  };
}
