// Consume the hit stop in real time. Discard frozen time instead of letting
// simulation steps catch up and skip over the blast when motion resumes.
// The killing blow then plays in slow motion, easing back to full speed.
const SLOW=1.6, FLOOR=.28;
export function createImpact() {
  let hold=0, age=Infinity, intensity=0, slow=0;
  function reset(){hold=0; age=Infinity; intensity=0; slow=0;}
  return {
    reset,
    advance(dt, calm){
      if(calm) reset();
      age+=dt;
      const frozen=Math.min(dt,hold);
      hold-=frozen;
      const rest=dt-frozen;
      if(!slow) return rest;
      const k=1-slow/SLOW;
      slow=Math.max(0,slow-rest);
      return rest*(FLOOR+(1-FLOOR)*k*k);
    },
    trigger(events){
      for(const e of events){
        const core=e.kind==='bossHit';
        if(!core && e.kind!=='coverBreak')continue;
        const final=core && e.hp===0;
        const amount=final ? 1 : core ? .58 : .65;
        if(age<.35 && amount<=intensity)continue;
        intensity=amount;
        hold=final ? .19 : core ? .065 : .115;
        if(final) slow=SLOW;
        age=0;
      }
    },
    strength(){return age<.85 ? intensity*Math.exp(-age*4.8) : 0;}
  };
}
