// The facility voice: one clean clip per story line (game/assets/relay/voice/<line id>.mp3, listed in
// manifest.json there, so a missing clip is never fetched), played through the ship's intercom.
// The filter is live, not baked in, so one recording serves the whole arc and gets worse per chamber:
//   spillway  a clean ceiling PA: band-limited, a hiss you barely hear, a tiled room ringing
//   breach    a damaged radio: narrow band, driven, crackle under it, short dropouts
//   lockdown  failing: narrower, harder, more crackle, more dropouts
// Each line opens with a soft key click (and closes with one on the damaged decks). After a quiet
// spell an announcement chime plays first (out of tune once the ship is damaged). The voice comes
// from the ceiling speaker nearest you (HRTF, so it is overhead and turns with you), and the room
// answers: a reverb tail per deck, longer and darker in Breach's blasted hall.
// createVoice(level, { base, preset }) → { has(id), play(id) → seconds | null, stop(), pause(on),
//   listen(camera), ready }. play() returns how long the line runs (chime included) so the caption
// stays up exactly as long as it is spoken.
// No Web Audio (Node, tests): has() is false and everything is a no-op.

export const PRESETS = {
  'relay-spillway': { hp: 170, lp: 7200, peak: 3, drive: 0, noise: 0.003, crackle: 0, dropouts: 0, click: 0.05, tail: false, room: [1.7, 0.3, 0.25], chime: 0 },
  'relay-breach': { hp: 380, lp: 3300, peak: 7, drive: 3, noise: 0.012, crackle: 6, dropouts: 0.45, click: 0.09, tail: true, room: [2.8, 0.36, 0.6], chime: 0.6 },
  'relay-lockdown': { hp: 480, lp: 2700, peak: 9, drive: 6, noise: 0.02, crackle: 14, dropouts: 0.9, click: 0.12, tail: true, room: [2.1, 0.32, 0.5], chime: 1.1 },
};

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
// room: [seconds, wet, damping 0..1]; chime: how far out of tune (semitones) the second note sags
const CHIME_GAP = 6, CHIME_LEAD = 1.05; // a chime after 6 s of quiet; the voice starts 1.05 s into it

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
  for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, wake, { capture: true });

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

  // line noise: hiss plus sparse crackle pops, looped, band-limited like the voice, only while speaking
  const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = noiseBuf.getChannelData(0);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < d.length; i++) d[i] = (rnd() * 2 - 1) * P.noise;
  for (let k = 0; k < P.crackle * 2; k++) { const at = Math.floor(rnd() * (d.length - 40)), amp = 0.05 + rnd() * 0.15; for (let j = 0; j < 30; j++) d[at + j] += (rnd() * 2 - 1) * amp * (1 - j / 30); }
  const noiseGain = new GainNode(ctx, { gain: 0 });
  const noiseBand = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 1800, Q: 0.6 });
  const noise = new AudioBufferSourceNode(ctx, { buffer: noiseBuf, loop: true });
  noise.connect(noiseBand).connect(noiseGain).connect(speaker);
  noise.start();

  // the key click: a 12 ms filtered tick
  const clickBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.012), ctx.sampleRate), cd = clickBuf.getChannelData(0);
  for (let i = 0; i < cd.length; i++) cd[i] = (rnd() * 2 - 1) * (1 - i / cd.length) ** 3;
  const click = (at) => { const s = new AudioBufferSourceNode(ctx, { buffer: clickBuf }), g = new GainNode(ctx, { gain: P.click }); s.connect(g).connect(hp); s.start(at); };

  // announcement chime: two soft bell notes, down a third; the second sags out of tune when damaged
  const chimeBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 1.9), ctx.sampleRate), ch = chimeBuf.getChannelData(0);
  for (const [f, t0] of [[659.25, 0], [523.25 * 2 ** (-P.chime / 12), 0.42]]) {
    for (let i = Math.floor(t0 * ctx.sampleRate); i < ch.length; i++) {
      const t = i / ctx.sampleRate - t0, env = Math.min(1, t / 0.006) * Math.exp(-t / 0.42);
      ch[i] += 0.32 * env * (Math.sin(2 * Math.PI * f * t) + 0.28 * Math.sin(4 * Math.PI * f * t) + 0.12 * Math.sin(2 * Math.PI * 2.76 * f * t) * Math.exp(-t / 0.15));
    }
  }
  let current = null, paused = false, quietSince = -Infinity;
  const ready = fetch(`${base}manifest.json`).then((r) => (r.ok ? r.json() : [])).catch(() => [])
    .then((ids) => Promise.all(ids.map((id) => fetch(`${base}${id}.mp3`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b))
      .then((buf) => clips.set(id, buf)).catch(() => {}))));

  function stop() {
    if (!current) return;
    try { current.src.stop(); } catch {}
    const t = ctx.currentTime;
    quietSince = Math.min(quietSince, t);
    noiseGain.gain.cancelScheduledValues(t); noiseGain.gain.setTargetAtTime(0, t, 0.03);
    gate.gain.cancelScheduledValues(t); gate.gain.setValueAtTime(1, t);
    current = null;
  }
  function play(id) {
    const buf = clips.get(id);
    if (!buf) return null;
    stop();
    wake();
    at(speaker, nearest(speakers, ear) ?? [ear[0], ear[1] + 2, ear[2]]); // the speaker over you when the line starts
    const now = ctx.currentTime, lead = now - quietSince > CHIME_GAP ? CHIME_LEAD : 0;
    if (lead) { const c = new AudioBufferSourceNode(ctx, { buffer: chimeBuf }); c.connect(hp); c.start(now + 0.03); }
    const t = now + 0.05 + lead, len = buf.duration;
    quietSince = t + len;
    const src = new AudioBufferSourceNode(ctx, { buffer: buf });
    src.connect(hp);
    click(t - 0.03);
    src.start(t);
    if (P.tail) click(t + len + 0.02);
    noiseGain.gain.setTargetAtTime(1, t - 0.04, 0.02);
    noiseGain.gain.setTargetAtTime(0, t + len + 0.05, 0.05);
    for (const [at, dur] of dropouts(len, P.dropouts, hash(id))) {
      gate.gain.setValueAtTime(1, t + at); gate.gain.linearRampToValueAtTime(0.08, t + at + 0.008);
      gate.gain.setValueAtTime(0.08, t + at + dur); gate.gain.linearRampToValueAtTime(1, t + at + dur + 0.01);
    }
    current = { src };
    src.onended = () => { if (current?.src === src) current = null; };
    return len + lead;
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
    pause(on) { // the voice holds with the game
      if (on === paused) return;
      paused = on;
      if (on) ctx.suspend(); else ctx.resume();
    },
  };
}
