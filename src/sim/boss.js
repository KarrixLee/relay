import { Vector3 } from 'three';

// The lock freezes in world space. Fire holds that line briefly, then sweeps
// sideways. The same clipped ray drives the rendered beam and player damage.
// Contact scorches: the player slows (up to SCORCH.slow) and recovers over SCORCH.fade s.
export const SCORCH = { slow: .55, fade: 1.1 };
export function createBoss({ center, radius, activateZ, strikeRadius, sequence }, { event, segmentBox, breakCover, stations }) {
  const origin = new Vector3(...center), lock = new Vector3(), end = new Vector3();
  const ray = new Vector3(), up = new Vector3(0, 1, 0);
  let hp, phase, time, shock, grace, scorch = 0;
  const strikes = [];
  const station = () => Math.min(2, 3 - hp);
  const feed = () => stations?.[station()]?.feed;
  // The horizontal laser respects cover. The ceiling capacitors independently
  // sample a stationary target, then discharge there after a full warning.
  function updateStrikes(player, half, solids) {
    if (!strikeRadius || (phase !== 'aim' && phase !== 'fire')) return false;
    const clock = phase === 'aim' ? time - duration() : time;
    const next = .12 + strikes.length * .7;
    if (strikes.length < 4 - hp && next - clock <= .8 + 1e-9) {
      const {x, z} = player;
      let y = 0;
      for (const box of solids) {
        if (x >= box.min[0] && x <= box.max[0] && z >= box.min[2] && z <= box.max[2]
          && box.max[1] <= player.y - half[1] + .01) y = Math.max(y, box.max[1]);
      }
      strikes.push({x, y, z, radius: strikeRadius, remaining: .8, at: next});
    }
    for (const strike of strikes) {
      const previous = strike.remaining;
      strike.remaining = strike.at - clock;
      if (previous > 0 && strike.remaining <= 0) {
        event('bossStrike', 'boss', [strike.x, strike.y, strike.z]);
        if (Math.hypot(player.x - strike.x, player.z - strike.z) <= strike.radius) return true;
      }
    }
    return false;
  }
  function duration() {
    if (phase === 'aim') return 2.2 + hp * .4;
    if (phase === 'fire') return 1.8;
    if (phase === 'recharge') return 5 + hp * .5;
    // Recovery doubles as the crossing window. The final trip spans two lanes.
    if (phase === 'hit') return stations ? (hp === 2 ? 4 : 6) : 1.1;
    return Infinity;
  }
  function transition(next) {
    if (next !== 'fire') strikes.length = 0;
    phase = next;
    time = 0;
    event('bossPhase', 'boss', center, {phase, hp});
  }
  function reset() {
    strikes.length = 0;
    hp = 3;
    phase = 'idle';
    shock = time = grace = scorch = 0;
    end.set(origin.x, origin.y, activateZ);
    lock.copy(end);
  }
  function recover() {
    shock = scorch = 0;
    grace = 2;
    if (hp && phase !== 'idle') transition('idle');
  }
  const locked = () => phase === 'fire' || (phase === 'aim' && time >= duration() - .8);
  function step(dt, player, half, solids) {
    grace = Math.max(0, grace - dt);
    if (phase === 'idle' && player.z < activateZ && !grace) transition('aim');
    time += dt;
    if (time + 1e-9 >= duration()) {
      transition(phase === 'aim' ? 'fire' : phase === 'fire' ? 'recharge' : 'aim');
    }
    scorch = Math.max(0, scorch - dt / SCORCH.fade);
    if (updateStrikes(player, half, solids)) return 'strike';
    let contact = false;
    if (phase === 'aim' || phase === 'fire') {
      if (!locked()) lock.copy(player);
      ray.subVectors(lock, origin);
      if (ray.lengthSq() < 1e-10) ray.set(0,-1,0);
      ray.setLength(128);
      if (phase === 'fire') {
        const sweep = Math.max(0, (time - .55) / 1.25);
        ray.applyAxisAngle(up, (hp === 2 ? -1 : 1) * sweep * (1.7 - .2 * hp));
      }
      let t = 1, obstacle;
      for (const box of solids) {
        if (box.surface === 'grate') continue;
        const hit = segmentBox(origin, ray, box);
        if (hit && hit[0] < t) { t = hit[0]; obstacle = box; }
      }
      end.copy(origin).addScaledVector(ray, t);
      if (phase === 'fire') {
        // Stop at the plate this tick. The next ray can pass through the breach.
        if (obstacle && /^(baffle|shield)\./.test(obstacle.id)) breakCover(obstacle);
        const { x, y, z } = player;
        const hit = segmentBox(origin, ray, {
          min: [x-half[0], y-half[1], z-half[2]], max: [x+half[0], y+half[1], z+half[2]],
        });
        contact = !!hit && hit[0] < t;
      }
    }
    if (contact) scorch = 1;
    shock = Math.max(0, shock + dt * (contact ? 2.5 : -1.5));
    return shock >= 1 - 1e-9 ? 'beam' : false;
  }
  function impact(cell) {
    if (!hp || phase === 'idle' || cell.p.distanceToSquared(origin) > radius * radius) return false;
    const linked = cell.transferred && (!sequence || sequence[3-hp] === cell.transferred);
    if (linked && (!stations || cell.entry === feed()) && phase === 'recharge') {
      hp--;
      event('bossHit', 'boss', cell.p, {hp});
      transition(hp ? 'hit' : 'dead');
    } else event('bossShield', 'boss', cell.p, {hp});
    return true;
  }
  return {
    reset, recover, step, impact,
    get shock() { return shock; },
    slow: () => 1 - SCORCH.slow * scorch,
    get station() { return station(); },
    get dead() { return hp === 0; },
    view: () => ({phase, hp, scorch, station: station(), feed: feed(),
      strikes: strikes.filter(s => s.remaining > -.24).map(({x,y,z,radius,remaining}) => ({x,y,z,radius,remaining})),
      outlet: sequence?.[3-hp], target: end.toArray(), locked: locked(), progress: hp ? time / duration() : 1}),
  };
}
