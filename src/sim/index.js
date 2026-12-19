import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { hostFrame, mapPose, mapVector } from './frames.js';
import { raycast, tryPlace } from './placement.js';
import { LIFT, cabBoxes, doorway, liftPose } from './lift.js';
import { createBoss } from './boss.js';
import { createSecurity, dropPath, ROBOT } from './security.js';

// Tuning lives in docs/physics.md. Keep the two in step.
const DT = 1/120, EPS = 1e-7;
// Exit sequence in fixed ticks: 300 ms half-turn, 33 ms settle, 350 ms slide.
// A single reversible clock keeps both halves together during the turn.
const TURN_TICKS = 36, SLIDE_START = TURN_TICKS + 4, SLIDE_TICKS = 42;
const eased = t => t<=0 ? 0 : t>=1 ? 1 : t*t*(3-2*t);
const G = 15, JUMP = 5.4, RUN = 5, GROUND_ACCEL = 32, AIR_ACCEL = 4, LAND_SPEED = 2;
// Free cube: Coulomb ground friction, restrained bounce above a threshold, light air drag.
const FRICTION = 0.8, RESTITUTION = 0.2, BOUNCE_SPEED = 1, IMPACT_SPEED = 1, AIR_DRAG = 0.1, SETTLE_RATE = 8;
// Walking into the free cube pushes it at up to PUSH m/s (a heavy crate: you slow to its pace).
const PUSH = 1.6;
// Held cube: spring-damper toward the hold point, a = w^2(target-x) - 2*zeta*w*v, clamped.
const HOLD = { distance: 1.5, near: 0.6, omega: 2*Math.PI*5, zeta: 0.9, accel: 150, turn: 18, release: 6,
  trapDistance: 1, trapTime: 0.25, grace: 0.35 };
