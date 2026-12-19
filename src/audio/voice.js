// Dialogue only. The intercom filters place speech at the nearest speaker.
// play() returns the spoken duration for caption timing, or null if unavailable.
export const PRESETS = {
  'relay-spillway': { hp: 170, lp: 7200, peak: 3, drive: 0, dropouts: 0, room: [1.7, 0.3, 0.25] },
  'relay-breach': { hp: 380, lp: 3300, peak: 7, drive: 3, dropouts: 0.45, room: [2.8, 0.36, 0.6] },
  'relay-lockdown': { hp: 480, lp: 2700, peak: 9, drive: 6, dropouts: 0.9, room: [2.1, 0.32, 0.5] },
  // the core speaks for itself: fuller, louder, breaking up, in the big dome
  'relay-overload': { hp: 140, lp: 5200, peak: 5, drive: 4, dropouts: 0.6, room: [3.6, 0.42, 0.4] },
};

// each chamber loads only its own lines (ids are prefixed by stage)
const STAGE = { 'relay-spillway': 'sp.', 'relay-breach': 'br.', 'relay-lockdown': 'ld.', 'relay-overload': 'ov.' };

// tanh-like soft clip; drive 0 is a straight line
export function shaperCurve(drive, n = 1024) {
  const c = new Float32Array(n), k = Math.max(drive, 1e-3);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = drive ? Math.tanh(k * x) / Math.tanh(k) : x; }
  return c;
}

// Dropout windows for a clip of `seconds` at `rate` a second, seeded so a line always breaks the
// same way: [[start, length]] in seconds, never in the first or last 0.3 s.
export function dropouts(seconds, rate, seed) {
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const out = [], n = Math.floor(seconds * rate + rnd());
  for (let i = 0; i < n; i++) { const at = 0.3 + rnd() * Math.max(0, seconds - 0.6); out.push([at, 0.04 + rnd() * 0.09]); }
  return out.sort((a, b) => a[0] - b[0]);
}
// A glitching line's plan: the first 0.11 s repeated (stutters: start times), the line itself after
// lead seconds, and pitch every 0.18 s ([seconds into the line, playback rate, slide?]). Up to glitch .4
// the steps stay small; past it the voice is breaking: it dives to half pitch or squeals near double,
// sliding there, and a fully broken line (glitch 1) winds down at the end like a dying tape.
export function glitchPlan(seconds, glitch, seed) {
  if (!glitch) return { stutters: [], lead: 0, rates: [] };
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const stutters = Array.from({ length: 1 + Math.round(glitch * 2) }, (_, i) => i * 0.13);
  const rates = [];
  const wild = Math.max(0, (glitch - 0.4) / 0.6);
  for (let at = 0; at < seconds; at += 0.18) {
    const r = rnd();
    if (r < 0.45 * wild) rates.push([at, r < 0.22 * wild ? 0.5 + rnd() * 0.15 : 1.6 + rnd() * 0.3, true]); // dive or squeal
    else rates.push([at, 1 + (rnd() - 0.5) * 0.24 * glitch]);
  }
  if (glitch >= 1 && seconds > 0.5) rates.push([seconds - 0.45, 0.25, true]); // the tape dies
  return { stutters, lead: stutters.length * 0.13, rates };
}
// Ceiling speakers: points 7 m apart over every ceiling solid's underside (level.speakers wins).
export function speakersOf(level) {
  if (level.speakers) return level.speakers;
  const out = [];
  for (const c of level.solids.filter((x) => x.surface === 'ceiling')) {
    const [x0, y0, z0] = c.min, [x1, , z1] = c.max, nx = Math.max(1, Math.round((x1 - x0) / 7)), nz = Math.max(1, Math.round((z1 - z0) / 7));
    for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) out.push([x0 + ((i + 0.5) * (x1 - x0)) / nx, y0 - 0.15, z0 + ((k + 0.5) * (z1 - z0)) / nz]);
  }
  return out;
}
export const nearest = (points, p) => points.reduce((b, q) => (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < Math.hypot(b[0] - p[0], b[1] - p[1], b[2] - p[2]) ? q : b), points[0]);

const hash = (str) => [...str].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);

// A room's answer: stereo decaying noise with a few early reflections; damping darkens the tail.
function impulse(ctx, seconds, damp) {
  const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, n, ctx.sampleRate);
  let seed = 777;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate, k = Math.min(0.97, damp * (0.4 + t / seconds)); // darker as it dies
      lp = lp * k + (rnd() * 2 - 1) * (1 - k);
      d[i] = lp * Math.exp((-6.9 * t) / seconds) * Math.min(1, t / 0.012);
    }
    for (const [ms, g] of [[11, 0.5], [19, 0.35], [29, 0.3], [43, 0.22], [61, 0.15]]) d[Math.floor((ms + c * 3) * ctx.sampleRate / 1000)] += g; // walls, near first
  }
  return buf;
}

