import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { hostFrame, mapPose, mapVector } from './frames.js';
import { raycast, tryPlace } from './placement.js';
import { LIFT, cabBoxes, doorway, liftPose } from './lift.js';

// Tuning lives in docs/physics.md. Keep the two in step.
const DT = 1/120, EPS = 1e-7;
const G = 15, JUMP = 5.4, RUN = 5, GROUND_ACCEL = 32, AIR_ACCEL = 4, LAND_SPEED = 2;
// Free cube: Coulomb ground friction, restrained bounce above a threshold, light air drag.
const FRICTION = 0.8, RESTITUTION = 0.2, BOUNCE_SPEED = 1, IMPACT_SPEED = 1, AIR_DRAG = 0.1, SETTLE_RATE = 8;
// Held cube: spring-damper toward the hold point, a = w^2(target-x) - 2*zeta*w*v, clamped.
const HOLD = { distance: 1.5, near: 0.6, omega: 2*Math.PI*5, zeta: 0.9, accel: 150, turn: 18, release: 6,
  trapDistance: 1, trapTime: 0.25, grace: 0.35 };
// Dispenser state durations (s). RELEASING ends when the cube clears the hatch or after `releasing`.
const PHASE = { destroying: 0.55, preparing: 0.55, dispensing: 0.65, open: 0.15, releasing: 0.6, cooldown: 0.6 };
// Tube geometry above the hatch plane (src/chamber/dispenser.js): the clamp cradle holds the cell
// bottom 4.61 m up; the closed slats top out at +0.043. The cell drops once the slats clear 0.72 m.
const CRADLE = 4.61, SLATS = 0.05, DROP_AT = 0.8;

const v = a => new Vector3(...a);
const clamp = (x,lo,hi) => Math.max(lo, Math.min(x,hi));
const dims = [0.3,0.9,0.3];
const xyz = ['x','y','z'];
const orientation = (yaw,pitch) => new Quaternion().setFromEuler(new Euler(pitch,yaw,0,'YXZ'));
const body = position => ({p:v(position), velocity:new Vector3(), grounded:false, q:new Quaternion()});
const pose = b => ({position:b.p.toArray(), quaternion:b.q.toArray()});
const describe = b => ({...pose(b),velocity:b.velocity.toArray(), grounded:b.grounded});
const distance = (p,h) => p.clone().sub(v(h.center)).dot(v(h.normal));
const normalExtent = (half,h) => Math.abs(h.normal[0])*half[0]+Math.abs(h.normal[1])*half[1]+Math.abs(h.normal[2])*half[2];
const overlaps = (p,h,box) => xyz.every((k,i)=>p[k]-h[i]<box.max[i]-1e-6 && p[k]+h[i]>box.min[i]+1e-6);
const wrap = a => Math.atan2(Math.sin(a),Math.cos(a));

// World AABB half extents of an oriented box: h_i = sum_j |R_ij| e_j. Every solid is an
// axis-aligned box, so this AABB touches a face exactly at the box's extreme vertex.
function halfExtents(q,e) {
  const m=new Matrix4().makeRotationFromQuaternion(q).elements;
  return [0,1,2].map(i=>Math.abs(m[i])*e[0]+Math.abs(m[4+i])*e[1]+Math.abs(m[8+i])*e[2]);
}
// Nearest orientation with a face (of the cube) pointing straight down.
function faceDown(q) {
  const m=new Matrix4().makeRotationFromQuaternion(q).elements;
  let j=0;
  for(let k=1;k<3;k++) if(Math.abs(m[4*k+1])>Math.abs(m[4*j+1])) j=k;
  const axis=new Vector3(m[4*j],m[4*j+1],m[4*j+2]);
  if(axis.y<0) axis.negate();
  return new Quaternion().setFromUnitVectors(axis,new Vector3(0,1,0)).multiply(q);
}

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

