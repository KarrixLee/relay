import {Vector3} from 'three';

// Project the active socket even when the opening petals mask the far wall.
export function createBossHud(level) {
  const meter=document.getElementById('reactor');
  const phase=meter.querySelector('span'), charge=meter.querySelector('b');
  const cells=meter.querySelectorAll('i'), mark=document.getElementById('socket');
  const warning=document.getElementById('strikeWarning'), timer=warning.querySelector('b');
  const guide=document.getElementById('stationGuide');
  const point=new Vector3();
  const labels={aim:'Tracking',fire:'Beam live',recharge:'Core exposed',hit:'Direct hit',dead:'Offline'};
  return (state,camera,active)=>{
    const b=state.boss;
    meter.hidden=!active||b.failed||b.phase==='idle'||state.won;
    const host=level.hosts.find(h=>h.id===b.outlet);
    mark.hidden=true;
    const station=level.stations[b.station];
    const [px,,pz]=state.player.position;
    const {dispenser,cell,held,slots}=state;
    let gx=station.x, gz=station.z, labelText=station.name, near=3.6;
    const raised=slots.some(s=>s?.hostId===b.outlet);
    const linked=raised && slots.some(s=>s?.hostId===b.feed);
    if(!held && !raised){
      // All three high sockets are clear from the entrance aisle.
      gx=0;
      gz=10;
      labelText='Aim here';
      near=4.5;
    }else if(linked && dispenser.state==='stocked'){
      const preferred=station.supply;
      const choice=dispenser.disabled[preferred]>0?1-preferred:preferred;
      [gx,,gz]=level.supplies[choice].button.position;
      labelText='Button';
      near=1.4;
    }else if(!held && linked){
      [gx,,gz]=cell?.position??level.supplies[dispenser.supply].dispenser.position;
      labelText='Cell';
      near=1.5;
    }
    const distance=Math.hypot(px-gx,pz-gz);
    const waiting=cell?.phase!=='free' && dispenser.disabled.every(t=>t>0);
    guide.hidden=!active||!b.hp||b.failed||waiting||distance<=near||(b.phase==='idle'&&pz>13);
    if(!guide.hidden){
      // Retain the direction even if the next bay is behind the camera.
      point.set(gx,1.25,gz).applyMatrix4(camera.matrixWorldInverse);
      const right=point.x>=0, behind=point.z>=0;
      point.applyMatrix4(camera.projectionMatrix);
      const side=behind||Math.abs(point.x)>.72;
      const arrow=side?(right?'→':'←'):'↓';
      const label=arrow+' '+labelText+' · '+Math.round(distance)+' m';
      if(guide.textContent!==label)guide.textContent=label;
      guide.style.left=(side?(right?86:14):50+point.x*50)+'%';
      // Keep the marker clear of the reticle as the player turns into a lane.
      const height=side?52:Math.min(78,Math.max(26,33-point.y*50));
      guide.style.top=(!side && Math.abs(point.x)<.35 && height>38 && height<62 ? 36 : height)+'%';
    }
    let remaining=Infinity;
    if(!meter.hidden){
      const [x,,z]=state.player.position;
      for(const s of b.strikes){
        if(s.remaining>0 && s.remaining<remaining && Math.hypot(x-s.x,z-s.z)<=s.radius)remaining=s.remaining;
      }
    }
    warning.hidden=remaining===Infinity;
    if(!warning.hidden)guide.hidden=true;
    if(!warning.hidden)timer.style.transform='scaleX('+Math.min(1,remaining/.8)+')';
    if(meter.hidden)return;
    const danger=b.phase==='fire'||b.locked;
    const text=b.phase==='aim'&&b.targetSupply!=null
      ? level.supplies[b.targetSupply].name+' button · '+(b.locked?'Locked':'Tracking')
      : b.phase==='aim'&&b.locked?'Locked':labels[b.phase];
    if(phase.textContent!==text)phase.textContent=text;
    meter.style.color=danger?'#ff7651':b.phase==='aim'?'#ffc55b':'#68fff2';
    for(let i=0;i<cells.length;i++)cells[i].style.opacity=i<b.hp?'1':'.18';
    charge.style.transform='scaleX('+(b.phase==='aim'?b.progress:1-b.progress)+')';
    if(!host||held||raised)return;
    point.fromArray(host.center).project(camera);
    if(point.z<0||point.z>1||Math.abs(point.x)>.97||Math.abs(point.y)>.95)return;
    mark.hidden=false;
    mark.style.left=(50+50*point.x)+'%';
    mark.style.top=(50-50*point.y)+'%';
  };
}
