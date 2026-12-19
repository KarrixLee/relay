// Controller rumble. Every effect is [strong, weak, ms, pulse Hz]: the strong (low) and weak (high)
// motors from 0 to 1. The portal shots follow Valve's public Source SDK 2013 (c_rumble.cpp): one
// motor per colour for 0.2 s, a fast stutter on both when the shot takes no portal, and two sizes
// of fall. The rest is Relay's own.
const clamp = (x) => Math.max(0, Math.min(1, x));
const DEATH = [1, 1, 600];
const FALL = { soft: 4, hard: 9, max: 18 }; // m/s at the floor; an ordinary jump lands at 5.4

export const HAPTICS = {
  shot: (e) => e.result === 'blocked' || e.result === 'rejected' ? [0.45, 0.6, 260, 14] : e.slot ? [0, 0.5, 200] : [0.35, 0.1, 200],
  fire: () => [0.2, 0.35, 110], // the portal opens on the wall
  transfer: (e) => (e.sourceId === 'player' ? [0.3, 0.55, 220] : null), // you, going through
  land: ({ speed = 0 }) => speed < FALL.soft ? null
    : speed < FALL.hard ? [0.12 + 0.04 * (speed - FALL.soft), 0.1, 110]
    : [clamp(0.5 + 0.5 * (speed - FALL.hard) / (FALL.max - FALL.hard)), 0.5, 300],
  coatJump: (e) => (e.coat === 'bounce' ? [0.6, 0.4, 220] : [0.15, 0.2, 90]),
  launch: () => [0.9, 0.6, 420],
  pickup: () => [0.15, 0.35, 90], drop: () => [0.2, 0.1, 70], refused: () => [0.3, 0.4, 180, 14],
  button: (e) => (e.accepted ? [0.25, 0.3, 80] : [0.3, 0.4, 180, 14]),
  drenched: () => [0.2, 0.35, 160], fieldCleared: () => [0.1, 0.5, 260],
  zap: () => [0.6, 0.9, 160], // a security bolt hits you
  burned: () => DEATH, shocked: () => DEATH, crushed: () => DEATH, fall: () => DEATH,
  robotDown: () => [0.4, 0.3, 200], robotImpact: () => [0.5, 0.2, 180],
  panelHit: (e) => (e.remaining ? [0.5, 0.4, 220] : [0.9, 0.7, 450]), coverBreak: () => [0.7, 0.6, 350],
  pillarDisabled: () => [0.5, 0.5, 300],
  ductWarn: () => [0.15, 0.35, 700, 9], ductBurst: () => [0.7, 0.5, 350],
  bossStrike: () => [0.8, 0.5, 260], bossShield: () => [0.3, 0.5, 160],
  bossHit: (e) => (e.hp ? [0.9, 0.9, 450] : [1, 1, 1600]),
  lift: (e) => (e.phase === 'open' ? [0.3, 0.15, 180] : null),
};
// These happen somewhere in the room: they fade with distance, gone at 24 m.
const PLACED = new Set(['robotDown', 'robotImpact', 'panelHit', 'coverBreak', 'pillarDisabled', 'ductWarn', 'ductBurst', 'bossStrike']);

export function rumbleFor(event, eye) {
  const fx = HAPTICS[event.kind]?.(event) ?? null;
  if (!fx || !PLACED.has(event.kind) || !event.position || !eye) return fx;
  const near = clamp(1.15 - Math.hypot(...event.position.map((v, i) => v - eye[i])) / 24);
  return near > 0.03 ? [fx[0] * near, fx[1] * near, fx[2], fx[3]] : null;
}

// The steady part: electricity running through you, the core's beam and blast, the crash.
export function steadyRumble(state, { kick = 0, crash = false } = {}) {
  const shock = clamp(Math.max(state.shock ?? 0, (state.contact ?? 0) / 2));
  return [clamp(Math.max(shock * 0.45, kick * 0.8, crash ? 0.8 : 0)), clamp(Math.max(shock * 0.7, kick * 0.5, crash ? 0.6 : 0))];
}

// Mixes every effect still running with the steady level (the strongest wins per motor) and plays
// it. A new playEffect replaces the one before, so each covers a little longer than the next refresh.
const REFRESH = 80, COVER = 160;
export function createHaptics() {
  let running = [], sent = [0, 0], at = -Infinity;
  const play = (pad, strong, weak, duration) => {
    try { pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration, strongMagnitude: strong, weakMagnitude: weak })?.catch?.(() => {}); }
    catch { /* this pad has no rumble */ }
  };
  return {
    add(fx, now) { if (fx) running.push({ fx, t0: now }); },
    level(now, steady = [0, 0]) {
      running = running.filter(({ fx, t0 }) => now - t0 < fx[2]);
      let [strong, weak] = steady;
      for (const { fx: [s, w, ms, hz], t0 } of running) {
        const t = now - t0;
        const k = (hz && Math.floor(t * hz * 2 / 1000) % 2 ? 0 : 1) * (ms > 250 && !hz ? Math.min(1, 1.6 * (1 - t / ms)) : 1); // long ones die away
        strong = Math.max(strong, s * k); weak = Math.max(weak, w * k);
      }
      return [strong, weak];
    },
    update(pad, now, steady) {
      const next = this.level(now, steady), silent = !next[0] && !next[1];
      const changed = Math.abs(next[0] - sent[0]) > 0.04 || Math.abs(next[1] - sent[1]) > 0.04 || (silent && (sent[0] || sent[1]));
      if (!changed && (silent || now - at < REFRESH)) return;
      play(pad, ...next, silent ? 1 : COVER);
      sent = next; at = now;
    },
    stop(pad) { running = []; if (sent[0] || sent[1]) play(pad, 0, 0, 1); sent = [0, 0]; },
  };
}