// options.arrival: run the lifts (docs/physics.md "Lifts"). Off by default, so fixtures start
// on the deck at spawn with every lift idle and its cab floor a static solid.
export function createSimulation(level, options={}) {
  const {pad,door,cell:seed,button}=level;
  const lifts=options.arrival&&level.lifts?level.lifts:null;
  // With lifts running the player starts (and recovers) in the arrival cab.
  const spawn=lifts?{...level.spawn,position:[...lifts.arrival.floor]}:level.spawn;
  const fixed=lifts?level.solids.filter(s=>s.id!==lifts.arrival.solid&&s.id!==lifts.exit.solid):level.solids;
  // The cell's side windows stand 6.6 mm proud of its 0.6 m shell (src/chamber/props.js).
  const local=[seed.size*.511,seed.size/2,seed.size*.511];
  const cellHalf=q=>halfExtents(q,local);
  const hatch=level.dispenser, tube=level.solids.find(s=>s.id==='dispenser.tube');
  const leafDepth=door.leafDepth ?? door.depth;
  const water=level.triggers.find(t=>t.kind==='hazard');
  const exit=level.triggers.find(t=>t.kind==='exit');
  const inside=(p,t)=>xyz.every((k,i)=>p[k]>=t.min[i]&&p[k]<=t.max[i]);
  // Room bounds: every solid's extent. A free cube outside them (or below y -3) is lost.
  const bounds={min:[0,1,2].map(i=>Math.min(...level.solids.map(s=>s.min[i]))),
    max:[0,1,2].map(i=>Math.max(...level.solids.map(s=>s.max[i])))};
  bounds.min[1]=Math.max(bounds.min[1],-3);
  let player,cell,yaw,pitch,held,heldThrough,yawOffset,trapped,tick,slots,events,sequence=0,revision=0;
  let powered,padDepth,doorFraction,won,support,solids,dispenser,entered,releasedAt,cabs,replay=false;
  function respawn(){
    player=body(spawn.position); player.p.y+=dims[1]; player.grounded=true;
    yaw=spawn.yaw; pitch=0; player.q.copy(orientation(yaw,pitch));
  }
  function reset(){
    respawn(); held=false; heldThrough=null;
    cell={...body(seed.position),phase:'free'}; slots=[null,null]; events=[];
    tick=support=padDepth=doorFraction=0; won=powered=false;
    dispenser={state:'ready',elapsed:0,hatch:0,blocked:false}; entered=0;
    // The first arrival plays in full; a reset replays its last metre and the stop.
    cabs={arrival:{phase:lifts?'arriving':'idle',t:replay?LIFT.resetFrom:0},exit:{phase:lifts?'open':'idle',t:0}};
    replay=true;
    solids=[...fixed,...doorBoxes(),...liftBoxes()];
    ride();
    return snapshot();
  }
  const eye=()=>player.p.clone().add(new Vector3(0,.72,0));
  const look=()=>new Vector3(0,0,-1).applyQuaternion(player.q);
  function event(kind,sourceId,p,extra={}) {
    events.push({tick,sequence:++sequence,kind,sourceId,position:p.toArray?p.toArray():[...p],...extra});
  }
  function snapshot(){
    return {tick,player:{...describe(player),yaw,pitch},eye:{position:eye().toArray(),quaternion:player.q.toArray()},
      cell:cell&&{...describe(cell),phase:cell.phase},held,slots:slots.slice(),padDepth,powered,doorFraction,won,
      dispenser:{...dispenser},lifts:{arrival:liftState('arrival'),exit:liftState('exit')},events:events.slice()};
  }
  function liftState(id){
    const {phase,t}=cabs[id], {offset,doors}=liftPose(phase,t);
    return {phase,t,doors,offset};
  }
  function liftBoxes(){
    if(!lifts) return [];
    return ['arrival','exit'].flatMap(id=>{const p=liftPose(cabs[id].phase,cabs[id].t);return cabBoxes(lifts[id],p.offset,p.doors);});
  }
  // The cab carrying the player, if any: arriving, or the exit cab from closing on.
  function carrier(){
    if(!lifts) return null;
    if(cabs.arrival.phase==='arriving') return 'arrival';
    return ['closing','departing','gone'].includes(cabs.exit.phase)?'exit':null;
  }
  // A carried player stands on the cab floor and moves with it (input is locked meanwhile).
  function ride(){
    const id=carrier();
    if(!id) return false;
    player.p.y=lifts[id].floor[1]+liftPose(cabs[id].phase,cabs[id].t).offset+dims[1];
    player.velocity.set(0,0,0); player.grounded=true;
    return true;
  }
  function setLift(id,phase){
    cabs[id].phase=phase; cabs[id].t=0;
    event('lift',lifts[id].id,lifts[id].floor,{phase});
  }
  function stepLifts(){
    if(!lifts) return;
    const a=cabs.arrival, e=cabs.exit;
    if(a.phase==='arriving'&&(a.t+=DT)>=LIFT.arrive-1e-9){
      // Hand over standing exactly on the rest floor: the bounce can leave the feet a hair low,
      // and the sweep ignores a solid the body already overlaps.
      setLift('arrival','open'); player.p.y=lifts.arrival.floor[1]+dims[1];
    }
    if(e.phase==='open'){
      // Close only after the win, and never on a body standing in the doorway.
      const gap=doorway(lifts.exit,dims[0]);
      const clear=[player,cell].every(b=>!b||!inside(b.p,gap));
      if(won&&clear&&player.grounded) setLift('exit','closing');
    }else if(e.phase==='closing'){ if((e.t+=DT)>=LIFT.close+LIFT.hold-1e-9) setLift('exit','departing'); }
    else if(e.phase==='departing'){ if((e.t+=DT)>=LIFT.descend-1e-9) setLift('exit','gone'); }
  }
  function doorBoxes(){
    const [x,y,z]=door.position, a=door.width/2, b=leafDepth/2;
    const gap=a*doorFraction;
    return [
      {id:door.id+'.left', min:[x-gap-a,y,z-b], max:[x-gap,y+door.height,z+b]},
      {id:door.id+'.right',min:[x+gap,y,z-b], max:[x+gap+a,y+door.height,z+b]},
    ];
  }
  // Shot-only blockers: door leaves and the free cell.
  function blockers(){
    if(cell?.phase!=='free') return doorBoxes();
    const h=cellHalf(cell.q), p=cell.p.toArray();
    return [...doorBoxes(),{id:seed.id,movable:true,min:p.map((x,i)=>x-h[i]),max:p.map((x,i)=>x+h[i])}];
  }
  function fire(slot){
    const o=eye(), d=look();
    const shot=(result,p,normal,extra={})=>
      event('shot','player',p,{slot,origin:o.toArray(),normal,result,...extra});
    if(held){event('blocked','player',o,{slot});shot('blocked',o,null);return;}
    const hit=raycast(level,o.toArray(),d.toArray(),blockers());
    const point=hit?hit.point:o.clone().addScaledVector(d,50).toArray(), normal=hit?[...hit.normal]:null;
    const bodies=cell?.phase==='free'?[player,cell]:[player];
    const busy=slots.every(Boolean)&&slots.some(({host:h})=>bodies.some(b=>{
      const half=b===player?dims:cellHalf(b.q);
      return Math.abs(distance(b.p,h))<normalExtent(half,h)-EPS && fits(b.p,h,b===player);
    }));
    const h=!busy&&tryPlace(level,o.toArray(),d.toArray(),slots[1-slot]?.host,blockers());
    if(!h){event('invalid','player',point,{slot,normal});shot('rejected',point,normal);return;}
    const replaced=!!slots[slot];
    slots[slot]={hostId:h.id,revision:++revision,host:h,pose:hostFrame(h)};
    event('fire',h.id,h.center,{slot,normal:[...h.normal]});
    shot('placed',point,normal,{center:[...h.center],...(replaced&&{replaced:true})});
  }
  const mapPoint=(i,p)=>v(mapPose(slots[i].pose,slots[1-i].pose,{position:p.toArray(),quaternion:[0,0,0,1]}).position);
  function move(b) {
    const isPlayer=b===player, free=!isPlayer&&!held;
    let extent=isPlayer?dims:cellHalf(b.q);
    let step=b.velocity.clone().multiplyScalar(DT);
    if(isPlayer||free){step.y-=G*DT*DT/2; b.velocity.y-=G*DT;}
    b.grounded=false;
    // A cell inside the tube column ignores the tube until its top is below the base.
    const skip=!isPlayer&&tube&&inColumn(b,extent)?tube.id:null;
    for(let pass=0;pass<6&&step.lengthSq()>1e-17;pass++){
      let hit={t:1}, opening=null;
      if(slots.every(Boolean)) {
        for(const a of slots){
          const h=a.host, d=distance(b.p,h), vn=step.dot(v(h.normal));
          const depth=normalExtent(extent,h);
          if(d< -EPS || d>Math.abs(vn)+depth+EPS) continue;
          const end=b.p.clone().addScaledVector(step,vn<0?clamp(-d/vn,0,1):1);
          if(!fits(end,h,isPlayer)) {
            if(d>=depth-EPS || !fits(b.p,h,isPlayer)) continue;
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
                // A released cell straddling the sill used to hover here indefinitely.
                // Slide its remaining fall out over the lip, then resume free fall.
                // Keep inward travel intact when it would cross the plane this tick.
                if(free && step.y<0 && d+vn>0){
                  const clear=depth-d;
                  step.addScaledVector(normal,Math.max(0,Math.min(-step.y,clear)-vn));
                  step.y=0;
                  if(vn<0)b.velocity.addScaledVector(normal,-b.velocity.dot(normal));
                } else b.velocity.y=step.y=0;
              }
            }
          }
          opening=a;
          if(vn<0&&d+vn<=0) hit={t:Math.max(0,-d/vn),portal:a};
          break;
        }
      }
      for(const box of solids){
        if(opening?.host.solid===box.id||box.id===skip) continue;
        const h=sweep(b.p,step,extent,box);
        if(h&&h.t<=hit.t) hit=h;
      }
      b.p.addScaledVector(step,hit.t); step.multiplyScalar(1-hit.t);
      if(hit.portal){
        const i=slots.indexOf(hit.portal), o=1-i, a=slots[i], c=slots[o];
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
        } else extent=cellHalf(b.q);
        event('transfer',isPlayer?'player':seed.id,b.p,{slot:o});
        // Track which opening the player sees a held cube through.
        if(held){
          const [from,to]=isPlayer?[i,o]:[o,i];
          if(heldThrough===null) heldThrough=to;
          else if(heldThrough===from) heldThrough=null;
          else release();
        }
      }else if(hit.axis){
        const vn=b.velocity[hit.axis];
        if(hit.axis==='y'&&vn<0) b.grounded=true;
        if(isPlayer){
          if(hit.axis==='y'&&vn< -LAND_SPEED)
            event('land','player',b.p.clone().setY(b.p.y-dims[1]),{speed:-vn});
        }else if(free&&Math.abs(vn)>IMPACT_SPEED) event('cellImpact',seed.id,b.p,{speed:Math.abs(vn)});
        b.velocity[hit.axis]=free&&Math.abs(vn)>BOUNCE_SPEED?-RESTITUTION*vn:0;
        step[hit.axis]=0;
      }else break;
    }
    if(!free) return;
    if(b.grounded){
      const speed=Math.hypot(b.velocity.x,b.velocity.z), k=speed>0?Math.max(0,speed-FRICTION*G*DT)/speed:0;
      b.velocity.x*=k; b.velocity.z*=k;
      orient(b,faceDown(b.q),SETTLE_RATE*DT,true);
    } else b.velocity.multiplyScalar(1-AIR_DRAG*DT);
  }
  // Rotate toward a target by at most `angle`, rejecting any pose that would overlap a solid.
  function orient(b,target,angle,keepBottom){
    angle=Math.min(angle,b.q.angleTo(target));
    if(angle<1e-9) return;
    const before=cellHalf(b.q), q=b.q.clone().rotateTowards(target,angle), h=cellHalf(q), p=b.p.clone();
    if(keepBottom) p.y+=h[1]-before[1];
    if(solids.some(box=>overlaps(p,h,box))) return;
    b.q.copy(q); b.p.copy(p);
  }
  function release(){
    held=false; heldThrough=null;
    cell.velocity.clampLength(0,HOLD.release);
    event('drop',seed.id,cell.p);
  }
  function sightBlocked(from,to){
    const d=to.clone().sub(from);
    return solids.some(s=>sweep(from,d,[0,0,0],s));
  }
  function pressButton(){
    if(!button) return false;
    const cap=v(button.position), e=eye(), delta=cap.clone().sub(e), ray=look();
    if(delta.length()>button.reach || ray.dot(delta)<=0 || delta.clone().cross(ray).length()>.35 ||
       sightBlocked(e,cap)) return false;
    const accepted=dispenser.state==='ready';
    event('button','button',cap,{accepted});
    if(accepted) trigger('replace');
    return true;
  }
  function use(){
    if(pressButton()) return;
    if(held){release();return;}
    if(cell?.phase!=='free') return;
    const delta=cell.p.clone().sub(eye()), ray=look();
    if(delta.length()>2.5 || ray.dot(delta)<=0 || delta.clone().cross(ray).length()>.52 ||
       sightBlocked(eye(),cell.p)) return;
    // Leave the recessed plate: the sweep ignores solids a body already overlaps.
    if(support) cell.p.y+=padDepth;
    held=true; heldThrough=null; trapped=-HOLD.grace; support=0; cell.grounded=false;
    // Keep whichever face is nearest the player: the cell looks the same every quarter turn.
    const f=new Vector3(0,0,-1).applyQuaternion(cell.q), r=new Vector3(1,0,0).applyQuaternion(cell.q);
    const heading=Math.abs(f.y)<.7?Math.atan2(-f.x,-f.z):Math.atan2(-r.z,r.x);
    yawOffset=Math.round(wrap(heading-yaw)/(Math.PI/2))*Math.PI/2;
    event('pickup',seed.id,cell.p);
  }
  // Hold point in the space the cube occupies, pulled in ahead of obstacles. null = sight lost.
  function holdTarget(){
    const e=eye(), dir=look(), r=Math.max(...cellHalf(cell.q)), ext=[r,r,r];
    let link=null;
    if(slots.every(Boolean)) slots.forEach((a,i)=>{
      const h=a.host, d=distance(e,h), s=dir.dot(v(h.normal));
      if(d<0||s>=0) return;
      const len=-d/s;
      if(len<=HOLD.distance+1&&(!link||len<link.len)&&fits(e.clone().addScaledVector(dir,len),h,false)) link={i,len};
    });
    if(heldThrough!==null&&link?.i!==heldThrough) return null;
    // A start already overlapping a solid counts as blocked at once.
    const clear=(p,d,skip)=>solids.reduce((t,box)=>box.id===skip?t:
      Math.min(t,overlaps(p,ext,box)?0:sweep(p,d,ext,box)?.t??1),1);
    const near=link&&link.len<HOLD.distance, first=near?link.len:HOLD.distance;
    const t=clear(e,dir.clone().multiplyScalar(first),near?slots[link.i].host.solid:null);
    let target=e.clone().addScaledVector(dir,t<1?Math.max(first*t,HOLD.near):first);
    if(near&&t===1){
      const a=slots[link.i], c=slots[1-link.i];
      const d2=v(mapVector(a.pose,c.pose,dir.toArray())).multiplyScalar(HOLD.distance-first);
      target=mapPoint(link.i,target);
      target.addScaledVector(d2,clear(target,d2,c.host.solid));
      if(heldThrough===null) target=mapPoint(1-link.i,target);
    }else if(heldThrough!==null) target=mapPoint(heldThrough,target);
    return target;
  }
  function carry(){
    const target=holdTarget();
    if(!target||(heldThrough===null&&sightBlocked(eye(),cell.p))){release();return;}
    let qd=orientation(yaw+yawOffset,0);
    if(heldThrough!==null) qd=new Quaternion().fromArray(mapPose(slots[heldThrough].pose,slots[1-heldThrough].pose,
      {position:[0,0,0],quaternion:qd.toArray()}).quaternion);
    orient(cell,qd,cell.q.angleTo(qd)*(1-Math.exp(-HOLD.turn*DT)),false);
    const w=HOLD.omega;
    const accel=target.clone().sub(cell.p).multiplyScalar(w*w).addScaledVector(cell.velocity,-2*HOLD.zeta*w)
      .clampLength(0,HOLD.accel);
    cell.velocity.addScaledVector(accel,DT);
    move(cell);
    if(!held) return;
    const now=holdTarget();
    trapped=now&&cell.p.distanceTo(now)<=HOLD.trapDistance?0:trapped+DT;
    if(trapped>HOLD.trapTime) release();
  }
  function setState(state){
    Object.assign(dispenser,{state,elapsed:0,blocked:false}); entered=tick;
    event('dispenser','dispenser',hatch.position,{state});
  }
  // A cube must go (water, lost, replacement). Its body is removed at once.
  function trigger(reason){
    const had=!!cell;
    if(cell){
      if(held){held=false;heldThrough=null;}
      event('dissolve',seed.id,cell.p,{quaternion:cell.q.toArray(),reason});
      if(reason!=='replace') event('lost',seed.id,cell.p);
      cell=null; support=0;
    }
    // Mid-sequence losses wait: READY restarts delivery when no cube exists.
    if(dispenser.state==='ready') setState(had?'destroying':'preparing');
  }
  function inColumn(b,h){
    return b.p.y+h[1]>tube.min[1]&&b.p.y-h[1]<tube.max[1]&&
      [0,2].every(i=>b.p[xyz[i]]>tube.min[i]&&b.p[xyz[i]]<tube.max[i]);
  }
  function playerUnderHatch(){
    const [x,y,z]=hatch.position, r=hatch.radius+dims[0];
    return Math.abs(player.p.x-x)<r&&Math.abs(player.p.z-z)<r&&player.p.y<y;
  }
  function dispense(){
    const d=dispenser, done=t=>d.elapsed>=t-1e-9, [x,y,z]=hatch.position;
    d.elapsed=(tick-entered)*DT;
    if(d.state==='ready'){ if(!cell) setState('preparing'); }
    else if(d.state==='destroying'){ if(done(PHASE.destroying)) setState('preparing'); }
    else if(d.state==='preparing'){
      if(done(PHASE.preparing)){
        cell={...body([x,y+CRADLE+local[1],z]),phase:'tube'};
        setState('dispensing');
      }
    }else if(d.state==='dispensing'){
      const k=Math.min(d.elapsed/PHASE.dispensing,1), top=y+CRADLE+local[1], rest=y+SLATS+local[1];
      cell.p.y=top+(rest-top)*k*k*(3-2*k);
      if(k>=1) setState('releasing');
    }else if(d.state==='releasing'){
      if(cell?.phase==='tube'){
        d.blocked=playerUnderHatch();
        if(!d.blocked) d.hatch=Math.min(1,d.hatch+DT/PHASE.open);
        if(d.hatch>=DROP_AT-1e-9){cell.phase='free';releasedAt=d.elapsed;event('release','dispenser',hatch.position);}
      }else{
        d.hatch=Math.min(1,d.hatch+DT/PHASE.open);
        if(!cell||cell.p.y+cellHalf(cell.q)[1]<y||d.elapsed-releasedAt>=PHASE.releasing) setState('cooldown');
      }
    }else if(d.state==='cooldown'){
      d.hatch=Math.max(0,d.hatch-DT/PHASE.cooldown);
      if(done(PHASE.cooldown)){d.hatch=0;setState('ready');}
    }
  }
  function step(input={}){
    if(input.resetPressed) return reset();
    // Without lifts the run freezes on the win; with them it runs until the exit cab has gone.
    events=[]; if(won&&(!lifts||cabs.exit.phase==='gone'))return snapshot();
    tick++;
    stepLifts();
    solids=[...fixed,...doorBoxes(),...liftBoxes()];
    yaw+=input.yawDelta||0; pitch=clamp(pitch+(input.pitchDelta||0),-1.56,1.56);
    player.q.copy(orientation(yaw,pitch));
    // A riding player can look around; moving, jumping, firing and grabbing wait.
    const riding=!!carrier();
    if(riding) input={};
    if(input.fireSlot===0||input.fireSlot===1) fire(input.fireSlot);
    if(input.usePressed)use();
    const wish=new Vector3(input.moveX||0,0,-(input.moveZ||0)).clampLength(0,1)
      .applyAxisAngle(new Vector3(0,1,0),yaw).multiplyScalar(RUN);
    if(player.grounded){
      const horizontal=player.velocity.clone().setY(0);
      player.velocity.add(wish.sub(horizontal).clampLength(0,GROUND_ACCEL*DT));
      if(input.jumpPressed) player.velocity.y=JUMP;
    }else if(wish.lengthSq()>0){
      // Air control only adds speed up to RUN along the wish; it never clamps launch velocity.
      const speed=wish.length(), dir=wish.divideScalar(speed), add=speed-player.velocity.dot(dir);
      if(add>0) player.velocity.addScaledVector(dir,Math.min(add,AIR_ACCEL*DT));
    }
    if(!ride()) move(player);
    if(cell?.phase==='free'){
      if(held) carry();
      else if(support===0) move(cell);
    }
    if(!riding&&(inside(player.p,water)||player.p.y< -3)){
      if(held)release();
      respawn();event('fall','player',player.p);
    }
    if(cell?.phase==='free'){
      if(inside(cell.p,water)) trigger('water');
      else if(!inside(cell.p,bounds)) trigger('lost');
    }
    // A supported cell rides the moving plate until lifted. Its bottom can
    // sit below the adjacent deck without the deck collider ejecting it.
    const lift=cell&&cellHalf(cell.q)[1];
    const onPad=cell?.phase==='free'&&!held&&cell.grounded&&Math.abs(cell.p.y+(support?padDepth:0)-pad.position[1]-lift)<.01&&
      Math.hypot(cell.p.x-pad.position[0],cell.p.z-pad.position[2])<=pad.radius;
    support=onPad?support+1:0;
    if(powered!==(support>=12)){
      powered=!powered;event(powered?'powered':'unpowered',pad.id,pad.position);
    }
    padDepth=clamp(padDepth+(powered?1:-1)*DT*.3,0,.04);
    if(onPad){cell.p.y=pad.position[1]+lift-padDepth;cell.velocity.set(0,0,0);}
    const blocked=[player,cell].some(b=>b&&Math.abs(b.p.x-door.position[0])<door.width/2+.31&&
      Math.abs(b.p.z-door.position[2])<leafDepth/2+.31);
    if(powered||!blocked)doorFraction=clamp(doorFraction+(powered?1:-1)*DT*1.5,0,1);
    dispense();
    if(!won&&inside(player.p,exit)){won=true;event('won',exit.id,player.p);}
    return snapshot();
  }
  reset();
  return {reset,snapshot,step,colliders:()=>({solids:solids.length,blockers:blockers().map(b=>b.id)})};
}
