import { Vector3 } from 'three';

// The lock freezes in world space. Fire holds that line briefly, then sweeps
// sideways. The same clipped ray drives the rendered beam and player damage.
// Contact scorches: the player slows (up to SCORCH.slow) and recovers over SCORCH.fade s.
export const SCORCH = { slow: .55, fade: 1.1 };
// Once the core dies the room comes down: ESCAPE_DELAY s later (its explosion, then a quiet beat)
// the alarm starts, and the player has ESCAPE s to reach the exit lift or the chamber fails.
export const ESCAPE = 10, ESCAPE_DELAY = 8;
export function createBoss({ center, radius, activateZ, strikeRadius, sequence }, { event, segmentBox, breakCover, stations, supplies }) {
  const origin = new Vector3(...center), lock = new Vector3(), end = new Vector3();
  const ray = new Vector3(), up = new Vector3(0, 1, 0);
  let hp, phase, time, shock, grace, scorch = 0, escape = ESCAPE, collapsed = false;
  const strikes = [];
  let discharge, firing;
  const durability = stations?.map(() => 5) ?? [];
  const struck = new Set();
  let targetSupply = null, failed = false;
  function station() {
    const first = Math.min(2, 3 - hp);
    for (let offset = 0; offset < durability.length; offset++) {
      const i = (first + offset) % durability.length;
      if (durability[i]) return i;
    }
    return first;
  }
  function damagePanel(box, i) {
    if (!durability[i] || struck.has(i) || !laserHits(box)) return;
    // The whole sweep and its vertical discharges are one volley.
    struck.add(i);
    durability[i]--;
    event('panelHit', box.id, box.min.map((v,j) => (v+box.max[j])/2), {station:i, remaining:durability[i]});
    if (!durability[i]) {
      breakCover(box);
      failed = durability.every(n => n === 0);
    }
  }
  function track(player) {
    targetSupply = null;
    lock.copy(player);
    let nearest = 3;
    for (let i = 0; i < (supplies?.length ?? 0); i++) {
      const [x,y,z] = supplies[i].button.position;
      const distance = Math.hypot(player.x-x, player.z-z);
      if (distance > nearest) continue;
      nearest = distance;
      targetSupply = i;
      lock.set(x, y-.12, z);
    }
  }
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
        discharge = strike;
        event('bossStrike', 'boss', [strike.x, strike.y, strike.z]);
        if (Math.hypot(player.x - strike.x, player.z - strike.z) <= strike.radius) return true;
      }
    }
    return false;
  }
  // A last-moment throw needs ~0.46 s to reach the core from a stripe.
  // Keep the shell and its damage window open together for that flight.
  const rechargeTime = () => 5 + hp * .5;
  let flightEnd = 0;
  function launch() {
    if (phase === 'recharge' && time < rechargeTime()) flightEnd = time + .65;
  }
  function duration() {
    if (phase === 'aim') return 2.2 + hp * .4;
    if (phase === 'fire') return 1.8;
    if (phase === 'recharge') return Math.max(rechargeTime(), flightEnd);
    // Recovery doubles as the crossing window. The final trip spans two lanes.
    if (phase === 'hit') return stations ? (hp === 2 ? 4 : 6) : 1.1;
    return Infinity;
  }
  function transition(next) {
    if (next !== 'fire') strikes.length = 0;
    if (next === 'aim') struck.clear();
    if (next !== 'fire') targetSupply = null;
    flightEnd = 0;
    phase = next;
    time = 0;
    event('bossPhase', 'boss', center, {phase, hp});
  }
  function reset() {
    strikes.length = 0;
    durability.fill(5);
    struck.clear();
    targetSupply = null;
    failed = collapsed = false;
    escape = ESCAPE;
    flightEnd = 0;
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
  // safe: the player has reached the exit, which stops the escape clock.
  function step(dt, player, half, solids, safe) {
    discharge = null;
    firing = false;
    grace = Math.max(0, grace - dt);
    if (phase === 'idle' && player.z < activateZ && !grace) transition('aim');
    time += dt;
    if (time + 1e-9 >= duration()) {
      transition(phase === 'aim' ? 'fire' : phase === 'fire' ? 'recharge' : 'aim');
    }
    scorch = Math.max(0, scorch - dt / SCORCH.fade);
    if (!hp) {
      shock = Math.max(0, shock - dt * 1.5);
      if (!safe && !failed && time >= ESCAPE_DELAY && (escape -= dt) <= 0) { escape = 0; failed = collapsed = true; }
      return false;
    }
    if (updateStrikes(player, half, solids)) return 'strike';
    let contact = false;
    if (phase === 'aim' || phase === 'fire') {
      if (!locked()) track(player);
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
        firing = true;
        ray.multiplyScalar(t); // Keep the clipped segment for cube and supply checks.
      }
    }
    if (contact) scorch = 1;
    shock = Math.max(0, shock + dt * (contact ? 2.5 : -1.5));
    return shock >= 1 - 1e-9 ? 'beam' : false;
  }
  function laserHits({min,max}) {
    if (discharge) {
      const {x,y,z,radius} = discharge;
      const dx = Math.max(min[0]-x, x-max[0], 0), dz = Math.max(min[2]-z, z-max[2], 0);
      if (max[1] >= y && dx*dx + dz*dz <= radius*radius) return true;
    }
    // Test the beam core without counting the outer glow.
    const r = .18;
    return firing && !!segmentBox(origin, ray, {
      min: min.map(v => v-r), max: max.map(v => v+r),
    });
  }
  function impact(cell) {
    if (failed || !hp || phase === 'idle' || cell.p.distanceToSquared(origin) > radius * radius) return false;
    if (phase !== 'recharge') {
      event('bossShield', 'boss', cell.p, {hp});
    } else if (!cell.transferred || (sequence && cell.transferred !== sequence[3-hp]) ||
               (stations && cell.entry !== feed())) {
      const reason = !cell.transferred ? 'unlinked' :
        sequence && cell.transferred !== sequence[3-hp] ? 'outlet' : 'feed';
      event('bossRoute', 'boss', cell.p, {hp, reason});
    } else {
      hp--;
      event('bossHit', 'boss', cell.p, {hp});
      transition(hp ? 'hit' : 'dead');
    }
    return true;
  }
  return {
    reset, recover, step, launch, impact, laserHits, damagePanel,
    get failed() { return failed; },
    get collapsed() { return collapsed; },
    get shock() { return shock; },
    slow: () => 1 - SCORCH.slow * scorch,
    get station() { return station(); },
    get dead() { return hp === 0; },
    get hp() { return hp; },
    get phase() { return phase; },
    view: () => ({phase, hp, scorch, targetSupply, failed, collapsed, escape: hp || time < ESCAPE_DELAY ? null : escape, durability: durability.slice(), station: station(), feed: feed(),
      strikes: strikes.filter(s => s.remaining > -.24).map(({x,y,z,radius,remaining}) => ({x,y,z,radius,remaining})),
      outlet: sequence?.[3-hp], target: end.toArray(), locked: locked(), progress: phase === 'recharge' ? Math.min(1,time / rechargeTime()) : hp ? time / duration() : 1}),
  };
}
