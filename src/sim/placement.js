// Placement uses authoritative solid boxes and rectangular, explicitly marked hosts.
const EPS = 1e-7;
const add = (a,b) => a.map((v,i) => v+b[i]);
const sub = (a,b) => a.map((v,i) => v-b[i]);
const mul = (a,s) => a.map(v => v*s);
const dot = (a,b) => a.reduce((s,v,i) => s+v*b[i],0);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = a => { const n=Math.hypot(...a); return n>EPS ? mul(a,1/n) : null; };
const axes = [[1,0,0],[0,1,0],[0,0,1]];

function rayBox(o,d,box) {
  let enter=-Infinity, exit=Infinity, normal=null;
  for(let i=0;i<3;i++) {
    if(Math.abs(d[i])<EPS) {
      if(o[i]<box.min[i]-EPS || o[i]>box.max[i]+EPS) return null;
      continue;
    }
    let a=(box.min[i]-o[i])/d[i], b=(box.max[i]-o[i])/d[i];
    const n=axes[i].map(x=>d[i]>0 ? -x||0 : x);
    if(a>b) [a,b]=[b,a];
    if(a>enter) { enter=a; normal=n; }
    exit=Math.min(exit,b);
    if(enter>exit+EPS) return null;
  }
  if(exit<0 || enter< -EPS || !normal) return null;
  return { t:Math.max(0,enter), normal };
}

// Separating axes for an oriented rectangular clearance volume and a world box.
function overlapsBox(center,basis,half,box) {
  const bc=mul(add(box.min,box.max),0.5), bh=mul(sub(box.max,box.min),0.5);
  const delta=sub(bc,center);
  for(const axis of [...axes,...basis,...basis.flatMap(a=>axes.map(b=>cross(a,b)))]) {
    if(dot(axis,axis)<EPS*EPS) continue;
    const ra=basis.reduce((s,b,i)=>s+half[i]*Math.abs(dot(axis,b)),0);
    const rb=axes.reduce((s,b,i)=>s+bh[i]*Math.abs(dot(axis,b)),0);
    if(Math.abs(dot(delta,axis))>=ra+rb-EPS) return false;
  }
  return true;
}

// Ellipses are bounded by a circumscribed polygon for conservative overlap checks.
function rim(h) {
  const count=48, scale=1/Math.cos(Math.PI/count);
  return Array.from({length:count},(_,i)=>{
    const a=2*Math.PI*(i+0.5)/count;
    return add(h.center,add(mul(h.right,scale*Math.cos(a)),mul(h.up,1.4*scale*Math.sin(a))));
  });
}
function openingsOverlap(a,b) {
  const ar=rim(a), br=rim(b);
  const aa=[a.right,a.up,a.normal], bb=[b.right,b.up,b.normal];
  // Thin prisms include a small rim margin at perpendicular corners.
  const test=[...aa,...bb,...aa.flatMap(x=>bb.map(y=>cross(x,y))),
    ...ar.map((p,i)=>cross(a.normal,sub(ar[(i+1)%ar.length],p))),
    ...br.map((p,i)=>cross(b.normal,sub(br[(i+1)%br.length],p)))];
  for(const axis of test) {
    if(dot(axis,axis)<EPS*EPS) continue;
    const padA=0.002*Math.abs(dot(axis,a.normal)), padB=0.002*Math.abs(dot(axis,b.normal));
    const ap=ar.map(p=>dot(p,axis)), bp=br.map(p=>dot(p,axis));
    if(Math.max(...ap)+padA < Math.min(...bp)-padB-EPS ||
       Math.max(...bp)+padB < Math.min(...ap)-padA-EPS) return false;
  }
  return true;
}

// First opaque hit along a ray: solids (glass included) and extra blockers. On equal
// distance a blocker wins. Returns {point, normal, solid} or null.
export function raycast(level,origin,direction,blockers=[]) {
  const d=unit(direction);
  if(!d) return null;
  let hit=null;
  for(const solid of [...level.solids,...blockers]) {
    if(solid.surface==='grate') continue; // shots pass grates to the panel beneath
    const h=rayBox(origin,d,solid);
    if(h && (!hit || h.t<hit.t-EPS || (Math.abs(h.t-hit.t)<EPS && blockers.includes(solid))))
      hit={...h,solid};
  }
  return hit && {point:add(origin,mul(d,hit.t)),normal:hit.normal,solid:hit.solid};
}

