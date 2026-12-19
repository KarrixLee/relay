// Security robots (chamber 3): deterministic sentries the simulation steps at 120 Hz.
// Each robot is a floor-standing, gyro-balanced body (src/sim/index.js moves it like the cell: it
// can be picked up, carried, dropped and thrown). Its head sweeps (scan) about the body's heading;
// it sees the player when the target point (just under the eye) is within range, inside its sight
// cone round where the head points, and the line is clear (solids, glass, the cell and other robots
// block it; grates don't). Seeing builds lock: the scanner slit turns from amber to red over
// `windup` s while it tracks, then it fires an electric bolt every `interval` s for as long as it
// keeps sight. Out of sight, lock drains at the same rate, so a peek shorter than the wind-up is
// never shot; once it has drained the head sweeps again. The head never turns more than `arc` off
// the body's heading: behind a robot is blind. A held robot (or one off its wheels) is not active:
// it cannot shoot. Knocked over, burned by a beam or lost, a robot is down for good ('robotDown').
// Bolts are instant hits with a tracer (the 'zap' event): breaking sight is the only dodge.
// Each hit adds to the shock meter; it holds a moment, then drains. Shock slows the player
// (down to 1 - SHOCK.slow) and over SHOCK.lethal the player dies (the sim's 'shocked' event; 'shot' is the portal device's).

// Fairness: the telegraph (turn to face, slit amber to red) takes `windup` s, and a kill needs
// ceil(lethal / hit) = 4 hits: windup + 3 intervals = 2.6 s of unbroken sight. Out of sight the
// meter holds `hold` s, then drains at `decay` a second.
export const SENTRY = { windup: 1.1, interval: 0.5, track: 4, scan: 1.4, pitchDown: 1.2, pitchUp: 0.5 };
export const SHOCK = { hit: 0.3, lethal: 1, hold: 0.55, decay: 0.9, slow: 0.55 };
// The body: half extents (x wide, y tall, z deep; front -z), the sensor slit in body space (from
// the centre), and the up-axis height (cos of the tilt) below which it can never stand again.
export const ROBOT = { half: [0.34, 0.62, 0.3], sensor: [0, 0.4, -0.2], upright: 0.6 };

const TAU = Math.PI * 2;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const toward = (a, b, max) => { const d = wrap(b - a); return a + Math.max(-max, Math.min(max, d)); };
// yaw as the player's: 0 looks down -z; pitch > 0 looks up
export const aimDir = (yaw, pitch) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
// A robot def stands on `position` (the floor point under its centre) facing `yaw`: its sensor there.
export const sensorAt = ({ position: p, yaw }) => [p[0] + Math.sin(yaw) * ROBOT.sensor[2], p[1] + ROBOT.half[1] + ROBOT.sensor[1], p[2] + Math.cos(yaw) * ROBOT.sensor[2]];

