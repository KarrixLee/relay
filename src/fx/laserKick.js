// Applied to the freshly posed render camera only. Roll about the local Z axis
// keeps the centre ray pointing at the target. Blur fades ahead of the shake.
export function laserKick(camera, boss, reduced) {
  if (reduced || boss?.phase !== 'fire') return 0;
  const p = boss.progress;
  const impulse = Math.exp(-10 * p);
  // Every shot shakes, hit or miss: at the moment it fires about 3/4 of a cover hit's shake
  // (createBlastKick below: .079, .11, .042), then a rumble at under half that while the beam sweeps.
  const power = (.45 + .55 * impulse) * Math.min(1, (1 - p) * 14);
  camera.translateX(.06 * power * Math.sin(132 * p));
  camera.translateY(.083 * power * Math.cos(165 * p));
  camera.rotateZ(.031 * power * (.7 * Math.cos(109 * p) + .3 * Math.cos(47 * p)));
  return impulse > .03 ? impulse : 0;
}

// All times are in simulation seconds so the camera holds its pose during
// hit stop. Side detonations and falling wreckage send out successive waves.
export function createBlastKick() {
  let age = Infinity, strength = 0, finale = false;
  return (camera, frame, reduced) => {
    if (reduced) { age = Infinity; return 0; }
    age += frame.dt;
    for (const event of frame.events) {
      const death = event.kind === 'bossHit' && event.hp === 0;
      if (!death && event.kind !== 'coverBreak' && event.kind !== 'bossHit') continue;
      if (finale && age < 3.8 && !death) continue;
      const [x,y,z] = event.position;
      const p = camera.position;
      const distance = Math.hypot(p.x-x, p.y-y, p.z-z);
      strength = death ? 1 : event.kind === 'bossHit' ? .49 : .94 / (1 + distance*.04);
      age = 0;
      finale = death;
    }
    const duration = finale ? 3.8 : 1.45;
    if (age >= duration) return 0;
    let power = strength * Math.exp(-age*3.3);
    if (finale) {
      if (age >= .48) power += .81 * Math.exp(-3*(age-.48));
      if (age >= 1.1) power += .68 * Math.exp(-2.5*(age-1.1));
      if (age >= 1.95) power += .37 * Math.exp(-1.65*(age-1.95));
    }
    // The low-frequency rumble persists after the sharp zoom pulses.
    const rumble = strength * .27 * (1 - age / duration);
    const amplitude = Math.min(1.1, power + rumble) * Math.min(1, (duration-age)*5);
    camera.translateX(.079 * amplitude * Math.sin(66*age));
    camera.translateY(.11 * amplitude * (.66*Math.cos(89*age) + .34*Math.cos(37*age)));
    camera.rotateZ(.042 * amplitude * (.67*Math.cos(51*age) + .33*Math.cos(24*age)));
    return power > .2 ? 1.4 * power : 0;
  };
}
