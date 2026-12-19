// Background music (ElevenLabs tracks in assets/relay/music). One track at a time, crossfaded;
// it dips under the Concierge and holds with the game. Tracks stream, so only the playing one loads.
const STAGE = { 'relay-spillway': 'spillway', 'relay-breach': 'breach', 'relay-lockdown': 'lockdown', 'relay-overload': 'boss' };
const LEVEL = { escape: 0.75, boss: 0.6, lift: 0.4, ending: 0.5, menu: 0.4 }; // others 0.35: puzzles stay in the background

// Which track the moment wants, or null for silence (the Spillway crash, the core's explosion).
export function pick(level, s) {
  const exit = s.lifts?.exit?.phase, arrival = s.lifts?.arrival?.phase;
  if (s.boss) {
    if (s.won) return 'ending';
    if (s.boss.hp === 0) return s.boss.escape != null ? 'escape' : null;
  }
  if (['closing', 'departing', 'gone'].includes(exit)) return level.id === 'relay-spillway' ? null : 'lift';
  if (arrival === 'arriving') return 'lift';
  if (s.boss?.phase === 'idle') return 'menu'; // the core waits: the quiet theme until the fight starts
  return STAGE[level.id] ?? null;
}

export function createMusic(level, { base = 'assets/relay/music/', voice, sfx } = {}) {
  const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AC || typeof Audio === 'undefined') return { update() {}, pause() {} };
  const ctx = new AC();
  const out = new GainNode(ctx, { gain: 1 });
  out.connect(ctx.destination);
  let paused = true, name, deck = null; // held until the game starts (a click, so the browser lets it play)
  const wake = () => { if (ctx.state === 'suspended' && !paused) ctx.resume(); };
  for (const ev of ['pointerdown', 'keydown', 'relay:wake']) addEventListener(ev, wake, { capture: true });

  function play(next) {
    const t = ctx.currentTime;
    if (deck) { const old = deck; old.gain.gain.setTargetAtTime(0, t, 0.6); setTimeout(() => old.el.pause(), 3000); }
    deck = null;
    if (!next) return;
    const el = new Audio(`${base}${next}.mp3`);
    el.loop = true;
    const gain = new GainNode(ctx, { gain: 0 });
    ctx.createMediaElementSource(el).connect(gain).connect(out);
    gain.gain.setTargetAtTime(LEVEL[next] ?? 0.35, t, 0.8);
    if (!paused) el.play().catch(() => {});
    deck = { el, gain };
  }
  return {
    update(state) {
      const next = pick(level, state);
      if (next !== name) { name = next; play(next); }
      out.gain.setTargetAtTime(sfx?.busy?.() ? 0.3 : voice?.speaking?.() ? 0.5 : 1, ctx.currentTime, 0.15); // −6 dB under the voice, −10 under a set piece
    },
    pause(on) {
      if (on === paused) return;
      paused = on;
      if (on) { ctx.suspend(); deck?.el.pause(); } else { ctx.resume(); deck?.el.play().catch(() => {}); }
    },
  };
}
