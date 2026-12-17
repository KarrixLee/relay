import { Euler, Quaternion, Vector3 } from 'three';
import { hostFrame, mapPose, mapVector } from './frames.js';
import { tryPlace } from './placement.js';

const DT = 1/120, G = 9.81, EPS = 1e-7;
const v = a => new Vector3(...a);
const clamp = (x,lo,hi) => Math.max(lo, Math.min(x,hi));
const dims = [0.3,0.9,0.3];
const xyz = ['x','y','z'];
const orientation = (yaw,pitch) => new Quaternion().setFromEuler(new Euler(pitch,yaw,0,'YXZ'));
const body = position => ({p:v(position), velocity:new Vector3(), grounded:false, q:new Quaternion()});
const pose = b => ({position:b.p.toArray(), quaternion:b.q.toArray()});
const describe = b => ({...pose(b),velocity:b.velocity.toArray(), grounded:b.grounded});
const distance = (p,h) => p.clone().sub(v(h.center)).dot(v(h.normal));

function fits(p,h,player) {
  const delta=p.clone().sub(v(h.center));
  const x=Math.abs(delta.dot(v(h.right))), y=Math.abs(delta.dot(v(h.up)));
  // Wall sills accept a short flat foot contact zone for walking.
  if(player && !h.normal[1]) return x<=.55 && y<=.50001 && (x/.68)**2+(y/.82)**2<=1;
  return ((x+.30)**2+((y+.30)/1.4)**2)<=1;
}

// Slab sweep against a Minkowski-expanded solid, excluding tangential contact.
function sweep(p,step,half,box) {
  let start=-Infinity, end=Infinity, axis;
  for(let i=0;i<3;i++){
    const key=xyz[i], d=step[key], lo=box.min[i]-half[i]-p[key], hi=box.max[i]+half[i]-p[key];
    if(Math.abs(d)<EPS){
      if(lo>=-EPS || hi<=EPS) return null;
      continue;
    }
    const a=(d>0?lo:hi)/d, b=(d>0?hi:lo)/d;
    if(a>start){start=a;axis=key;}
    end=Math.min(end,b);
    if(start>=end) return null;
  }
  return start>=-EPS && start<=1 ? {t:Math.max(0,start),axis} : null;
}

