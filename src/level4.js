// Overload. The raised outlets face the central drum. The feed doubles as
// cover, with a clear sightline to the outlets from the throwing stripe.
const solids=[], hosts=[];
const box=(id,surface,min,max,extra={})=>solids.push({id,surface,min,max,...extra});
const wall=(id,min,max)=>box(id,'wall',min,max);
const deck=(id,min,max)=>box(id,'deck',min,max);
const pane=(id,min,max)=>box(id,'glass',min,max,{kit:true,glass:{state:'cracked',cracks:2,bays:3,seed:51}});
// Reuse the recessed panel and walkable grate from Breach. Cut the deck
// around each sump so shots and gel reach the white surface below.
const pourers = [['speed',-9.6],['bounce',7]].map(([kind,x])=>({
  id:kind,kind,position:[x,4,6],direction:[0,-1,0],rate:22,speed:1,spread:.12,
}));
const north=4.5, south=7.5, half=1.6;
deck('deck.arena',[-14,-1,-14],[14,0,north]);
deck('deck.south',[-14,-1,south],[14,0,14]);
let start=-14;
for(const {kind,position:[x,,z]} of pourers){
  deck('deck.before.'+kind,[start,-1,north],[x-half,0,south]);
  start=x+half;
  const solid='sump.'+kind;
  deck(solid,[x-half,-1,north],[x+half,-.55,south]);
  box('grate.'+kind,'grate',[x-half,-.06,north],[x+half,0,south]);
  hosts.push({id:'gel.'+kind,solid,grated:true,center:[x,-.55,z],normal:[0,1,0],right:[1,0,0],up:[0,0,-1],width:3,height:2.9});
}
deck('deck.east',[start,-1,north],[14,0,south]);
box('ceiling','ceiling',[-14,12,-14],[14,12.5,14]);
wall('east',[14,-1,-14],[14.5,12,14]);
wall('west.lower',[-14.5,-1,-14],[-14,2,14]);
wall('west.top',[-14.5,11,-14],[-14,12,14]);
wall('west.n',[-14.5,2,-14],[-14,11,-9]);
wall('west.s',[-14.5,2,6],[-14,11,14]);
box('fracture','prop',[-14.5,2,-9],[-14,11,6]);
wall('north.w',[-14.5,-1,-14.5],[-1,12,-14]);
wall('north.e',[1,-1,-14.5],[14.5,12,-14]);
wall('north.header',[-1,3,-14.5],[1,12,-14]);
wall('south.w',[-14.5,0,14],[-4,12,14.5]);
wall('south.e',[4,0,14],[14.5,12,14.5]);
wall('south.header',[-4,4,14],[4,12,14.5]);
pane('lab.window',[-1.8,0,14],[1.8,3.98,14.1]);
deck('lab.deck',[-9,-1,14],[9,0,19]);
deck('lab.w',[-9,-1,19],[-1,0,22]);
deck('lab.e',[1,-1,19],[9,0,22]);
deck('lab.back',[-1,-1,21],[1,0,22]);
box('lift.arrival.floor','prop',[-1,-.25,19],[1,0,21]);
box('lab.roof','ceiling',[-9,4,14],[9,4.5,22]);
wall('lab.end',[-9,0,22],[9,4,22.5]);
for(const s of [-1,1]){
  const x=s*4;
  pane('lab.glass.'+s,[x-.06,0,14.5],[x+.06,4,22]);
  wall('lab.side.'+s,[s*9-.2,0,14],[s*9+.2,4,22]);
  box('baffle.'+s,'trim',[s*7-1.2,0,8.4],[s*7+1.2,3.2,9.2]);
  box('shield.'+s,'trim',[s*7-1.2,0,-9.2],[s*7+1.2,2.7,-8.4]);
}
deck('vestibule.floor',[-1,-.5,-15.5],[1,0,-14]);
box('lift.exit.floor','prop',[-1,-.25,-18],[1,0,-15.5]);
wall('vestibule.west',[-1.5,-.5,-18],[-1,3.5,-14.5]);
wall('vestibule.east',[1,-.5,-18],[1.5,3.5,-14.5]);
wall('vestibule.back',[-1,-.5,-18.5],[1,3.5,-18]);
box('vestibule.roof','ceiling',[-1,3,-18],[1,3.5,-14.5]);
function panel(id,center,normal){
  const [x,y,z]=center,[a,,c]=normal;
  const w=a ? .5 : 1.2, d=c ? .5 : 1.2;
  box('panel.'+id,'trim',[x-a*.5-w,y-1.4,z-c*.5-d],[x-a*.5+w,y+1.4,z-c*.5+d]);
  hosts.push({id,solid:'panel.'+id,center,normal,right:[c,0,-a],up:[0,1,0],width:2.4,height:2.8});
}
// A pair of outward-facing launch walls flanks each dispenser.
const stations = [-1,1,-1,1].map((side,i)=>{
  const feed=['feed','feedEast','feedWest','feedNE'][i];
  const name=['SW','SE','NW','NE'][i], z=i<2?3.3:-3.3;
  panel(feed,[side*8,1.4,z],[side,0,0]);
  return {x:side*12,z,name,feed,supply:side>0?1:0};
});
const supplies = [-1,1].map((side,i)=>{
  const name=i?'East':'West';
  const tubeId=i?'dispenser.tube.'+name:'dispenser.tube';
  const pedestalId=i?'button.pedestal.'+name:'button.pedestal';
  const drop=side*12.7, cap=side*11.3;
  box(pedestalId,'prop',[cap-.22,0,-.22],[cap+.22,.95,.22]);
  box(tubeId,'prop',[drop-.45,3,-.45],[drop+.45,9.12,.45]);
  return {x:drop,name,tubeId,pedestalId,button:{id:pedestalId,position:[cap,1,0],radius:.16,reach:1.8},
    dispenser:{id:tubeId,position:[drop,3,0],radius:.45,top:9.12}};
});
panel('right',[5.5,5.6,0],[-1,0,0]);
panel('left',[-5.5,5.6,0],[1,0,0]);
panel('rear',[0,5.6,-5.5],[0,0,1]);
box('boss.base','prop',[-2,0,-2],[2,1,2]);
// Reinforcement ducts: a floor-level return box (the boot) under a riser that drops down the wall
// from y DUCT.top. mouth = the floor point at the grille face, normal into the room. Solids: the
// riser, the boot's roof, the boot's side cheeks, and a cover over the mouth that the sim drops when the duct bursts.
// Drawn by src/chamber/ducts.js; the boot is 1.44 m wide and 1.45 m high inside, room for a robot.
export const DUCT={depth:1.4,half:.78,inner:.72,mouth:1.45,top:4.85,riser:[.56,.95]};
// wall = the wall-face point under the duct, normal = into the room (axis-aligned) → {solids, duct}
export function ductParts(id,[wx,wz],[nx,nz],robot){
  const at=(x,y,z)=>[wx+Math.abs(nz)*x+nx*z,y,wz+Math.abs(nx)*x+nz*z], solids=[];
  const part=(name,[x0,x1],[y0,y1],[z0,z1])=>{const a=at(x0,y0,z0),b=at(x1,y1,z1);
    solids.push({id:id+'.'+name,surface:'prop',min:a.map((v,i)=>Math.min(v,b[i])),max:a.map((v,i)=>Math.max(v,b[i]))});};
  const {depth:D,half:H,inner:I,mouth:M,top:T}=DUCT;
  part('riser',[-DUCT.riser[0],DUCT.riser[0]],[M,T],[0,DUCT.riser[1]]);
  part('roof',[-H,H],[M,M+.1],[0,D]);
  part('cheek.l',[-H,-I],[0,M],[0,D]);
  part('cheek.r',[I,H],[0,M],[0,D]);
  part('cover',[-I,I],[0,M],[D-.06,D]);
  return {solids,duct:{id,mouth:at(0,0,D),normal:[nx,0,nz],cover:id+'.cover',...(robot&&{robot})}};
}
// The robot an armed duct holds, waiting inside it. Slower to lock than chamber 3's (windup 1.6 s, SENTRY 1.1).
export const ductRobot=(d,i,extra)=>({id:d.robot,position:[d.mouth[0]-d.normal[0]*.6,0,d.mouth[2]-d.normal[2]*.6],
  yaw:Math.atan2(-d.normal[0],-d.normal[2]),pitch:0,arc:1.35,period:7,phase:i*2,fov:.42,range:24,windup:1.6,dormant:true,...extra});