// A reinforcement's scripted way out of its duct (chamber 4; d from level4's ductParts, all foot
// points): it drives from `start` to the `hinge` at `speed`, slides down the sagged end (friction
// `mu`) to the `lip`, then falls to the floor (y 0), righting itself and turning to `face`.
// → { T, land (centre), hit (landing speed), at(t, out) → out = { p, yaw, pitch } } (pitch < 0: nose down).
export function dropPath(d, speed, g = 15, mu = 0.35) {
  const [s, h, l] = [d.start, d.hinge, d.lip], half = ROBOT.half[1];
  const flat = Math.hypot(h[0] - s[0], h[2] - s[2]);
  const L = Math.hypot(l[0] - h[0], l[1] - h[1], l[2] - h[2]), dir = [0, 1, 2].map((k) => (l[k] - h[k]) / L);
  const sin = -dir[1], cos = Math.hypot(dir[0], dir[2]), tilt = Math.asin(sin);
  const out = [dir[0] / cos, 0, dir[2] / cos], n = [out[0] * sin, cos, out[2] * sin]; // the sagged floor's normal
  const a = g * (sin - mu * cos), t1 = flat / speed, v1 = Math.sqrt(speed * speed + 2 * a * L), t2 = t1 + (v1 - speed) / a;
  const c0 = [0, 1, 2].map((k) => l[k] + n[k] * half), v = dir.map((x) => x * v1);
  const t3 = (v[1] + Math.sqrt(v[1] * v[1] + 2 * g * (c0[1] - half))) / g;
  const land = [c0[0] + v[0] * t3, half, c0[2] + v[2] * t3];
  const yaw0 = Math.atan2(-out[0], -out[2]), turn = Math.atan2(Math.sin(d.face - yaw0), Math.cos(d.face - yaw0));
  return {
    T: t2 + t3, land, hit: g * t3 - v[1],
    at(t, o) {
      if (t < t1) { // driving out along the level trunk
        const k = t / t1;
        o.p[0] = s[0] + (h[0] - s[0]) * k; o.p[1] = s[1] + half; o.p[2] = s[2] + (h[2] - s[2]) * k;
        o.yaw = yaw0; o.pitch = 0;
      } else if (t < t2) { // over the bend and sliding down the sagged section, tipping with it
        const u = t - t1, along = speed * u + a * u * u / 2, k = Math.min(1, along / 0.25);
        for (let i = 0; i < 3; i++) o.p[i] = h[i] + dir[i] * along + ((i === 1 ? 1 : 0) * (1 - k) + n[i] * k) * half;
        o.yaw = yaw0; o.pitch = -tilt * k;
      } else { // off the lip: a short fall, righting itself and turning to face the room
        const u = Math.min(t - t2, t3), k = u / t3;
        for (let i = 0; i < 3; i++) o.p[i] = c0[i] + v[i] * u;
        o.p[1] -= g * u * u / 2;
        o.yaw = yaw0 + turn * k * k * (3 - 2 * k); o.pitch = -tilt * (1 - k);
      }
      return o;
    },
  };
}

/**
 * createSecurity(level, { blocked(from, to) → bool, event(kind, sourceId, position, extra) })
 * → { reset(), place(i, sensor, heading, active), step(dt, target) → true when the shock is lethal,
 *     calm(), down(i, cause), sees(i, target), get shock, get by, slow() → speed factor, view() → per-unit state }
 * The simulation places each unit every tick from its body; unplaced, a unit stands where its def says.
 */
