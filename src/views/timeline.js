// Cosmetic timing for portal openings. Pure: no THREE, no GL. All times in seconds.
// Source of truth is the snapshot: a new revision (or pose) in a slot is a placement,
// a slot that empties is a removal. Shot events are not needed.

export const FORM = 0.32; // opening grows from a point
export const COLLAPSE = 0.3; // previous opening implodes at its old pose
export const BURST = 0.45; // shock ring + particle surge at a replacement
export const LINK = 0.2; // closed face → live view when the partner appears

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

// Ease-out with a small overshoot (~6 %), settles exactly on 1.
export function openScale(age) {
  const t = clamp01(age / FORM) - 1;
  return 1 + 2.4 * t * t * t + 1.4 * t * t;
}

// Eases in and out from 1 to exactly 0.
export function collapseScale(age) {
  const t = clamp01(age / COLLAPSE);
  return (1 - t) * (1 - t) * (1 + 2 * t);
}

// Rates of change (scale units per second) for the radial motion blur of the moving rings.
export function openSpeed(age) {
  if (age < 0 || age >= FORM) return 0;
  const t = age / FORM - 1;
  return (7.2 * t * t + 2.8 * t) / FORM;
}
export function collapseSpeed(age) {
  if (age < 0 || age >= COLLAPSE) return 0;
  const t = age / COLLAPSE;
  return (-6 * t * (1 - t)) / COLLAPSE;
}

// Replacement shock ring: distance past the rim (metres), fast out of the gate, easing to rest.
export const SHOCK_REACH = 0.45;
export function shockRadius(age) {
  const t = 1 - clamp01(age / BURST);
  return SHOCK_REACH * (1 - t * t * t);
}
export function shockSpeed(age) {
  if (age < 0 || age >= BURST) return 0;
  const t = 1 - age / BURST;
  return (3 * SHOCK_REACH * t * t) / BURST;
}

// Wall glow wash: blooms within ~0.1 s of formation, settles back to 0 by ~1 s.
export function wash(age) {
  if (age < 0) return 0;
  return 1.7 * (1 - Math.exp(-age / 0.035)) * Math.exp(-age / 0.3);
}

// Short brightness spike of the rim as the opening reaches full size (~0.1 s).
export function flash(age) {
  const x = (age - 0.1) / 0.06;
  return Math.exp(-x * x);
}

// 1 at the event, decays to 0 at `span`.
export function decay(age, span) {
  const t = 1 - clamp01(age / span);
  return t * t;
}

const samePose = (a, b) => a.position.every((v, i) => v === b.position[i]) &&
  a.quaternion.every((v, i) => v === b.quaternion[i]);

export function createSlotTimeline() {
  return {
    current: null, // {revision, pose} last seen
    formedAt: -Infinity,
    burstAt: -Infinity,
    ghost: { at: -Infinity, position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
  };
}

// Advance one slot with the latest snapshot entry. Returns what changed, for tests.
export function trackSlot(tl, portal, time) {
  const prev = tl.current;
  const pose = portal?.pose || null;
  if (!pose) {
    if (!prev) return 'none';
    startGhost(tl, prev.pose, time);
    tl.current = null;
    return 'removed';
  }
  if (prev && prev.revision === portal.revision && samePose(prev.pose, pose)) return 'none';
  if (prev) {
    startGhost(tl, prev.pose, time);
    tl.burstAt = time;
  }
  tl.formedAt = time;
  // Copy: snapshots are fresh per tick, but the old pose must outlive them.
  tl.current = {
    revision: portal.revision,
    pose: { position: pose.position.slice(), quaternion: pose.quaternion.slice() },
  };
  return prev ? 'replaced' : 'placed';
}

function startGhost(tl, pose, time) {
  tl.ghost.at = time;
  for (let i = 0; i < 3; i++) tl.ghost.position[i] = pose.position[i];
  for (let i = 0; i < 4; i++) tl.ghost.quaternion[i] = pose.quaternion[i];
}

// Everything the renderer needs for one slot at `time`, written into `out` (no allocation).
export function sample(tl, time, out = {}) {
  const g = time - tl.ghost.at;
  const age = time - tl.formedAt, burstAge = time - tl.burstAt;
  const on = !!tl.current;
  out.open = on ? openScale(age) : 0;
  out.openSpeed = on ? openSpeed(age) : 0;
  out.surge = on ? decay(age, FORM * 1.6) : 0;
  out.wash = on ? wash(age) : 0;
  out.flash = on ? flash(age) : 0;
  out.burst = on ? clamp01(burstAge / BURST) : 1; // progress, 1 = done
  out.shock = shockRadius(burstAge);
  out.shockSpeed = on ? shockSpeed(burstAge) : 0;
  out.ghostActive = g >= 0 && g < COLLAPSE;
  out.ghostScale = collapseScale(g);
  out.ghostSpeed = collapseSpeed(g);
  out.ghostProgress = clamp01(g / COLLAPSE);
  return out;
}