export function createVoice(level, { base = 'assets/relay/voice/', preset } = {}) {
  const P = preset ?? PRESETS[level.id] ?? PRESETS['relay-spillway'];
  const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AC || typeof fetch === 'undefined') return { has: () => false, play: () => null, stop() {}, pause() {}, listen() {}, ready: Promise.resolve() };
  const ctx = new AC();
  const clips = new Map();
  // browsers start audio suspended until a gesture; the click that starts the game is one
  const wake = () => { if (ctx.state === 'suspended' && !paused) ctx.resume(); };
  for (const ev of ['pointerdown', 'keydown', 'relay:wake']) addEventListener(ev, wake, { capture: true });

  // the intercom: highpass → lowpass → presence peak → drive → dropout gate → the speaker (panned)
  // and a send into the room (reverb, everywhere)
  const hp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: P.hp, Q: 0.7 });
  const lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: P.lp, Q: 0.9 });
  const peak = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 1900, Q: 1.1, gain: P.peak });
  const shaper = new WaveShaperNode(ctx, { curve: shaperCurve(P.drive), oversample: '2x' });
  const level0 = new GainNode(ctx, { gain: P.drive ? 0.8 : 1 });
  const gate = new GainNode(ctx, { gain: 1 }); // dropouts
  const out = new GainNode(ctx, { gain: 0.9 });
  const speaker = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 4, rolloffFactor: 0.45 });
  const [roomT, wet, damp] = P.room;
  const room = new ConvolverNode(ctx, { buffer: impulse(ctx, roomT, damp) }), roomGain = new GainNode(ctx, { gain: wet });
  hp.connect(lp).connect(peak).connect(shaper).connect(level0).connect(gate).connect(speaker).connect(out).connect(ctx.destination);
  gate.connect(room).connect(roomGain).connect(out);
  const speakers = speakersOf(level);
  const at = (node, [x, y, z]) => { if (node.positionX) { node.positionX.value = x; node.positionY.value = y; node.positionZ.value = z; } else node.setPosition(x, y, z); };
  let ear = [0, 1.6, 0];

  let current = null, paused = false;
  const ready = fetch(`${base}manifest.json`).then((r) => (r.ok ? r.json() : [])).catch(() => [])
    .then((ids) => Promise.all(ids.filter((id) => !STAGE[level.id] || id.startsWith(STAGE[level.id])).map((id) => fetch(`${base}${id}.mp3`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b))
      .then((buf) => clips.set(id, buf)).catch(() => {}))));

  function stop() {
    if (!current) return;
    for (const src of [current.src, ...current.stutter]) try { src.stop(); } catch {}
    const t = ctx.currentTime;
    gate.gain.cancelScheduledValues(t); gate.gain.setValueAtTime(1, t);
    current = null;
  }
  // glitch (0..1): a failing voice. The first syllable stutters, the pitch jumps in hard steps and
  // the line drops out more often.
  function play(id, glitch = 0) {
    const buf = clips.get(id);
    if (!buf) return null;
    stop();
    wake();
    at(speaker, nearest(speakers, ear) ?? [ear[0], ear[1] + 2, ear[2]]); // the speaker over you when the line starts
    const plan = glitchPlan(buf.duration, glitch, hash(id));
    const t0 = ctx.currentTime + .05, t = t0 + plan.lead, len = buf.duration + plan.lead;
    const stutter = plan.stutters.map((at) => {
      const s = new AudioBufferSourceNode(ctx, { buffer: buf });
      s.connect(hp);
      s.start(t0 + at, 0, 0.11);
      return s;
    });
    const src = new AudioBufferSourceNode(ctx, { buffer: buf });
    for (const [at, rate, slide] of plan.rates) slide ? src.playbackRate.exponentialRampToValueAtTime(rate, t + at + 0.12) : src.playbackRate.setValueAtTime(rate, t + at);
    src.connect(hp);
    src.start(t);
    for (const [at, dur] of dropouts(len - plan.lead, P.dropouts + 6 * glitch, hash(id))) {
      gate.gain.setValueAtTime(1, t + at); gate.gain.linearRampToValueAtTime(0.08, t + at + 0.008);
      gate.gain.setValueAtTime(0.08, t + at + dur); gate.gain.linearRampToValueAtTime(1, t + at + dur + 0.01);
    }
    current = { src, stutter };
    src.onended = () => { if (current?.src === src) current = null; };
    return len;
  }
  // the listener rides the camera (ears at the eye, facing where you look)
  const fwd = [0, 0, -1], up = [0, 1, 0];
  function listen(camera) {
    if (!camera) return;
    const e = camera.matrixWorld.elements;
    ear = [e[12], e[13], e[14]];
    fwd[0] = -e[8]; fwd[1] = -e[9]; fwd[2] = -e[10]; up[0] = e[4]; up[1] = e[5]; up[2] = e[6];
    const L = ctx.listener;
    if (L.positionX) {
      const t = ctx.currentTime;
      for (const [param, v] of [[L.positionX, ear[0]], [L.positionY, ear[1]], [L.positionZ, ear[2]], [L.forwardX, fwd[0]], [L.forwardY, fwd[1]], [L.forwardZ, fwd[2]], [L.upX, up[0]], [L.upY, up[1]], [L.upZ, up[2]]]) param.setTargetAtTime(v, t, 0.02);
    } else { L.setPosition(...ear); L.setOrientation(...fwd, ...up); }
  }

  return {
    ready, play, stop, listen,
    has: (id) => clips.has(id),
    speaking: () => !!current,
    pause(on) { // the voice holds with the game
      if (on === paused) return;
      paused = on;
      if (on) ctx.suspend(); else ctx.resume();
    },
  };
}