// A def may set its own `windup` (s). `dormant: true`: the unit waits unseen and inactive until wake(i)
// (chamber 4's reinforcements, src/sim/index.js); sleep(i) puts it back as its def left it.
export function createSecurity(level, { blocked, event }) {
  const defs = level.robots ?? [];
  let units = [], shock = 0, since = Infinity, by = null;
  const fresh = (def) => ({ def, yaw: def.yaw, pitch: def.pitch, t: 0, lock: 0, cool: 0, seen: false, alive: !def.down, active: !def.down && !def.dormant, dormant: !!def.dormant, last: null, p: sensorAt(def), base: def.yaw });
  const windup = (u) => u.def.windup ?? SENTRY.windup;
  function reset() {
    units = defs.map(fresh);
    shock = 0; since = Infinity; by = null;
  }
  function place(i, p, base, active) {
    const u = units[i];
    u.p = p; u.base = base;
    if (!active && u.active) { u.lock = 0; u.cool = 0; u.seen = false; u.last = null; }
    if (!active) { u.yaw = base; u.pitch = u.def.pitch; }
    u.active = active;
  }
  function sees(u, target) {
    const { def } = u, p = u.p;
    const d = [target[0] - p[0], target[1] - p[1], target[2] - p[2]], dist = Math.hypot(...d);
    if (dist > def.range || dist < 1e-6) return false;
    const a = aimDir(u.yaw, u.pitch);
    if ((a[0] * d[0] + a[1] * d[1] + a[2] * d[2]) / dist < Math.cos(def.fov)) return false;
    return !blocked(p, target);
  }
  // Turn toward (yaw, pitch) at `rate` rad/s, inside the head's reach about the body's heading.
  function turn(u, yaw, pitch, rate, dt) {
    const { def } = u;
    u.yaw = toward(u.yaw, yaw, rate * dt);
    const off = wrap(u.yaw - u.base);
    if (Math.abs(off) > def.arc) u.yaw = u.base + Math.sign(off) * def.arc;
    u.pitch = Math.max(def.pitch - SENTRY.pitchDown, Math.min(def.pitch + SENTRY.pitchUp, u.pitch + Math.max(-rate * dt, Math.min(rate * dt, pitch - u.pitch))));
  }
  const heading = (p, q) => { const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]; return [Math.atan2(-d[0], -d[2]), Math.atan2(d[1], Math.hypot(d[0], d[2]))]; };
  // The muzzle: between the coil emitters, a little ahead of the slit along the aim.
  const muzzle = (u) => { const a = aimDir(u.yaw, u.pitch), p = u.p; return [p[0] + a[0] * 0.32, p[1] + a[1] * 0.32 - 0.05, p[2] + a[2] * 0.32]; };

  function step(dt, target) {
    since += dt;
    for (const u of units) {
      if (!u.alive || !u.active) continue;
      u.t += dt;
      const seen = sees(u, target);
      if (seen && !u.seen && u.lock === 0) event('spotted', u.def.id, u.p);
      u.seen = seen;
      if (seen) {
        u.lock = Math.min(windup(u), u.lock + dt);
        u.last = target.slice();
        turn(u, ...heading(u.p, target), SENTRY.track, dt);
      } else {
        u.lock = Math.max(0, u.lock - dt);
        if (u.lock > 0 && u.last) turn(u, ...heading(u.p, u.last), SENTRY.track, dt);
        else {
          u.last = null;
          turn(u, u.base + u.def.arc * Math.sin((TAU * u.t) / u.def.period + u.def.phase), u.def.pitch, SENTRY.scan, dt);
        }
      }
      if (seen && u.lock >= windup(u) - 1e-9) {
        u.cool -= dt;
        if (u.cool <= 1e-9) {
          u.cool = SENTRY.interval;
          shock += SHOCK.hit; since = 0; by = u.def.id;
          event('zap', u.def.id, muzzle(u), { to: target.slice(), hit: true });
        }
      } else u.cool = 0; // the first bolt leaves the moment the wind-up completes
    }
    if (since > SHOCK.hold) shock = Math.max(0, shock - SHOCK.decay * dt);
    return shock >= SHOCK.lethal - 1e-9;
  }
  // After a death: the meter empties and every unit forgets the player.
  function calm() {
    shock = 0; since = Infinity;
    for (const u of units) { u.lock = 0; u.cool = 0; u.seen = false; u.last = null; }
  }
  function down(i, cause) {
    const u = units[i];
    if (!u.alive) return false;
    u.alive = false; u.lock = 0; u.cool = 0; u.seen = false; u.last = null;
    event('robotDown', u.def.id, u.p, { cause });
    return true;
  }
  reset();
  return {
    reset, place, step, calm, down,
    wake: (i) => { units[i].dormant = false; },
    sleep: (i) => { units[i] = fresh(defs[i]); },
    sees: (i, target) => units[i].alive && units[i].active && sees(units[i], target),
    slow: () => 1 - SHOCK.slow * Math.min(1, shock),
    get shock() { return shock; },
    get by() { return by; }, // the robot that fired the last bolt
    view: () => units.map((u) => ({ id: u.def.id, alive: u.alive, active: u.active, yaw: u.yaw, pitch: u.pitch, lock: u.lock / windup(u), seen: u.seen, dormant: u.dormant, target: u.last, sensor: u.p })),
  };
}