const ducts=[['duct.north',[4.5,-14],[0,1],'R0'],['duct.east',[14,-6],[-1,0],'R1'],['duct.south',[14,9],[-1,0]]].map(a=>{
  const {solids:parts,duct}=ductParts(...a);
  solids.push(...parts);
  return duct;
});
const robots=ducts.filter(d=>d.robot).map((d,i)=>ductRobot(d,i));
export const level={
  id:'relay-overload',title:'Overload',solids,hosts,
  boss:{center:[0,4,0],radius:2.3,activateZ:13,strikeRadius:1.5,sequence:['right','left','rear']},
  spawn:{id:'spawn',position:[0,0,20],yaw:0},
  blast:{position:[-14,5,0],radius:17},
  spaces:[{id:'arena',min:[-14,0,-14],max:[14,12,14]},{id:'lab',min:[-9,0,14],max:[9,4,22]}],
  rooms:[{id:'control',kind:'optics',front:[1,0,0],min:[-9,0,14.5],max:[-4,4,22]},{id:'research',kind:'office',front:[-1,0,0],min:[4,0,14.5],max:[9,4,22]}],
  cell:{id:'cell',position:[-12.7,.3,0],size:.6,stocked:true},
  stations,supplies,button:supplies[0].button,dispenser:supplies[0].dispenser,
  checkpoints:[{id:'cp.bay',min:[-14,0,-14],max:[14,12,13],position:[0,0,12],yaw:0}],
  fields:[-1,1].map(s=>({id:'recycle.'+s,min:[s*4.7-.12,0,5.2],max:[s*4.7+.12,3.5,7.7]})),
  pourers,
  robots,reinforce:{warn:1,inset:.6,roll:1.9,speed:1.4,ducts},
  launchers:[{id:'flight',position:[10.6,0,12.2],radius:.75,target:[10.6,0,-9],time:1.65},
    {id:'return',position:[-10.6,0,-12.2],radius:.75,target:[-10.6,0,9],time:1.65}],
  triggers:[{id:'exit',kind:'exit',min:[-1,0,-18],max:[1,2,-16.5]}],
  lifts:{arrival:{id:'lift.arrival',floor:[0,0,20],size:[2,2],door:-1,solid:'lift.arrival.floor',throat:.6},
    exit:{id:'lift.exit',floor:[0,0,-16.75],size:[2,2.5],rearClearance:.5,door:1,solid:'lift.exit.floor',throat:.6,well:.4}},
  door:{id:'door',position:[0,0,-14.25],width:2,height:3,depth:.5,leafDepth:.12,normal:[0,0,1]},
};
