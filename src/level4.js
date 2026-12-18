// Overload. The raised outlets face the central drum. The feed doubles as
// cover, with a clear sightline to the outlets from the throwing stripe.
const solids=[], hosts=[];
const box=(id,surface,min,max,extra={})=>solids.push({id,surface,min,max,...extra});
const wall=(id,min,max)=>box(id,'wall',min,max);
const deck=(id,min,max)=>box(id,'deck',min,max);
const pane=(id,min,max)=>box(id,'glass',min,max,{kit:true,glass:{state:'cracked',cracks:2,bays:3,seed:51}});
deck('deck.arena',[-14,-1,-14],[14,0,14]);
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
  box('baffle.'+s,'trim',[s*7-1.2,0,3.8],[s*7+1.2,3.2,4.6]);
  box('shield.'+s,'trim',[s*7-1.2,0,-5.5],[s*7+1.2,2.7,-4.7]);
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
// The run behind the field ends (z > 7.7) connects the three throwing lanes.
const stations = [0,9,-9].map((x,i)=>{
  const feed=['feed','feedEast','feedWest'][i], name=['Center','East','West'][i];
  const side=x>0?1:-1;
  const tubeId=i?'dispenser.tube.'+name:'dispenser.tube';
  const pedestalId=i?'button.pedestal.'+name:'button.pedestal';
  const drop=x+side*1.55, cap=x+side*2.95;
  panel(feed,[x,1.4,8],[0,0,1]);
  box(pedestalId,'prop',[cap-.22,0,11.18],[cap+.22,.95,11.62]);
  box(tubeId,'prop',[drop-.45,3,10.95],[drop+.45,12,11.85]);
  return {x,name,feed,tubeId,button:{id:pedestalId,position:[cap,1,11.4],radius:.16,reach:1.8},
    dispenser:{id:tubeId,position:[drop,3,11.4],radius:.45,top:12}};
});
panel('right',[5.5,5.6,0],[-1,0,0]);
panel('left',[-5.5,5.6,0],[1,0,0]);
panel('rear',[0,5.6,-5.5],[0,0,1]);
box('boss.base','prop',[-2,0,-2],[2,1,2]);
export const level={
  id:'relay-overload',title:'Overload',solids,hosts,
  boss:{center:[0,4,0],radius:2.3,activateZ:13,strikeRadius:1.5,sequence:['right','left','rear']},
  spawn:{id:'spawn',position:[0,0,20],yaw:0},
  blast:{position:[-14,5,0],radius:17},
  spaces:[{id:'arena',min:[-14,0,-14],max:[14,12,14]},{id:'lab',min:[-9,0,14],max:[9,4,22]}],
  rooms:[{id:'control',kind:'optics',front:[1,0,0],min:[-9,0,14.5],max:[-4,4,22]},{id:'research',kind:'office',front:[-1,0,0],min:[4,0,14.5],max:[9,4,22]}],
  cell:{id:'cell',position:[-1.55,.3,11.4],size:.6,stocked:true},
  stations,button:stations[0].button,dispenser:stations[0].dispenser,
  checkpoints:[{id:'cp.bay',min:[-14,0,-14],max:[14,12,13],position:[0,0,12],yaw:0}],
  fields:[-1,1].map(s=>({id:'recycle.'+s,min:[s*4.7-.12,0,5.2],max:[s*4.7+.12,3.5,7.7]})),
  pourers:[{id:'speed',kind:'speed',position:[-11.5,4,6],direction:[0,-1,0],rate:22,speed:1,spread:.12},
    {id:'bounce',kind:'bounce',position:[7,4,6],direction:[0,-1,0],rate:22,speed:1,spread:.12}],
  launchers:[{id:'flight',position:[12,0,8],radius:.75,target:[12,0,-9],time:1.65}],
  triggers:[{id:'exit',kind:'exit',min:[-1,0,-18],max:[1,2,-16.5]}],
  lifts:{arrival:{id:'lift.arrival',floor:[0,0,20],size:[2,2],door:-1,solid:'lift.arrival.floor',throat:.6},
    exit:{id:'lift.exit',floor:[0,0,-16.75],size:[2,2.5],rearClearance:.5,door:1,solid:'lift.exit.floor',throat:.6,well:.4}},
  door:{id:'door',position:[0,0,-14.25],width:2,height:3,depth:.5,leafDepth:.12,normal:[0,0,1]},
};