// Near-miss forgiveness: a shot this close to a panel (on the panel's own plane) still opens on it.
// Grows with range so small angular misses far away are forgiven too.
export const AIM_ASSIST = { base: 0.3, perMetre: 0.03 };

export function tryPlace(level,origin,direction,occupied=null,blockers=[]) {
  const d=unit(direction);
  const hit=d && raycast(level,origin,d,blockers);
  if(!hit) return null;
  const point=hit.point, range=Math.hypot(...sub(point,origin));
  // Hosts on the hit plane: the hit solid's own, or a coplanar panel beside it (a near miss on the wall).
  const hosts=level.hosts.filter(h=>dot(h.normal,hit.normal)>1-EPS &&
    Math.abs(dot(sub(point,h.center),h.normal))<(h.solid===hit.solid.id?1e-5:0.02));
  let best=null;
  for(const host of hosts){
    const r=placeOn(level,host,hit,point,d,range,occupied,blockers);
    if(r&&(!best||r.miss<best.miss)) best=r;
  }
  return best&&best.result;
}

function placeOn(level,host,hit,point,d,range,occupied,blockers) {
  if(host.moving || (host.solid===hit.solid.id&&hit.solid.moving) || dot(d,host.normal)>=-EPS) return null;
  const n=host.normal;
  let up;
  if(Math.abs(n[1])<EPS) up=[0,1,0];
  else if(Math.abs(n[1])>1-EPS) {
    up=unit(sub(d,mul(n,dot(d,n)))) || host.up;
  } else return null;
  const right=unit(cross(up,n));
  up=unit(cross(n,right));
  // Rectangular panel support projected onto the shot's ellipse axes.
  const delta=sub(point,host.center);
  const x=dot(delta,host.right), y=dot(delta,host.up);
  const extent = axis => Math.hypot(dot(axis,right),1.4*dot(axis,up));
  const mx=host.width/2-extent(host.right), my=host.height/2-extent(host.up);
  if(mx< -EPS || my< -EPS) return null;
  const cx=Math.max(-Math.max(0,mx),Math.min(Math.max(0,mx),x));
  const cy=Math.max(-Math.max(0,my),Math.min(Math.max(0,my),y));
  // A level gaze at 1.62 m lands 22 cm above a wall aperture's center; plus the near-miss allowance.
  const snap = (Math.abs(n[1]) < EPS ? 0.24 : 0.20) + AIM_ASSIST.base + AIM_ASSIST.perMetre*range;
  const miss=Math.hypot(cx-x,cy-y);
  if(miss>snap+EPS) return null;
  const center=add(host.center,add(mul(host.right,cx),mul(host.up,cy)));
  const result={...host,center,right,up,normal:n};
  if(occupied && openingsOverlap(result,occupied)) return null;
  // Conservative front corridor for a body exiting the portal.
  const depth=1.8;
  const clearCenter=add(center,mul(n,depth/2+0.002));
  // A recessed grate only carries gel. Its ellipse must fit, but no body exits here.
  if(!host.grated) for(const box of [...level.solids,...blockers]) {
    if(box.id===host.solid && !blockers.includes(box)) continue;
    if(box.movable||box.surface==='grate') continue; // the cell and grates never close an opening's corridor
    if(overlapsBox(clearCenter,[right,up,n],[1,1.4,depth/2],box)) return null;
  }
  // A snapped opening must still be in view: nothing between the eye and its centre.
  if(miss>EPS){
    const o=sub(point,mul(d,range)), to=sub(center,o), len=Math.hypot(...to), dir=mul(to,1/len);
    for(const box of [...level.solids,...blockers]){
      if(box.id===host.solid||box.surface==='grate') continue;
      const h=rayBox(o,dir,box);
      if(h&&h.t<len-0.02) return null;
    }
  }
  return {result,miss};
}
