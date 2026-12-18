// Synthesised set-piece sounds (no files, so no licences): the core's death boom,
// the dome's glass coming down, and the evacuation alarm. Without Web Audio it is silent.
export function createSfx() {
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC || typeof addEventListener !== 'function') return { boom() {}, shatter() {}, alarm() {}, sizzle() {}, dispose() {} };
  const ctx = new AC();
  const out = ctx.createDynamicsCompressor();
  out.threshold.value = -14; out.ratio.value = 6;
  const master = ctx.createGain(); master.gain.value = .8;
  out.connect(master).connect(ctx.destination);
  const wake = () => { if (ctx.state === 'suspended') ctx.resume(); };
  addEventListener('pointerdown', wake); addEventListener('keydown', wake);
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

  function env(gain, t, peak, attack, decay) {
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  function hiss(t, length, filter, from, to, peak, attack, decay) {
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = filter;
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + length);
    const g = ctx.createGain(); env(g, t, peak, attack, decay);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 1.5); src.stop(t + attack + decay + .05);
  }
  // A looping crackle whose level follows the beam's scorch (0..1).
  let fry = null;
  function sizzle(level) {
    if (!fry) {
      if (level < .01) return;
      const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
      const band = ctx.createBiquadFilter(); band.type = 'bandpass'; band.frequency.value = 3200; band.Q.value = .7;
      const gate = ctx.createGain(); gate.gain.value = 0;
      // Crackle: a fast random tremolo from a second noise read at a low rate.
      const crack = ctx.createBufferSource(); crack.buffer = noise; crack.loop = true; crack.playbackRate.value = .004;
      const depth = ctx.createGain(); depth.gain.value = .9;
      crack.connect(depth).connect(gate.gain);
      const amp = ctx.createGain(); amp.gain.value = 0;
      src.connect(band).connect(gate).connect(amp).connect(out);
      src.start(); crack.start();
      fry = { amp, band };
    }
    const t = ctx.currentTime;
    fry.amp.gain.setTargetAtTime(.35 * level, t, .03);
    fry.band.frequency.setTargetAtTime(2400 + 2600 * level, t, .05);
  }
  return {
    sizzle,
    boom() {
      const t = ctx.currentTime + .02;
      // Sub drop you feel more than hear.
      const sub = ctx.createOscillator(); sub.type = 'sine';
      sub.frequency.setValueAtTime(95, t); sub.frequency.exponentialRampToValueAtTime(26, t + 2.2);
      const g = ctx.createGain(); env(g, t, .95, .015, 2.6);
      sub.connect(g).connect(out); sub.start(t); sub.stop(t + 2.7);
      hiss(t, .15, 'highpass', 2600, 1200, .55, .004, .22);      // the crack
      hiss(t, 3, 'lowpass', 2400, 110, .9, .02, 3.4);            // the body
      hiss(t + .25, 6, 'lowpass', 160, 60, .5, .6, 6);           // the rumble after
      for (const d of [.48, 1.1, 1.95]) hiss(t + d, 1.2, 'lowpass', 1400, 150, .35, .01, 1.3); // secondary blasts
    },
    shatter(delay = 0) {
      const t0 = ctx.currentTime + delay;
      hiss(t0, 2, 'highpass', 5000, 3000, .12, .05, 2.2);
      for (let i = 0; i < 46; i++) {
        const t = t0 + Math.pow(Math.random(), 1.6) * 2.6;
        const o = ctx.createOscillator(); o.type = 'sine';
        o.frequency.value = 2400 + Math.random() * 5200;
        const g = ctx.createGain(); env(g, t, .02 + Math.random() * .04, .002, .08 + Math.random() * .35);
        o.connect(g).connect(out); o.start(t); o.stop(t + .5);
      }
    },
    alarm(delay = 0) {
      // A slow two-tone horn, four cycles, quiet under the rumble.
      const t0 = ctx.currentTime + delay;
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1300;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0);
      for (let i = 0; i < 4; i++) {
        const t = t0 + i * 1.3;
        o.frequency.setValueAtTime(440, t); o.frequency.setValueAtTime(330, t + .65);
        g.gain.exponentialRampToValueAtTime(.07, t + .08); g.gain.setValueAtTime(.07, t + 1.15);
        g.gain.exponentialRampToValueAtTime(.0001, t + 1.28);
      }
      o.connect(f).connect(g).connect(out); o.start(t0); o.stop(t0 + 5.3);
    },
    dispose() {
      removeEventListener('pointerdown', wake); removeEventListener('keydown', wake);
      ctx.close();
    },
  };
}
