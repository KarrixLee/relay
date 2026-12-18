// Security units (chamber 3): deterministic sentries the simulation steps at 120 Hz.
// Each unit sweeps (scan) about its base heading; it sees the player when the target point (just
// under the eye) is within range, inside its sight cone round where it is pointing, and the line
// is clear (solids, glass and the cell block it; grates don't). Seeing builds lock: the sight
// lamp turns from amber to red over `windup` s while it tracks, then it fires an electric bolt
// every `interval` s for as long as it keeps sight. Out of sight, lock drains at the same rate, so
// a peek shorter than the wind-up is never shot; once it has drained the unit sweeps again.
// The gimbal never turns more than `arc` off its base heading: behind and under a unit is blind.
// Bolts are instant hits with a tracer (the 'zap' event): breaking sight is the only dodge.
// Each hit adds to the shock meter; it holds a moment, then drains. Shock slows the player
// (down to 1 - SHOCK.slow) and over SHOCK.lethal the player dies (the sim's 'shocked' event; 'shot' is the portal device's).
// A beam that crosses a live unit burns it out for the rest of the run ('robotDown').

export const SENTRY = { windup: 0.7, interval: 0.45, track: 4, scan: 1.4, radius: 0.5, pitchDown: 1.2, pitchUp: 0.5 };
export const SHOCK = { hit: 0.3, lethal: 1, hold: 0.8, decay: 0.35, slow: 0.55 };

const TAU = Math.PI * 2;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const toward = (a, b, max) => { const d = wrap(b - a); return a + Math.max(-max, Math.min(max, d)); };
// yaw as the player's: 0 looks down -z; pitch > 0 looks up
export const aimDir = (yaw, pitch) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];

/**
 * createSecurity(level, { blocked(from, to) → bool, event(kind, sourceId, position, extra) })
 * → { reset(), step(dt, target) → true when the shock is lethal, calm(), beamHit(o, ray) → {t, unit}|null,
 *     burn(unit), slow() → speed factor, get shock, view() → per-unit state for the snapshot }
 * Vectors are [x, y, z] arrays (or anything with .x/.y/.z via the caller converting).
 */
export function createSecurity(level, { blocked, event }) {
  const defs = level.robots ?? [];
  let units = [], shock = 0, since = Infinity;
  function reset() {
    units = defs.map((def) => ({ def, yaw: def.yaw, pitch: def.pitch, t: 0, lock: 0, cool: 0, seen: false, alive: true, last: null }));
    shock = 0; since = Infinity;
  }
  function sees(u, target) {
    const { def } = u, p = def.position;
    const d = [target[0] - p[0], target[1] - p[1], target[2] - p[2]], dist = Math.hypot(...d);
    if (dist > def.range || dist < 1e-6) return false;
    const a = aimDir(u.yaw, u.pitch);
    if ((a[0] * d[0] + a[1] * d[1] + a[2] * d[2]) / dist < Math.cos(def.fov)) return false;
    return !blocked(p, target);
  }
  // Turn toward (yaw, pitch) at `rate` rad/s, inside the gimbal's reach.
  function turn(u, yaw, pitch, rate, dt) {
    const { def } = u;
    u.yaw = toward(u.yaw, yaw, rate * dt);
    const off = wrap(u.yaw - def.yaw);
    if (Math.abs(off) > def.arc) u.yaw = def.yaw + Math.sign(off) * def.arc;
    u.pitch = Math.max(def.pitch - SENTRY.pitchDown, Math.min(def.pitch + SENTRY.pitchUp, u.pitch + Math.max(-rate * dt, Math.min(rate * dt, pitch - u.pitch))));
  }
  const heading = (p, q) => { const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]; return [Math.atan2(-d[0], -d[2]), Math.atan2(d[1], Math.hypot(d[0], d[2]))]; };
  // The muzzle: a little ahead of and under the sensor, along the aim.
  const muzzle = (u) => { const a = aimDir(u.yaw, u.pitch), p = u.def.position; return [p[0] + a[0] * 0.45, p[1] + a[1] * 0.45 - 0.12, p[2] + a[2] * 0.45]; };

  function step(dt, target) {
    since += dt;
    for (const u of units) {
      if (!u.alive) continue;
      u.t += dt;
      const seen = sees(u, target);
      if (seen && !u.seen && u.lock === 0) event('spotted', u.def.id, u.def.position);
      u.seen = seen;
      if (seen) {
        u.lock = Math.min(SENTRY.windup, u.lock + dt);
        u.last = target.slice();
        turn(u, ...heading(u.def.position, target), SENTRY.track, dt);
      } else {
        u.lock = Math.max(0, u.lock - dt);
        if (u.lock > 0 && u.last) turn(u, ...heading(u.def.position, u.last), SENTRY.track, dt);
        else {
          u.last = null;
          const { def } = u;
          turn(u, def.yaw + def.arc * Math.sin((TAU * u.t) / def.period + def.phase), def.pitch, SENTRY.scan, dt);
        }
      }
      if (seen && u.lock >= SENTRY.windup - 1e-9) {
        u.cool -= dt;
        if (u.cool <= 1e-9) {
          u.cool = SENTRY.interval;
          shock += SHOCK.hit; since = 0;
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
  // Nearest live unit a beam segment o → o + ray crosses (t in 0..1 along ray), or null.
  function beamHit(o, ray) {
    let best = null;
    const rr = ray[0] * ray[0] + ray[1] * ray[1] + ray[2] * ray[2];
    for (const u of units) {
      if (!u.alive) continue;
      const p = u.def.position, m = [o[0] - p[0], o[1] - p[1], o[2] - p[2]];
      const b = m[0] * ray[0] + m[1] * ray[1] + m[2] * ray[2], c = m[0] * m[0] + m[1] * m[1] + m[2] * m[2] - SENTRY.radius ** 2;
      const disc = b * b - rr * c;
      if (disc < 0) continue;
      const t = (-b - Math.sqrt(disc)) / rr;
      if (t > 1e-6 && t <= 1 && (!best || t < best.t)) best = { t, unit: u };
    }
    return best;
  }
  function burn(u) {
    u.alive = false; u.lock = 0; u.seen = false;
    event('robotDown', u.def.id, u.def.position);
  }
  reset();
  return {
    reset, step, calm, beamHit, burn,
    slow: () => 1 - SHOCK.slow * Math.min(1, shock),
    get shock() { return shock; },
    view: () => units.map((u) => ({ id: u.def.id, alive: u.alive, yaw: u.yaw, pitch: u.pitch, lock: u.lock / SENTRY.windup, seen: u.seen, target: u.last })),
  };
}