// Dispenser state durations (s). RELEASING ends when the cube clears the hatch or after `releasing`.
const PHASE = { destroying: 0.55, preparing: 0.55, dispensing: 0.65, open: 0.15, releasing: 0.6, cooldown: 0.6 };
// Tube geometry above the hatch plane (src/chamber/dispenser.js): the clamp cradle holds the cell
// bottom 4.61 m up; the closed slats top out at +0.043. The cell drops once the slats clear 0.72 m.
const CRADLE = 4.61, SLATS = 0.05, DROP_AT = 0.8;
// Poured coatings: floor-only paint on a 0.25 m grid. Bounce scales jump speed (1.7 ≈ 2.9× the height);
// speed raises the run cap and its acceleration; off the paint extra speed bleeds at `slide` while pushing.
const PAINT = { cell: 0.25, bounce: 1.7, speed: 2.2, speedAccel: 40, slide: 12, blobs: 64, life: 4, radius: 0.3, smear: 0.06, pool: 1.1, poolRate: 12 };
// A pour pools: each tap's landing radius grows with the square root of what it has poured
// (area ~ volume), from `radius` up to `pool`, `poolRate` blobs per radius² step.
// Beams: hops through linked openings, slow while touching, lethal after `lethal` s of contact.
const BEAM = { hops: 5, range: 60, slow: 0.5, lethal: 2, recover: 0.5 };
// Security robots (src/sim/security.js) are carryable bodies like the cell. One topples for good when
// a body hits it faster than `speed` m/s, when it lands faster than `land` (or still sliding faster
// than `slide`), or hits a wall faster than `speed`; `rate` rad/s starts the fall. A held robot hangs
// `drop` m under the line of sight, so it doesn't fill the view.
const KNOCK = { speed: 3, land: 6.5, slide: 3, rate: 2, drop: 0.45 };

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
function faceDown(q,side=false) {
  const m=new Matrix4().makeRotationFromQuaternion(q).elements;
  let j=0;
  for(let k=side?2:1;k<3;k++) if(Math.abs(m[4*k+1])>Math.abs(m[4*j+1])) j=k;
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

// Entry and exit fractions of segment a→a+d through a box (a point inside counts from 0), or null.
function segmentBox(a,d,box) {
  let t0=0, t1=1;
  for(let i=0;i<3;i++){
    const k=xyz[i];
    if(Math.abs(d[k])<EPS){ if(a[k]<box.min[i]||a[k]>box.max[i]) return null; continue; }
    let u=(box.min[i]-a[k])/d[k], w=(box.max[i]-a[k])/d[k];
    if(u>w) [u,w]=[w,u];
    t0=Math.max(t0,u); t1=Math.min(t1,w);
    if(t0>t1) return null;
  }
  return [t0,t1];
}
// Does a point on a host plane lie inside the opening's ellipse (1 m by 1.4 m semi-axes)?
function inOpening(q,h) {
  const c=q.clone().sub(v(h.center));
  return (c.dot(v(h.right)))**2+(c.dot(v(h.up))/1.4)**2<=1;
}
const isGrate=s=>s.surface==='grate';

// options.arrival: run the lifts (docs/physics.md "Lifts"). Off by default, so fixtures start
// on the deck at spawn with every lift idle and its cab floor a static solid.
export function createSimulation(level, options={}) {
  const {pad,door,cell:seed,stations}=level;
  // A hinged host (Breach: B). At rest (swingFraction 0) its first pose is the host; with the cell
  // on the pad it swings (over swing.time s) to its second pose, and back when the cell is taken.
  // Only a pose it rests in is a solid (and a host): mid-swing neither is, and a portal on a pose
  // it leaves closes.
  const swing=level.swing, swingHosts=swing?swing.hosts:[], byId=id=>level.solids.find(s=>s.id===id);
  const swingSolids=swing?swing.solids.map(byId):[], swingFills=swing?swing.fills.map(byId):[];
  if(swing) level={...level,solids:level.solids.filter(s=>!s.swing&&!s.swingFill)}; // the poses and fills come and go (swingBoxes)
  const lifts=options.arrival&&level.lifts?level.lifts:null;
  // With lifts running the player starts (and recovers) in the arrival cab.
  const spawn=lifts?{...level.spawn,position:[...lifts.arrival.floor]}:level.spawn;
  const intact=lifts?level.solids.filter(s=>s.id!==lifts.arrival.solid&&s.id!==lifts.exit.solid):level.solids;
  let fixed=intact;
  const broken=[];
  const panels=stations?.map(({feed})=>byId(level.hosts.find(h=>h.id===feed).solid));
  function breakCover(box){
    for(const i of [0,1]) if(slots[i]?.host.solid===box.id){
      if(heldThrough!==null) release();
      slots[i]=null;
      event('closed','player',eye(),{slot:i});
    }
    if(cell?.entry && panels?.[stations.findIndex(s=>s.feed===cell.entry)]===box) cell.transferred=false;
    broken.push(box.id);
    fixed=fixed.filter(s=>s!==box);
    solids=solids.filter(s=>s!==box);
    event('coverBreak',box.id,box.min.map((v,i)=>(v+box.max[i])/2));
  }
  // The cell's side windows stand 6.6 mm proud of its 0.6 m shell (src/chamber/props.js).
  const local=[seed.size*.511,seed.size/2,seed.size*.511];
  const cellHalf=q=>halfExtents(q,local);
  // Carryable bodies: the cell and the robots (b.local: half extents in body space; the cell's is `local`).
  const halfOf=b=>halfExtents(b.q,b.local??local);
  const boxOf=b=>{const h=halfOf(b);return {id:b.id??seed.id,body:b,movable:true,min:xyz.map((k,i)=>b.p[k]-h[i]),max:xyz.map((k,i)=>b.p[k]+h[i])};};
  const robotDefs=level.robots??[];
  const upOf=b=>new Vector3(0,1,0).applyQuaternion(b.q).y;
  const headingOf=b=>{const f=new Vector3(0,0,-1).applyQuaternion(b.q);return Math.atan2(-f.x,-f.z);};
  const supplies=level.supplies, pillars=supplies?.map(s=>byId(s.pedestalId));
  const disabledUntil=supplies?.map(()=>0);
  const remaining=i=>Math.max(0,disabledUntil[i]-tick)*DT;
  let supply=0, hatch=level.dispenser, tube=byId('dispenser.tube');
  function selectSupply(i){
    supply=i;
    hatch=supplies[i].dispenser;
    tube=byId(supplies[i].tubeId);
  }
  function checkLasers(){
    panels?.forEach((panel,i)=>boss.damagePanel(panel,i));
    pillars?.forEach((pillar,i)=>{
      if(remaining(i)||!boss.laserHits(pillar)) return;
      disabledUntil[i]=tick+Math.round(5/DT);
      event('pillarDisabled',pillar.id,supplies[i].button.position,{supply:i,duration:5});
    });
    if(cell?.phase==='free'&&boss.laserHits(boxOf(cell))) trigger('laser');
  }
  const leafDepth=door.leafDepth ?? door.depth;
  const water=level.triggers.find(t=>t.kind==='hazard');
  const exit=level.triggers.find(t=>t.kind==='exit');
  const inside=(p,t)=>xyz.every((k,i)=>p[k]>=t.min[i]&&p[k]<=t.max[i]);
  // Room bounds: every solid's extent. A free cube outside them (or below y -3) is lost.
  const bounds={min:[0,1,2].map(i=>Math.min(...level.solids.map(s=>s.min[i]))),
    max:[0,1,2].map(i=>Math.max(...level.solids.map(s=>s.max[i])))};
  bounds.min[1]=Math.max(bounds.min[1],-3);
  let player,cell,bots=[],allBots=[],yaw,pitch,held,heldThrough,yawOffset,trapped,tick,slots,events,sequence=0,revision=0;
  let fieldIn=null; // the ion field the player is in, to announce each pass once
  let swingFraction=0,powered,padDepth,doorTicks,doorFraction,won,support,solids,dispenser,entered,releasedAt,cabs,replay=false;
  const emitters=level.emitters??[], receivers=(level.receivers??[]).map(r=>({...r,lit:false})), pourers=level.pourers??[], launchers=level.launchers??[];
  let beams,contact,clearFor,touching,taps,paint,paintEpoch=0,seedRand,drainedLink=0,died=false; // died: a death this tick; the cell goes back to the dispenser at the end of it

  // Security units and checkpoints (chamber 3; src/sim/security.js). A death puts the player back
  // at the last checkpoint reached, if any; a reset at spawn.
  const checkpoints=level.checkpoints??[];
  // Ion fields (EF): the player crossing one closes both portals. A cell that touches one is
  // destroyed (a new one comes from the dispenser), a robot is fried (down for good), and portal
  // shots stop at it. Beams, paint and bolts pass.
  const fields=level.fields??[];
  let checkpoint=null;
  const boss=level.boss&&createBoss(level.boss,{event,segmentBox,breakCover,stations,supplies});
  const security=createSecurity(level,{event,blocked:(a,b)=>{
    const o=v(a), d=v(b).sub(o);
    return [...solids,...blockers().filter(x=>x.movable)].some(s=>!isGrate(s)&&sweep(o,d,[0,0,0],s));
  }});
  function respawn(){
    const at=checkpoint??spawn;
    player=body(at.position); player.p.y+=dims[1]; player.grounded=true;
    yaw=at.yaw; pitch=0; player.q.copy(orientation(yaw,pitch));
  }
  // bots: the robots in play (index = r.index into level.robots and the security units); allBots
  // adds the dormant ones, which nothing touches until a wave wakes them.
  function makeBot(def,index){
    const r=Object.assign(body([def.position[0],def.position[1]+ROBOT.half[1],def.position[2]]),
      {id:def.id,def,index,local:ROBOT.half,tipK:3/(4*ROBOT.half[0]**2+4*ROBOT.half[1]**2),knocked:!!def.down,lost:false,dormant:!!def.dormant});
    r.q.copy(orientation(def.yaw,0));
    // one that starts down lies on its side
    if(r.knocked){ r.q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0,0,1),Math.PI/2)); r.p.y=def.position[1]+ROBOT.half[0]; }
    return r;
  }
  // Reinforcements (level.reinforce, chamber 4): at the core's last hp, with the fight live, each
  // duct with a `robot` warns ('ductWarn') for `warn` s, then bursts ('ductBurst'): the robot, woken
  // in the duct, drives out, slides down the sagged end and drops to the floor (dropPath, scripted:
  // it lands on its wheels, 'robotImpact') and arms. A burst waits while the player is under the
  // robot's way out. The core's death downs them ('boss'); a death or a reset puts the wave back in
  // the ducts (dormant) to come again.
  const reinforce=level.reinforce, ducts=reinforce?.ducts??[], armed=ducts.filter(d=>d.robot);
  const paths=new Map(armed.map(d=>[d.id,dropPath(d,reinforce.speed,G)]));
  let wave;
  const ductBot=d=>allBots.find(r=>r.id===d.robot), drop={p:[0,0,0],yaw:0,pitch:0};
  function burst(d){
    const r=ductBot(d);
    r.drop={path:paths.get(d.id),t:0}; r.velocity.set(0,0,0); dropTo(r);
    r.dormant=false; security.wake(r.index); bots.push(r);
    wave.open.push(d.id);
    event('ductBurst',d.id,d.mouth,{robot:r.id});
  }
  // the scripted drop, one tick on; lands it (upright, still, on its wheels) at the end
  function dropTo(r){
    const D=r.drop, o=D.path.at(Math.min(D.t,D.path.T),drop);
    r.p.fromArray(o.p); r.q.copy(orientation(o.yaw,o.pitch));
    if(D.t<D.path.T-1e-9) return;
    r.drop=null; r.velocity.set(0,0,0); r.grounded=true;
    event('robotImpact',r.id,r.p,{speed:D.path.hit});
  }
  // the player is under its way out: within 1.2 m of the line from the wall to where it lands
  function inPath(d){
    const a=v(d.start), b=v(paths.get(d.id).land), ab=b.clone().sub(a).setY(0), w=player.p.clone().sub(a).setY(0);
    const k=clamp(w.dot(ab)/ab.lengthSq(),0,1);
    return w.sub(ab.multiplyScalar(k)).length()<1.2+ROBOT.half[0];
  }
  function stepWave(){
    if(!ducts.length) return;
    if(wave.phase==='idle'&&boss.hp===1&&boss.phase!=='idle'){
      wave.phase='warning'; wave.t=0;
      for(const d of armed) event('ductWarn',d.id,d.mouth,{robot:d.robot,warn:reinforce.warn});
    }else if(wave.phase==='warning'&&!boss.dead&&(wave.t+=DT)>=reinforce.warn-1e-9){
      for(const d of armed) if(!wave.open.includes(d.id)&&!inPath(d)) burst(d);
      if(wave.open.length===armed.length){wave.phase='out'; wave.t=0;}
    }else if(wave.phase==='out') wave.t+=DT;
    if(boss.dead&&wave.phase!=='idle'){
      for(const r of bots) if(r.def.dormant&&!r.knocked&&!r.lost){ if(held===r) release(); r.drop=null; knock(r,new Vector3(),'boss'); }
      if(wave.phase==='warning') wave.phase='idle';
    }
  }
  function sleepWave(){
    if(!ducts.length||wave.phase==='idle') return;
    allBots=allBots.map((r,i)=>r.def.dormant?(security.sleep(i),makeBot(r.def,i)):r);
    bots=allBots.filter(r=>!r.dormant);
    wave={phase:'idle',t:0,open:[]};
  }
  function reset(){
    fixed=intact; broken.length=0;
    checkpoint=null; security.reset(); boss?.reset();
    if(supplies){disabledUntil.fill(0);selectSupply(0);}
    for(const r of receivers) r.lit=false;
    respawn(); held=false; heldThrough=null;
    allBots=robotDefs.map((def,i)=>makeBot(def,i)); bots=allBots.filter(r=>!r.dormant); wave={phase:'idle',t:0,open:[]};
    cell={...body(seed.position),phase:'free'}; slots=[null,null]; events=[];
    beams=[]; contact=clearFor=0; touching=false; paint=new Map(); paintEpoch++; seedRand=1; drainedLink=0; died=false;
    taps=pourers.map(def=>({def,acc:0,next:0,blobs:[],poured:0,wx:0,wz:0}));
    tick=support=padDepth=doorTicks=doorFraction=swingFraction=0; won=powered=false; fieldIn=null;
    dispenser={state:'ready',elapsed:0,hatch:0,blocked:false}; entered=0;
    // A stocked chamber starts with its cell held up in the tube; the button lets it down.
    if(seed.stocked&&hatch){const [x,y,z]=hatch.position;cell={...body([x,y+CRADLE+local[1],z]),phase:'tube'};dispenser.state='stocked';}
    // The first arrival plays in full; a reset replays its last metre and the stop.
    cabs={arrival:{phase:lifts?'arriving':'idle',t:replay?LIFT.resetFrom:0},exit:{phase:lifts?'open':'idle',t:0}};
    replay=true;
    solids=[...fixed,...doorBoxes(),...liftBoxes(),...swingBoxes()];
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
      cell:cell&&{...describe(cell),phase:cell.phase},held:!!held&&held===cell,holding:held?held.id??seed.id:null,slots:slots.slice(),padDepth,powered,doorTurn:eased(doorTicks/TURN_TICKS),doorFraction,swingFraction,won,
      beams,contact:touching?contact:0,lit:receivers.filter(r=>r.lit).map(r=>r.id),paintEpoch,blobs:blobList(),
      dispenser:{...dispenser,...(supplies&&{supply,disabled:supplies.map((_,i)=>remaining(i))})},lifts:{arrival:liftState('arrival'),exit:liftState('exit')},events:events.slice(),
      ...(boss && {boss:{...boss.view(),broken:broken.slice()}}),shock:Math.max(security.shock,boss?.shock??0),robots:security.view().map((u,i)=>({...u,...describe(allBots[i]),held:allBots[i]===held,knocked:allBots[i].knocked})),checkpoint:checkpoint?.id??null,
      ...(ducts.length&&{reinforce:{phase:wave.phase,t:wave.t,open:wave.open.slice()}})};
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
  // each pose: its slab while B rests in it, else the wall that fills its split
  const swingBoxes=()=>!swing?[]:[0,1].map(k=>swingFraction===k?swingSolids[k]:swingFills[k]);
  // Shot and sight blockers: door leaves, the free cell and the robots.
  function blockers(){
    const out=[...doorBoxes()];
    if(cell?.phase==='free') out.push(boxOf(cell));
    for(const r of bots) out.push(boxOf(r));
    return out;
  }
  // A body straddling a linked opening keeps both openings in place.
  // A thin grate can sit beyond the radius of a cube at the exit plane.
  // Even then, the gap is for gel only. Apply this to carry and travel alike.
  const bodyLink=()=>slots.every(s=>s && !s.host.grated);
  function inTransit(){
    const bodies=[player,...(cell?.phase==='free'?[cell]:[]),...bots];
    return bodyLink()&&slots.some(({host:h})=>bodies.some(b=>{
      const half=b===player?dims:halfOf(b);
      return Math.abs(distance(b.p,h))<normalExtent(half,h)-EPS && fits(b.p,h,b===player);
    }));
  }
  function closePortals(){
    if(!slots.some(Boolean))return;
    if(held||inTransit()){event('keep','player',eye());return;}
    for(const i of [0,1])if(slots[i]){slots[i]=null;event('closed','player',eye(),{slot:i});}
  }
  function fire(slot){
    const o=eye(), d=look();
    const shot=(result,p,normal,extra={})=>
      event('shot','player',p,{slot,origin:o.toArray(),normal,result,...extra});
    if(held){event('blocked','player',o,{slot});shot('blocked',o,null);return;}
    const stops=[...blockers(),...fields]; // a shot ends at an EF
    // B's slab is wall for a shot (a host's own solid is in the level, not a blocker)
    const walls=broken.length?level.solids.filter(s=>!broken.includes(s.id)):level.solids;
    const lv=swing||broken.length?{...level,solids:swing?[...walls,...swingBoxes()]:walls}:level;
    const hit=raycast(lv,o.toArray(),d.toArray(),stops);
    const point=hit?hit.point:o.clone().addScaledVector(d,50).toArray(), normal=hit?[...hit.normal]:null;
    if(hit&&fields.includes(hit.solid)){event('invalid','player',point,{slot,normal,field:hit.solid.id});shot('rejected',point,normal,{field:hit.solid.id});return;}
    const busy=inTransit();
    // A shot over the other opening takes its place: the other one closes.
    let h=!busy&&tryPlace(lv,o.toArray(),d.toArray(),slots[1-slot]?.host,stops);
    let displaced=false;
    if(!h&&!busy&&slots[1-slot]&&(h=tryPlace(lv,o.toArray(),d.toArray(),null,stops))){
      slots[1-slot]=null;displaced=true;
    }
    if(!h){event('invalid','player',point,{slot,normal});shot('rejected',point,normal);return;}
    if(displaced)event('closed','player',point,{slot:1-slot});
    const replaced=!!slots[slot];
    slots[slot]={hostId:h.id,revision:++revision,host:h,pose:hostFrame(h)};
    event('fire',h.id,h.center,{slot,normal:[...h.normal]});
    shot('placed',point,normal,{center:[...h.center],...(replaced&&{replaced:true})});
  }
  const mapPoint=(i,p)=>v(mapPose(slots[i].pose,slots[1-i].pose,{position:p.toArray(),quaternion:[0,0,0,1]}).position);
  // Where a body entering opening `a` would come out (centre on the far plane), and whether it fits
  // there: a portal on the floor under a grate (or any cramped exit) acts as a closed panel for bodies.
  function exitFor(a,b,extent,isPlayer,skip){
    const c=slots[1-slots.indexOf(a)], mapped=mapPose(a.pose,c.pose,pose(b)), n=v(c.host.normal);
    const p=v(mapped.position); p.addScaledVector(n,-p.clone().sub(v(c.host.center)).dot(n)+.001);
    if(!c.host.normal[1]) {
      const span=1.4-extent[1];
      p.y=clamp(p.y,c.host.center[1]-span,c.host.center[1]+span);
    }
    const e=isPlayer?extent:halfExtents(new Quaternion().fromArray(mapped.quaternion),b.local??local), E=.02;
    const blocked=solids.some(box=>box.id!==c.host.solid&&box.id!==skip&&xyz.every((k,n)=>p[k]+e[n]>box.min[n]+E&&p[k]-e[n]<box.max[n]-E));
    return blocked?null:{mapped,p};
  }
  function move(b) {
    const isPlayer=b===player, free=!isPlayer&&b!==held;
    if(b.tipping){ if(free) return pivot(b); b.tipping=null; }
    let extent=isPlayer?dims:halfOf(b);
    let step=b.velocity.clone().multiplyScalar(DT);
    if(isPlayer||free){step.y-=G*DT*DT/2; b.velocity.y-=G*DT;}
    b.grounded=false;
    // A cell inside the tube column ignores the tube until its top is below the base.
    const skip=!isPlayer&&tube&&inColumn(b,extent)?tube.id:null;
    // The free cell and the robots are solid to the player (they block, and can be stood on) and to
    // each other, unless the two already overlap (one dropped onto the other): then it can move out.
    // The held body is solid only to what it is pushed into.
    const others=[];
    for(const o of bots.length?[cell,...bots]:[cell]) if(o&&o!==b&&o!==held&&!o.lost&&(o!==cell||o.phase==='free')){
      const x=boxOf(o);
      if(!overlaps(b.p,extent,x)) others.push(x);
    }
    for(let pass=0;pass<6&&step.lengthSq()>1e-17;pass++){
      let hit={t:1}, opening=null;
      if(bodyLink()) {
        for(const a of slots){
          const h=a.host, d=distance(b.p,h), vn=step.dot(v(h.normal));
          const depth=normalExtent(extent,h);
          if(d< -EPS || d>Math.abs(vn)+depth+EPS) continue;
          // no way out the other side: the opening is a closed panel, so nothing leans into it
          if(!exitFor(a,b,extent,isPlayer,skip)) continue;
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
        if(h&&h.t<=hit.t) hit={...h,box};
      }
      for(const box of others){ const h=sweep(b.p,step,extent,box); if(h&&h.t<=hit.t) hit={...h,box}; }
      b.p.addScaledVector(step,hit.t); step.multiplyScalar(1-hit.t);
      let exit=null;
      if(hit.portal){
        exit=exitFor(hit.portal,b,extent,isPlayer,skip);
        if(!exit){
          const n=v(hit.portal.host.normal), vn=b.velocity.dot(n);
          if(vn<0) b.velocity.addScaledVector(n,-vn);
          step.addScaledVector(n,-step.dot(n));
        }
      }
      if(exit){
        const i=slots.indexOf(hit.portal), o=1-i, a=slots[i], c=slots[o], mapped=exit.mapped;
        b.p.copy(exit.p);
        b.q.fromArray(mapped.quaternion);
        b.velocity.fromArray(mapVector(a.pose,c.pose,b.velocity.toArray()));
        step.fromArray(mapVector(a.pose,c.pose,step.toArray()));
        let roll=null;
        if(isPlayer){
          const dir=look();
          if(Math.hypot(dir.x,dir.z)>1e-5) yaw=Math.atan2(-dir.x,-dir.z);
          pitch=Math.asin(clamp(dir.y,-.9999,.9999));
          // The sim snaps upright; roll (mapped = upright * roll) lets the camera settle smoothly.
          const upright=orientation(yaw,pitch);
          roll=upright.clone().invert().multiply(b.q).toArray();
          b.q.copy(upright);
        } else extent=halfOf(b);
        if(boss&&b===cell){b.entry=a.host.id; b.transferred=c.host.id;}
        event('transfer',isPlayer?'player':b.id??seed.id,b.p,{slot:o,...(roll&&{roll})});
        // Track which opening the player sees a held cube through.
        if(held&&(isPlayer||b===held)){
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
        }else if(free&&Math.abs(vn)>IMPACT_SPEED) event(b===cell?'cellImpact':'robotImpact',b.id??seed.id,b.p,{speed:Math.abs(vn)});
        // A body that hits a robot hard enough knocks it over; so does a robot landing or hitting hard.
        if(!isPlayer&&hit.box?.body?.def&&Math.abs(vn)>KNOCK.speed) knock(hit.box.body,b.velocity);
        if(free&&b.def&&(hit.axis==='y'?vn< -KNOCK.land||(vn<0&&Math.hypot(b.velocity.x,b.velocity.z)>KNOCK.slide):Math.abs(vn)>KNOCK.speed)) knock(b,b.velocity);
        if(isPlayer&&hit.axis!=='y'&&hit.box?.body===cell&&cell.phase==='free'){
          const push=clamp(vn,-PUSH,PUSH);
          if(Math.abs(cell.velocity[hit.axis])<Math.abs(push)) cell.velocity[hit.axis]=push;
        }
        b.velocity[hit.axis]=free&&Math.abs(vn)>BOUNCE_SPEED?-RESTITUTION*vn:0;
        step[hit.axis]=0;
      }else break;
    }
    if(!free||b.tipping) return;
    if(b.grounded){
      if(!tip(b)){
        const speed=Math.hypot(b.velocity.x,b.velocity.z), k=speed>0?Math.max(0,speed-FRICTION*G*DT)/speed:0;
        b.velocity.x*=k; b.velocity.z*=k;
        b.spin=null; orient(b,faceDown(b.q,b.knocked),SETTLE_RATE*DT,true);
      }
    } else {
      b.velocity.multiplyScalar(1-AIR_DRAG*DT);
      // keep tumbling after tipping off an edge, slowly losing the spin
      if(b.spin){ b.spin.rate*=1-.4*DT; turn(b,new Quaternion().setFromAxisAngle(b.spin.axis,b.spin.rate*DT).multiply(b.q),false); }
    }
  }
  // Centre of mass past the edge of whatever the cell stands on: it starts to tip over that edge.
  // Support = the union of solid tops under it; the pivot is the edge point nearest the centre.
  function tip(b){
    const h=halfOf(b), y=b.p.y-h[1], support=new Set();
    let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity;
    for(const s of solids){
      if(Math.abs(s.max[1]-y)>.03) continue;
      const a0=Math.max(s.min[0],b.p.x-h[0]),a1=Math.min(s.max[0],b.p.x+h[0]),c0=Math.max(s.min[2],b.p.z-h[2]),c1=Math.min(s.max[2],b.p.z+h[2]);
      if(a1<=a0||c1<=c0) continue;
      support.add(s.id);
      x0=Math.min(x0,a0);x1=Math.max(x1,a1);z0=Math.min(z0,c0);z1=Math.max(z1,c1);
    }
    if(x0>x1) return false;
    const dx=b.p.x<x0?b.p.x-x0:b.p.x>x1?b.p.x-x1:0, dz=b.p.z<z0?b.p.z-z0:b.p.z>z1?b.p.z-z1:0;
    if(!dx&&!dz) return false;
    const out=new Vector3(dx,0,dz).normalize();
    b.tipping={pivot:new Vector3(clamp(b.p.x,x0,x1),y,clamp(b.p.z,z0,z1)),axis:new Vector3(0,1,0).cross(out).normalize(),rate:0,angle:0,support};
    b.velocity.set(0,0,0);
    return true;
  }
  // A rigid cube rolling over an edge: angular acceleration 1.5·g·d/s² (d = the centre's horizontal
  // reach past the pivot, s = side). It lets go of the edge at ~50° and falls with that spin.
  function pivot(b){
    const t=b.tipping, r=b.p.clone().sub(t.pivot), side=2*local[1], reach=Math.max(Math.hypot(r.x,r.z),.02);
    t.rate+=(b.tipK?b.tipK*G*reach:1.5*G*reach/(side*side))*DT; // a box about its edge: 3g·d/(w²+h²)
    const dq=new Quaternion().setFromAxisAngle(t.axis,t.rate*DT), q=dq.clone().multiply(b.q), p=r.applyQuaternion(dq).add(t.pivot);
    t.angle+=t.rate*DT;
    // a knocked robot falls over on its floor: never let it sink into it (the sweep ignores a solid it is in)
    if(t.floor!=null) p.y=Math.max(p.y,t.floor+halfExtents(q,b.local)[1]+1e-6);
    const blocked=solids.some(s=>!t.support.has(s.id)&&overlaps(p,halfExtents(q,b.local??local),s));
    if(!blocked){ b.q.copy(q); b.p.copy(p); }
    b.grounded=false;
    if(blocked||t.angle>.87){
      b.velocity.crossVectors(t.axis.clone().multiplyScalar(t.rate),b.p.clone().sub(t.pivot));
      b.spin={axis:t.axis,rate:t.rate};
      b.tipping=null;
    }
  }
  // Take pose q if it fits; a resting body (keepBottom) is nudged sideways (≤ 8 cm) out of solids its new extents touch.
  function turn(b,q,keepBottom){
    const before=halfOf(b), h=halfExtents(q,b.local??local), p=b.p.clone(), inside=solids.filter(box=>overlaps(b.p,before,box));
    if(keepBottom) p.y+=h[1]-before[1];
    for(let i=0;keepBottom&&i<3;i++){ // only a resting body is nudged: a held or flying one may straddle a portal's host
      const box=solids.find(s=>overlaps(p,h,s));
      if(!box) break;
      const px=[box.max[0]-(p.x-h[0]),(p.x+h[0])-box.min[0]], pz=[box.max[2]-(p.z-h[2]),(p.z+h[2])-box.min[2]];
      const mx=px[0]<px[1]?px[0]:-px[1], mz=pz[0]<pz[1]?pz[0]:-pz[1];
      if(Math.min(Math.abs(mx),Math.abs(mz))>.08) return false;
      if(Math.abs(mx)<Math.abs(mz)) p.x+=mx+Math.sign(mx)*1e-4; else p.z+=mz+Math.sign(mz)*1e-4;
    }
    if(solids.some(box=>!inside.includes(box)&&overlaps(p,h,box))) return false;
    b.q.copy(q); b.p.copy(p);
    return true;
  }
  // Rotate toward a target by at most `angle`, rejecting any pose that would overlap a solid.
  function orient(b,target,angle,keepBottom){
    angle=Math.min(angle,b.q.angleTo(target));
    if(angle<1e-9) return;
    turn(b,b.q.clone().rotateTowards(target,angle),keepBottom);
  }
  function release(){
    const b=held;
    held=false; heldThrough=null;
    b.velocity.clampLength(0,HOLD.release);
    event('drop',b.id??seed.id,b.p);
  }
  // A robot falls over for good: toppling about its bottom edge along `push` when it stands on
  // something, tumbling when in the air. Never a held one.
  function knock(r,push,cause='knocked'){
    if(r===held||r.knocked) return;
    r.knocked=true; security.down(r.index,cause);
    const dir=new Vector3(push.x,0,push.z);
    if(dir.lengthSq()<1e-8) dir.set(0,0,1).applyQuaternion(r.q).setY(0); // straight down on it: onto its back
    if(dir.lengthSq()<1e-8) dir.set(1,0,0);
    dir.normalize();
    const axis=new Vector3(0,1,0).cross(dir).normalize(), h=halfOf(r), y=r.p.y-h[1];
    if(!r.grounded){ r.spin={axis,rate:5}; return; }
    const reach=Math.min(Math.abs(dir.x)>1e-6?h[0]/Math.abs(dir.x):Infinity,Math.abs(dir.z)>1e-6?h[2]/Math.abs(dir.z):Infinity);
    r.tipping={pivot:new Vector3(r.p.x+dir.x*reach,y,r.p.z+dir.z*reach),axis,rate:KNOCK.rate,angle:0,floor:y,
      support:new Set(solids.filter(s=>Math.abs(s.max[1]-y)<.03).map(s=>s.id))};
    r.velocity.set(0,0,0);
  }
  function sightBlocked(from,to){
    const d=to.clone().sub(from);
    return solids.some(s=>sweep(from,d,[0,0,0],s));
  }
  function pressButton(){
    if(!level.button || (stations && boss.dead)) return false;
    return supplies ? supplies.some((s,i)=>press(s.button,i)) : press(level.button);
  }
  function press(button,i){
    const cap=v(button.position), e=eye(), delta=cap.clone().sub(e), ray=look();
    if(delta.length()>button.reach || ray.dot(delta)<=0 || delta.clone().cross(ray).length()>.35 ||
       sightBlocked(e,cap)) return false;
    const disabled=supplies?remaining(i):0, stocked=dispenser.state==='stocked';
    const accepted=!disabled&&(stocked||dispenser.state==='ready');
    event('button','button',cap,{accepted,...(supplies&&{supply:i,disabled})});
    if(accepted){
      if(supplies) selectSupply(i);
      if(stocked){
        const [x,y,z]=hatch.position;
        cell.p.set(x,y+CRADLE+local[1],z);
        setState('dispensing');
      }else trigger('replace');
    }
    return true;
  }
  function use(){
    if(pressButton()) return;
    if(held){
      // In Overload the tool launches the cube on a deliberate use. An
      // involuntary release still uses the ordinary carry momentum.
      const launch=boss&&held===cell, through=heldThrough;
      release();
      if(launch){
        boss.launch();
        let dir=look().toArray();
        if(through!==null&&slots.every(Boolean)) dir=mapVector(slots[1-through].pose,slots[through].pose,dir);
        cell.velocity.fromArray(dir).multiplyScalar(14);
      }
      return;
    }
    // the nearest carryable in reach along the line of sight: the cell or a robot
    const e=eye(), ray=look();
    let pick=null, best=Infinity;
    for(const b of [...(cell?.phase==='free'?[cell]:[]),...bots]){
      if(b.lost) continue;
      const delta=b.p.clone().sub(e), d=delta.length();
      if(d>2.5 || ray.dot(delta)<=0 || delta.clone().cross(ray).length()>(b===cell?.52:.62) || sightBlocked(e,b.p) || d>=best) continue;
      pick=b; best=d;
    }
    if(!pick) return;
    // a live robot that has the player in sight won't be caught: come at it from behind
    if(pick.def&&security.sees(pick.index,target())){event('refused',pick.id,pick.p);return;}
    // Leave the recessed plate: the sweep ignores solids a body already overlaps.
    if(pick===cell){ if(boss) cell.transferred=false; if(support) cell.p.y+=padDepth; support=0; }
    held=pick; heldThrough=null; trapped=-HOLD.grace; pick.grounded=false; pick.tipping=null; pick.spin=null;
    // Keep whichever face is nearest the player: the cell looks the same every quarter turn.
    const f=new Vector3(0,0,-1).applyQuaternion(pick.q), r=new Vector3(1,0,0).applyQuaternion(pick.q);
    const heading=Math.abs(f.y)<.7?Math.atan2(-f.x,-f.z):Math.atan2(-r.z,r.x);
    // a robot keeps its heading as it is carried: a live one exactly, a wreck hangs upright-ish,
    // slumped (it falls back over when let go)
    if(pick===cell) yawOffset=Math.round(wrap(heading-yaw)/(Math.PI/2))*Math.PI/2;
    else { yawOffset=wrap(heading-yaw); pick.tilt=pick.knocked?new Quaternion().setFromAxisAngle(new Vector3(1,0,.6).normalize(),.35):orientation(heading,0).invert().multiply(pick.q); }
    event('pickup',pick.id??seed.id,pick.p);
  }
  // where bolts land: the eye's level, a hand under it (the held cell sits there)
  const target=()=>[player.p.x,player.p.y+.57,player.p.z];
  // Hold point in the space the cube occupies, pulled in ahead of obstacles. null = sight lost.
  function holdTarget(){
    const e=eye(), dir=look(), r=Math.max(...halfOf(held)), ext=[r,r,r];
    if(held!==cell) e.y-=KNOCK.drop;
    let link=null;
    if(bodyLink()) slots.forEach((a,i)=>{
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
    const b=held;
    if(!target||(heldThrough===null&&sightBlocked(eye(),b.p))){release();return;}
    let qd=orientation(yaw+yawOffset,0);
    if(b.tilt) qd.multiply(b.tilt);
    if(heldThrough!==null) qd=new Quaternion().fromArray(mapPose(slots[heldThrough].pose,slots[1-heldThrough].pose,
      {position:[0,0,0],quaternion:qd.toArray()}).quaternion);
    orient(b,qd,b.q.angleTo(qd)*(1-Math.exp(-HOLD.turn*DT)),false);
    const w=HOLD.omega;
    const accel=target.clone().sub(b.p).multiplyScalar(w*w).addScaledVector(b.velocity,-2*HOLD.zeta*w)
      .clampLength(0,HOLD.accel);
    b.velocity.addScaledVector(accel,DT);
    move(b);
    if(held!==b) return;
    const now=holdTarget();
    trapped=now&&b.p.distanceTo(now)<=HOLD.trapDistance?0:trapped+DT;
    if(trapped>HOLD.trapTime) release();
  }
  function setState(state){
    Object.assign(dispenser,{state,elapsed:0,blocked:false}); entered=tick;
    event('dispenser','dispenser',hatch.position,{state});
  }
  // A cube must go (water, lost, replacement). Its body is removed at once.
  function trigger(reason){
    // A stocked or descending cell is already in the dispenser. Removing it
    // on death would leave the delivery state machine pointing at a null body.
    if(reason==='death' && cell?.phase==='tube') return;
    const had=!!cell;
    if(cell){
      if(held===cell){held=false;heldThrough=null;}
      event('dissolve',seed.id,cell.p,{quaternion:cell.q.toArray(),reason});
      if(reason!=='replace'&&reason!=='death') event('lost',seed.id,cell.p,{reason});
      cell=null; support=0;
    }
    if(stations && boss.dead){
      dispenser.hatch=0;
      setState('offline');
      return;
    }
    // Without a dispenser a new cell appears at its seed position at once.
    if(!hatch){cell={...body(seed.position),phase:'free'};event('respawnCell',seed.id,cell.p);return;}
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
    if(!hatch) return;
    // A failed feed hands its pending delivery to a live tube. If both
    // are down, freeze the delivery clock until power returns.
    if(supplies&&remaining(supply)&&(!cell||cell.phase==='tube')&&
       !['offline','stocked','cooldown'].includes(dispenser.state)){
      const next=supplies.findIndex((_,i)=>!remaining(i));
      if(next<0){entered++;return;}
      selectSupply(next);
      if(cell){
        const [x,,z]=hatch.position;
        cell.p.set(x,cell.p.y,z);
      }
    }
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
  // ---------- coatings ----------
  const rand=()=>((seedRand=(seedRand*16807)%2147483647)/2147483647);
  const paintKey=(x,y,z)=>`${Math.round(y*100)}:${Math.floor(x/PAINT.cell)}:${Math.floor(z/PAINT.cell)}`;
  function paintAt(x,y,z){ return paint.get(paintKey(x,y,z))??null; }
  // Stamp an ellipse stretched along the blob's horizontal travel onto a floor top. Painting a cell
  // that already has this kind changes nothing, so a steady stream only grows the patch.
  function splat(q,vel,kind,box,tap){
    const r=Math.min(PAINT.pool,PAINT.radius*Math.sqrt(1+tap.poured++/PAINT.poolRate));
    const vh=Math.hypot(vel.x,vel.z), a=r+PAINT.smear*vh, b=r;
    const ux=vh>1e-6?vel.x/vh:1, uz=vh>1e-6?vel.z/vh:0, c=PAINT.cell, cells=[];
    for(let i=Math.floor((q.x-a)/c);i<=Math.floor((q.x+a)/c);i++)
      for(let j=Math.floor((q.z-a)/c);j<=Math.floor((q.z+a)/c);j++){
        const x=(i+.5)*c, z=(j+.5)*c;
        if(x<box.min[0]||x>box.max[0]||z<box.min[2]||z>box.max[2]) continue;
        const dx=x-q.x, dz=z-q.z, along=dx*ux+dz*uz, side=-dx*uz+dz*ux;
        if((along/a)**2+(side/b)**2>1) continue;
        const key=paintKey(x,q.y,z);
        if(paint.get(key)===kind) continue;
        paint.set(key,kind); cells.push(key,x,q.y,z);
      }
    if(cells.length) event('paint',box.id,q,{coat:kind,cells});
  }
  // A linked portal on a floor panel drains the paint in its basin (the panel's solid): the cells go
  // at once, the renderer fades the pool out while the link holds. Once on each new link.
  function drainLinked(){
    const link=slots[0]&&slots[1]?slots[0].revision*1e6+slots[1].revision:0;
    if(!link||link===drainedLink) return;
    drainedLink=link;
    for(const {host:h} of slots){
      const box=h.normal[1]>.5&&fixed.find(s=>s.id===h.solid);
      if(!box) continue;
      const yk=Math.round(box.max[1]*100), c=PAINT.cell, cells=[];
      for(const key of paint.keys()){
        const [y,i,j]=key.split(':').map(Number), x=(i+.5)*c, z=(j+.5)*c;
        if(y!==yk||x<box.min[0]||x>box.max[0]||z<box.min[2]||z>box.max[2]) continue;
        paint.delete(key); cells.push(key,x,box.max[1],z);
      }
      if(cells.length) event('drain',box.id,v(h.center),{cells});
    }
  }
  function pour(){
    drainLinked();
    for(const tap of taps){
      const {def,blobs}=tap;
      tap.acc+=def.rate*DT;
      for(;tap.acc>=1;tap.acc--){
        // the outlet wanders slowly (low-passed noise) so the stream sways as one rope, not a spray
        tap.wx+=(rand()-.5-tap.wx)*.06; tap.wz+=(rand()-.5-tap.wz)*.06;
        const dir=v(def.direction).normalize(), w=5*(def.spread??.12);
        const blob={p:v(def.position).add(new Vector3(tap.wx*w,0,tap.wz*w)),
          vel:dir.multiplyScalar(def.speed??1).add(new Vector3(tap.wx*.36,(rand()-.5)*.12,tap.wz*.36)),age:0,screened:false,kind:def.kind,tap};
        if(blobs.length<PAINT.blobs) blobs.push(blob); else blobs[tap.next++%PAINT.blobs]=blob;
      }
      for(let k=blobs.length-1;k>=0;k--) if(!moveBlob(blobs[k])) blobs.splice(k,1);
    }
  }
  // One tick of a paint blob: falls, passes grates, crosses
  // linked openings like a body, and paints the floor top it lands on. false = gone.
  const drenched={bounce:-1,speed:-1};
  function moveBlob(b){
    b.age+=DT;
    if(b.age>PAINT.life||b.p.y< -4) return false;
    b.vel.y-=G*DT;
    const step=b.vel.clone().multiplyScalar(DT);
    if(slots.every(Boolean)) for(const a of slots){
      const h=a.host, d=distance(b.p,h), dn=step.dot(v(h.normal));
      if(d<0||dn>=0||d+dn>0) continue;
      const q=b.p.clone().addScaledVector(step,d/-dn);
      if(!inOpening(q,h)) continue;
      const i=slots.indexOf(a), c=slots[1-i];
      b.p.copy(mapPoint(i,q)).addScaledVector(v(c.host.normal),.002);
      b.vel.fromArray(mapVector(a.pose,c.pose,b.vel.toArray()));
      b.screened=false;
      return true;
    }
    // a blob that passes through the player drenches them (once per blob, once per coat a tick);
    // it keeps falling, so standing under a tap never changes where paint lands
    if(!b.screened&&!b.wet){
      const x=b.p.x+step.x-player.p.x, y=b.p.y+step.y-player.p.y, z=b.p.z+step.z-player.p.z;
      if(Math.abs(x)<dims[0]+.06&&Math.abs(y)<dims[1]+.06&&Math.abs(z)<dims[2]+.06){
        b.wet=true;
        if(drenched[b.kind]!==tick){drenched[b.kind]=tick;event('drenched','player',b.p,{coat:b.kind});}
      }
    }
    // Most drops move a few centimetres while the room spans many metres.
    // Reject distant solids before the slab sweep, keeping its -EPS time margin.
    const {x,y,z}=b.p, pad=EPS*(1+Math.max(Math.abs(step.x),Math.abs(step.y),Math.abs(step.z)));
    const x0=x+Math.min(0,step.x)-pad, x1=x+Math.max(0,step.x)+pad;
    const y0=y+Math.min(0,step.y)-pad, y1=y+Math.max(0,step.y)+pad;
    const z0=z+Math.min(0,step.z)-pad, z1=z+Math.max(0,step.z)+pad;
    let hit=null;
    for(const box of solids){
      if(box.min[2]>z1||box.max[2]<z0||box.min[0]>x1||box.max[0]<x0||box.min[1]>y1||box.max[1]<y0) continue;
      const h=sweep(b.p,step,[0,0,0],box);
      if(!h) continue;
      if(isGrate(box)){ b.screened=true; continue; }
      if(!hit||h.t<hit.t) hit={...h,box};
    }
    if(!hit){ b.p.add(step); return true; }
    b.p.addScaledVector(step,hit.t);
    // Every landing splashes; only fresh cells repaint (under a grate too: it pools in the sump).
    event('splash',hit.box.id,b.p,{coat:b.kind});
    if(hit.axis==='y'&&b.vel.y<0) splat(b.p,b.vel,b.kind,hit.box,b.tap);
    return false;
  }
  function blobList(){
    const all=taps.flatMap(t=>t.blobs), out=new Float32Array(all.length*7);
    all.forEach((b,i)=>{out.set([b.p.x,b.p.y,b.p.z,b.vel.x,b.vel.y,b.vel.z,b.kind==='speed'?1:0],i*7);});
    return out;
  }
  // ---------- beams ----------
  function traceBeams(){
    beams=[]; touching=false;
    for(const r of receivers) if(!r.latch) r.lit=false;
    const cellBox=cell?.phase==='free'?(()=>{const h=cellHalf(cell.q);return {id:seed.id,min:xyz.map((k,i)=>cell.p[k]-h[i]),max:xyz.map((k,i)=>cell.p[k]+h[i])};})():null;
    const body={min:xyz.map((k,i)=>player.p[k]-dims[i]),max:xyz.map((k,i)=>player.p[k]+dims[i])};
    for(const e of emitters){
      let o=v(e.position), d=v(e.direction).normalize();
      for(let hop=0;hop<BEAM.hops;hop++){
        const ray=d.clone().multiplyScalar(BEAM.range);
        let t=1, end='open', box=null;
        for(const s of [...solids,...(cellBox?[cellBox]:[]),...bots.map(boxOf)]){
          if(isGrate(s)||s.surface==='glass') continue;
          const h=segmentBox(o,ray,s);
          if(h&&h[0]>1e-6&&h[0]<t){t=h[0];end='solid';box=s;}
        }
        let portal=null;
        if(slots.every(Boolean)) for(const a of slots){
          const h=a.host, dist=distance(o,h), dn=ray.dot(v(h.normal));
          if(dist<0||dn>=0) continue;
          const tp=dist/-dn;
          if(tp<=t+1e-6&&inOpening(o.clone().addScaledVector(ray,tp),h)){t=tp;portal=a;}
        }
        // a robot stops the beam; a live one burns out and falls
        if(!portal&&box?.body?.def){end='robot';knock(box.body,d,'beam');}
        const q=o.clone().addScaledVector(ray,t);
        if(segmentBox(o,ray.clone().multiplyScalar(t),body)) touching=true;
        const lit=!portal&&receivers.find(r=>q.distanceTo(v(r.position))<=r.radius);
        if(lit) lit.lit=true;
        beams.push({from:o.toArray(),to:q.toArray(),end:portal?'portal':lit?'receiver':box?.id===seed.id?'cell':end});
        if(!portal) break;
        const i=slots.indexOf(portal), c=slots[1-i];
        o=mapPoint(i,q).addScaledVector(v(c.host.normal),.002);
        d=v(mapVector(portal.pose,c.pose,d.toArray())).normalize();
      }
    }
    if(touching){
      contact+=DT; clearFor=0;
      if(contact>=BEAM.lethal){
        if(held) release();
        contact=0; touching=false;
        const from=lastSight();
        respawn(); died=true; event('burned','player',player.p,{from});
      }
    }else if((clearFor+=DT)>=BEAM.recover) contact=0;
  }
  // Eye pose just before a respawn, for the death and respawn transition.
  const lastSight=()=>({position:eye().toArray(),quaternion:player.q.toArray()});
  function step(input={}){
    if(input.resetPressed) return reset();
    // Without lifts the run freezes on the win; with them it runs until the exit cab has gone.
    events=[]; if(boss?.failed||(won&&(!lifts||cabs.exit.phase==='gone')))return snapshot();
    tick++;
    stepLifts();
    solids=[...fixed,...doorBoxes(),...liftBoxes(),...swingBoxes()];
    yaw+=input.yawDelta||0; pitch=clamp(pitch+(input.pitchDelta||0),-1.56,1.56);
    player.q.copy(orientation(yaw,pitch));
    // A riding player can look around; moving, jumping, firing and grabbing wait.
    const riding=!!carrier();
    if(riding) input={};
    if(input.fireSlot===0||input.fireSlot===1) fire(input.fireSlot);
    if(input.closePressed) closePortals();
    if(input.usePressed)use();
    const coat=player.grounded?paintAt(player.p.x,player.p.y-dims[1],player.p.z):null;
    const slow=(touching?BEAM.slow:1)*security.slow()*(boss?boss.slow():1), cap=RUN*slow*(coat==='speed'?PAINT.speed:1);
    const wish=new Vector3(input.moveX||0,0,-(input.moveZ||0)).clampLength(0,1)
      .applyAxisAngle(new Vector3(0,1,0),yaw).multiplyScalar(cap);
    if(player.grounded){
      const horizontal=player.velocity.clone().setY(0);
      // Speed paint accelerates hard. Past the cap off the paint, momentum bleeds slowly while the
      // player keeps pushing along it; letting go or turning back grips at once.
      const carrying=horizontal.length()>cap+.01&&wish.dot(horizontal)>0;
      const accel=coat==='speed'?PAINT.speedAccel:carrying?PAINT.slide:GROUND_ACCEL;
      player.velocity.add(wish.sub(horizontal).clampLength(0,accel*DT));
      if(input.jumpPressed){
        player.velocity.y=JUMP*(coat==='bounce'?PAINT.bounce:1);
        if(coat) event('coatJump','player',player.p.clone().setY(player.p.y-dims[1]),{coat});
      }
    }else if(wish.lengthSq()>0){
      // Air control only adds speed up to RUN along the wish; it never clamps launch velocity.
      const speed=wish.length(), dir=wish.divideScalar(speed), add=speed-player.velocity.dot(dir);
      if(add>0) player.velocity.addScaledVector(dir,Math.min(add,AIR_ACCEL*DT));
    }
    // a launch pad under grounded feet throws the player on its fixed arc (held things come along)
    if(player.grounded&&!riding) for(const L of launchers){
      const [x,y,z]=L.position;
      if(Math.hypot(player.p.x-x,player.p.z-z)>L.radius||Math.abs(player.p.y-dims[1]-y)>.05) continue;
      const T=L.time, foot=player.p.clone().setY(player.p.y-dims[1]);
      player.velocity.set((L.target[0]-foot.x)/T,(L.target[1]-foot.y)/T+G*T/2,(L.target[2]-foot.z)/T);
      player.grounded=false;
      event('launch',L.id,L.position,{target:L.target,time:T});
      break;
    }
    if(!ride()) move(player);
    if(held) carry();
    if(cell?.phase==='free'&&held!==cell&&support===0) move(cell);
    for(const r of bots) if(r.drop){
      if(r===held){r.drop=null;continue;} // caught on the way down: carried like any robot
      r.drop.t+=DT; dropTo(r);
    }
    for(const r of bots) if(r!==held&&!r.lost&&!r.drop) move(r);
    bots.forEach(r=>{const i=r.index;
      if(!r.lost&&!inside(r.p,bounds)){r.lost=true;r.velocity.set(0,0,0);security.down(i,'lost');}
      const up=upOf(r);
      if(up<ROBOT.upright&&!r.knocked){r.knocked=true;security.down(i,'tipped');}
      // the head sees from its sensor slit; it is armed only standing still on its wheels
      const s=v(ROBOT.sensor).applyQuaternion(r.q).add(r.p);
      security.place(i,s.toArray(),headingOf(r),r!==held&&r.grounded&&!r.tipping&&!r.drop&&up>.95);
    });
    if(!riding&&((water&&inside(player.p,water))||player.p.y< -3)){
      if(held)release();
      const from=lastSight(), cause=water&&inside(player.p,water)?'water':'pit';
      respawn();died=true;event('fall','player',player.p,{from,cause});
    }
    if(cell?.phase==='free'){
      if(water&&inside(cell.p,water)) trigger('water');
      else if(!inside(cell.p,bounds)) trigger('lost');
    }
    // A supported cell rides the moving plate until lifted. Its bottom can
    // sit below the adjacent deck without the deck collider ejecting it.
    const lift=cell&&cellHalf(cell.q)[1];
    const onPad=pad&&cell?.phase==='free'&&!held&&cell.grounded&&Math.abs(cell.p.y+(support?padDepth:0)-pad.position[1]-lift)<.01&&
      Math.hypot(cell.p.x-pad.position[0],cell.p.z-pad.position[2])<=pad.radius;
    support=onPad?support+1:0;
    pour();
    traceBeams();
    for(const c of checkpoints) if(checkpoint!==c&&inside(player.p,c)){checkpoint=c;event('checkpoint',c.id,c.position);}
    const inField=(p,h)=>fields.find(f=>overlaps(p,h,f));
    if(cell&&cell.phase!=='tube'){const f=inField(cell.p,cellHalf(cell.q)); if(f) trigger('field');}
    for(const r of bots) if(!r.lost&&!r.knocked&&inField(r.p,halfOf(r))){
      if(held===r) release();
      knock(r,r.velocity.clone(),'field'); // fried: down for good wherever it lands
    }
    const passing=fields.find(f=>overlaps(player.p,dims,f))??null; // every pass is felt (src/fx/screen.js), portals or not
    if(passing&&passing!==fieldIn) event('fieldPass',passing.id,player.p);
    fieldIn=passing;
    for(const f of fields) if(slots.some(Boolean)&&overlaps(player.p,dims,f)){
      if(heldThrough!==null) release();
      for(const i of [0,1]) if(slots[i]){slots[i]=null;event('closed','player',player.p,{slot:i,field:f.id});}
      event('fieldCleared',f.id,player.p);
    }
    // Check the unheld projectile before the dispenser advances. A hit can
    // cancel the shield and the next cell follows the normal replacement cycle.
    if(boss&&!died){
      const killed=boss.step(DT,player.p,dims,solids,won);
      checkLasers();
      // Let the last wall collapse in view. A simultaneous death would
      // otherwise leave the respawn blackout frozen behind the retry menu.
      if(boss.failed){
        // Out of time: the ceiling comes down on the player (the screen plays it; there is no respawn).
        if(boss.collapsed){if(held) release();event('crushed','player',player.p,{from:lastSight()});}
        return snapshot();
      }
      if(killed){
        if(held) release();
        const from=lastSight();
        respawn(); died=true; event('shocked','player',player.p,{from,by:'boss',cause:killed});
      }else if(cell?.phase==='free'&&held!==cell&&boss.impact(cell)){
        if(supplies) selectSupply(stations[boss.station].supply);
        trigger('boss');
      }
    }
    if(boss&&!died) stepWave();
    // security units: bolts land on the eye's level, a hand under it (the held cell sits there)
    if(security.step(DT,target())){
      if(held) release();
      const from=lastSight();
      const by=security.by;
      respawn(); died=true; security.calm(); event('shocked','player',player.p,{from,by});
    }
    // Power needs every source the room has: the pad (if any) and every beam receiver.
    const want=(!boss||boss.dead)&&(!pad||support>=12)&&receivers.every(r=>r.lit);
    if(powered!==want){
      powered=want;event(powered?'powered':'unpowered',(pad??receivers[0]??door).id,(pad??receivers[0]??door).position);
    }
    // the pad sinks once it holds the cell (whatever else the room still needs)
    const padLive=!!pad&&support>=12;
    if(pad) padDepth=clamp(padDepth+(padLive?1:-1)*DT*.3,0,.04);
    if(swing){
      swingFraction=clamp(swingFraction+((swing.needsPower?powered:padLive)?1:-1)*DT/swing.time,0,1);
      for(const i of [0,1]){
        const k=swingHosts.indexOf(slots[i]?.host.id);
        if(k>=0&&swingFraction!==k){slots[i]=null;event('closed','player',player.p,{slot:i,swing:swing.id});}
      }
    }
    if(onPad){cell.p.y=pad.position[1]+lift-padDepth;cell.velocity.set(0,0,0);}
    const blocked=[player,cell,...bots].some(b=>b&&Math.abs(b.p.x-door.position[0])<door.width/2+.31&&
      Math.abs(b.p.z-door.position[2])<leafDepth/2+.31);
    if(powered||!blocked){
      doorTicks=clamp(doorTicks+(powered?1:-1),0,SLIDE_START+SLIDE_TICKS);
      doorFraction=eased((doorTicks-SLIDE_START)/SLIDE_TICKS);
    }
    dispense();
    if(!won&&inside(player.p,exit)){won=true;event('won',exit.id,player.p);}
    // a death resets the room: the cell goes back to its dispenser, both portals close and the floors are wiped (the
    // tubes keep pouring, so linked paint builds up again; a new paintEpoch clears the renderer)
    if(died){
      boss?.recover(); sleepWave();
      died=false; trigger('death'); paint=new Map(); paintEpoch++; drainedLink=0;
      for(const tap of taps) tap.blobs.length=0; // paint in flight goes too: nothing lands after the wipe
      for(const i of [0,1]) if(slots[i]){slots[i]=null;event('closed','player',player.p,{slot:i,death:true});}
    }
    return snapshot();
  }
  reset();
  return {reset,snapshot,step,colliders:()=>({solids:solids.length,blockers:blockers().map(b=>b.id)})};
}