export function createSimulation(level) {
  const {spawn,pad,door,cell:seed}=level;
  const half=Array(3).fill(seed.size/2);
  const leafDepth=door.leafDepth ?? door.depth;
  const water=level.triggers.find(t=>t.kind==='hazard');
  const exit=level.triggers.find(t=>t.kind==='exit');
  const inside=(p,t)=>xyz.every((k,i)=>p[k]>=t.min[i]&&p[k]<=t.max[i]);
  let player,cell,yaw,pitch,held,tick,slots,events,sequence=0,revision=0;
  let powered,padDepth,doorFraction,won,support,solids;
  function respawn(){
    player=body(spawn.position); player.p.y+=dims[1]; player.grounded=true;
    yaw=spawn.yaw; pitch=0; player.q.copy(orientation(yaw,pitch));
    held=false;
  }
  function reset(){
    respawn(); cell=body(seed.position); slots=[null,null]; events=[];
    tick=support=padDepth=doorFraction=0; won=powered=false;
    return snapshot();
  }
  const eye=()=>player.p.clone().add(new Vector3(0,.72,0));
  const look=()=>new Vector3(0,0,-1).applyQuaternion(player.q);
  function event(kind,sourceId,p,slot) {
    events.push({tick,sequence:++sequence,kind,sourceId,position:p.toArray(),slot});
  }
  function snapshot(){
    return {tick,player:{...describe(player),yaw,pitch},eye:{position:eye().toArray(),quaternion:player.q.toArray()},
      cell:describe(cell),held,slots:slots.slice(),padDepth,powered,doorFraction,won,events:events.slice()};
  }
  function doorBoxes(){
    const [x,y,z]=door.position, a=door.width/2, b=leafDepth/2;
    const gap=a*doorFraction;
    return [
      {id:door.id+'.left', min:[x-gap-a,y,z-b], max:[x-gap,y+door.height,z+b]},
      {id:door.id+'.right',min:[x+gap,y,z-b], max:[x+gap+a,y+door.height,z+b]},
    ];
  }
  function fire(slot){
    if(held){event('blocked','player',eye(),slot);return;}
    const busy=slots.every(Boolean)&&slots.some(({host:h})=>[player,cell].some(b=>
      Math.abs(distance(b.p,h))<(b===player && h.normal[1] ? .9 : .3)-EPS && fits(b.p,h,b===player)));
    const h=!busy&&tryPlace(level,eye().toArray(),look().toArray(),slots[1-slot]?.host,
      [...doorBoxes(),{id:seed.id,min:cell.p.toArray().map(x=>x-half[0]),max:cell.p.toArray().map(x=>x+half[0])}]);
    if(!h){event('invalid','player',eye().addScaledVector(look(),1),slot);return;}
    slots[slot]={hostId:h.id,revision:++revision,host:h,pose:hostFrame(h)};
    event('fire',h.id,v(h.center),slot);
  }
  function move(b,extent) {
    const isPlayer=b===player;
    let step=b.velocity.clone().multiplyScalar(DT);
    step.y-=G*DT*DT/2; b.velocity.y-=G*DT; b.grounded=false;
    for(let pass=0;pass<6&&step.lengthSq()>1e-17;pass++){
      let hit={t:1}, opening=null;
      if(slots.every(Boolean)) {
        for(const a of slots){
          const h=a.host, d=distance(b.p,h), vn=step.dot(v(h.normal));
          if(d< -EPS || d>Math.abs(vn)+(h.normal[1]?extent[1]:extent[0])+EPS) continue;
          const end=b.p.clone().addScaledVector(step,vn<0?clamp(-d/vn,0,1):1);
          if(!fits(end,h,isPlayer)) {
            if(d>=(h.normal[1]?extent[1]:extent[0])-EPS || !fits(b.p,h,isPlayer)) continue;
            // Already straddling: stop at the rim instead of leaking through the host.
            const normal=v(h.normal);
            if(h.normal[1]){
              step.copy(normal).multiplyScalar(vn);
              b.velocity.projectOnVector(normal);
            } else {
              const right=v(h.right);
              step.addScaledVector(right,-step.dot(right));
              b.velocity.addScaledVector(right,-b.velocity.dot(right));
              if(!fits(b.p.clone().add(step),h,isPlayer)){
                b.velocity.y=step.y=0;
              }
            }
          }
          opening=a;
          if(vn<0&&d+vn<=0) hit={t:Math.max(0,-d/vn),portal:a};
          break;
        }
      }
      for(const box of solids){
        if(opening?.host.solid===box.id) continue;
        const h=sweep(b.p,step,extent,box);
        if(h&&h.t<=hit.t) hit=h;
      }
      b.p.addScaledVector(step,hit.t); step.multiplyScalar(1-hit.t);
      if(hit.portal){
        const a=hit.portal,other=slots[0]===a?1:0,c=slots[other];
        const mapped=mapPose(a.pose,c.pose,pose(b));
        b.p.fromArray(mapped.position).addScaledVector(v(c.host.normal),.001);
        if(!c.host.normal[1]) {
          const span=1.4-extent[1];
          b.p.y=clamp(b.p.y,c.host.center[1]-span,c.host.center[1]+span);
        }
        b.q.fromArray(mapped.quaternion);
        b.velocity.fromArray(mapVector(a.pose,c.pose,b.velocity.toArray()));
        step.fromArray(mapVector(a.pose,c.pose,step.toArray()));
        if(isPlayer){
          const dir=look();
          if(Math.hypot(dir.x,dir.z)>1e-5) yaw=Math.atan2(-dir.x,-dir.z);
          pitch=Math.asin(clamp(dir.y,-.9999,.9999));
          b.q.copy(orientation(yaw,pitch));
        }
        event('transfer',isPlayer?'player':seed.id,b.p,other);
      }else if(hit.axis){
        if(hit.axis==='y'&&b.velocity.y<0) b.grounded=true;
        b.velocity[hit.axis]=step[hit.axis]=0;
      }else break;
    }
  }
  function use(){
    if(held){held=false;cell.velocity.set(0,0,0);event('drop',seed.id,cell.p);return;}
    const delta=cell.p.clone().sub(eye()), ray=look();
    if(delta.length()>2.5 || ray.dot(delta)<=0 || delta.clone().cross(ray).length()>.52 ||
       solids.some(s=>sweep(eye(),delta,[0,0,0],s))) return;
    held=true;event('pickup',seed.id,cell.p);
  }
  function carry(){
    const start=eye(), step=look().multiplyScalar(1.4);
    let a=null;
    if(slots.every(Boolean)) a=slots.find(({host:h})=>{
      const d=distance(start,h),s=step.dot(v(h.normal));
      return d>=0&&s<0&&d+s<=0&&fits(start.clone().addScaledVector(step,-d/s),h,false);
    });
    let t=1;
    for(const box of solids){
      if(box.id===a?.host.solid) continue;
      const h=sweep(start,step,half,box);
      if(h)t=Math.min(t,h.t);
    }
    cell.p.copy(start).addScaledVector(step,t);
    cell.q.copy(player.q); cell.grounded=false; cell.velocity.set(0,0,0);
    if(a&&distance(cell.p,a.host)<0){
      const c=slots[slots[0]===a?1:0];
      const mapped=mapPose(a.pose,c.pose,pose(cell));
      cell.p.fromArray(mapped.position);cell.q.fromArray(mapped.quaternion);
    }
  }
  function step(input={}){
    if(input.resetPressed) return reset();
    events=[]; if(won)return snapshot();
    tick++;
    solids=[...level.solids,...doorBoxes()];
    yaw+=input.yawDelta||0; pitch=clamp(pitch+(input.pitchDelta||0),-1.56,1.56);
    player.q.copy(orientation(yaw,pitch));
    if(input.fireSlot===0||input.fireSlot===1) fire(input.fireSlot);
    if(input.usePressed)use();
    const wish=new Vector3(input.moveX||0,0,-(input.moveZ||0)).clampLength(0,1)
      .applyAxisAngle(new Vector3(0,1,0),yaw).multiplyScalar(5);
    const horizontal=player.velocity.clone().setY(0);
    if(player.grounded||wish.lengthSq()>0) player.velocity.add(wish.sub(horizontal).clampLength(0,(player.grounded?32:8)*DT));
    if(player.grounded&&input.jumpPressed)player.velocity.y=5;
    move(player,dims);
    if(held) carry();
    else if(support===0) move(cell,half);
    // A supported cell rides the moving plate until lifted. Its bottom can
    // sit below the adjacent deck without the deck collider ejecting it.
    if(inside(player.p,water)||player.p.y< -3){
      if(held)cell=body(seed.position);
      respawn();event('fall','player',player.p);
    }
    if(inside(cell.p,water)||cell.p.y< -3){
      cell=body(seed.position);held=false;event('lost',seed.id,cell.p);
    }
    const onPad=!held&&cell.grounded&&Math.abs(cell.p.y+(support?padDepth:0)-pad.position[1]-half[1])<.01&&
      Math.hypot(cell.p.x-pad.position[0],cell.p.z-pad.position[2])<=pad.radius;
    support=onPad?support+1:0;
    if(powered!==(support>=12)){
      powered=!powered;event(powered?'powered':'unpowered',pad.id,v(pad.position));
    }
    padDepth=clamp(padDepth+(powered?1:-1)*DT*.3,0,.04);
    if(onPad)cell.p.y=pad.position[1]+half[1]-padDepth;
    const blocked=[player,cell].some(b=>Math.abs(b.p.x-door.position[0])<door.width/2+.31&&
      Math.abs(b.p.z-door.position[2])<leafDepth/2+.31);
    if(powered||!blocked)doorFraction=clamp(doorFraction+(powered?1:-1)*DT*1.5,0,1);
    if(inside(player.p,exit)){won=true;event('won',exit.id,player.p);}
    return snapshot();
  }
  reset();
  return {reset,snapshot,step};
}
