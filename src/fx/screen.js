// Screen-space feedback: the staged death and respawn transition, the water plunge, and the beam
// heat edge. createScreenEffects({low, reducedMotion}) → {update(state, frame, camera) → {holding},
// reset(), stats(), dispose()}
// DOM overlay layers (gradients, opacity, transforms) on top of the canvas, below the HUD, so the
// pause screen stays readable. Hidden layers are display:none, so idle frames composite and write
// nothing. Without `document` (Node) the layers are plain objects and everything still runs.
// The sim respawns instantly; on `fall` / `burned` the camera is put back at the eye pose just
// before death and the death plays there while `holding` asks relay.js to freeze the sim:
//   die (0.7 s) → black hold (0.15 s) → live camera, reboot wipe fade-in (0.5 s, not holding)
// The effect clock advances by frame.dt, so everything freezes while paused.

export const DIE = 0.7, HOLD = 0.15, FADE = 0.5;

const CSS = (low) => `
.sfx{position:fixed;inset:0;z-index:9;pointer-events:none;overflow:hidden}
.sfx>div{position:absolute;inset:0;display:none;opacity:0}
.sfx .heat{background:radial-gradient(ellipse at 50% 50%,transparent 40%,rgba(255,96,32,.32) 66%,rgba(255,44,12,.85) 100%)}
.sfx .shimmer{inset:-12px;background:repeating-linear-gradient(0deg,rgba(255,140,70,.09) 0 2px,transparent 2px 9px);
  box-shadow:inset 7px 0 22px rgba(255,0,70,.5),inset -7px 0 22px rgba(0,220,255,.4);
  -webkit-mask-image:radial-gradient(ellipse,transparent 35%,#000 80%);mask-image:radial-gradient(ellipse,transparent 35%,#000 80%)}
.sfx .murk{inset:-24px;background:linear-gradient(180deg,rgba(80,180,210,.5),rgba(10,52,84,.9) 62%,rgba(2,14,30,.97))${low ? '' : ';-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px)'}}
.sfx .bubbles{bottom:-100%;background-size:100% 50%;background-image:
  radial-gradient(circle at 12% 20%,rgba(220,250,255,.75) 0 3px,transparent 5px),radial-gradient(circle at 27% 64%,rgba(220,250,255,.6) 0 6px,transparent 8px),
  radial-gradient(circle at 39% 38%,rgba(220,250,255,.7) 0 2px,transparent 4px),radial-gradient(circle at 51% 82%,rgba(220,250,255,.55) 0 9px,transparent 12px),
  radial-gradient(circle at 63% 12%,rgba(220,250,255,.7) 0 4px,transparent 6px),radial-gradient(circle at 72% 55%,rgba(220,250,255,.6) 0 3px,transparent 5px),
  radial-gradient(circle at 84% 30%,rgba(220,250,255,.65) 0 7px,transparent 10px),radial-gradient(circle at 93% 74%,rgba(220,250,255,.7) 0 2px,transparent 4px),
  radial-gradient(circle at 6% 88%,rgba(220,250,255,.6) 0 5px,transparent 7px),radial-gradient(circle at 45% 6%,rgba(220,250,255,.5) 0 12px,transparent 15px)}
.sfx .ripple{background:repeating-radial-gradient(ellipse at 50% 42%,transparent 0 26px,rgba(210,245,255,.22) 29px,transparent 34px)}
.sfx .burn{background:radial-gradient(circle at 50% 50%,#fffff2 0,rgba(255,206,130,.96) 32%,rgba(255,76,22,.93) 72%,rgba(120,0,0,.97) 100%)}
.sfx .vignette{background:radial-gradient(ellipse at 50% 50%,transparent 22%,rgba(0,0,0,.72) 62%,#000 100%)}
.sfx .black{background:#000}
.sfx .scan{background:repeating-linear-gradient(0deg,rgba(113,245,224,.13) 0 1px,transparent 1px 3px),linear-gradient(rgba(113,245,224,.07),rgba(113,245,224,.07))}
.sfx .wipe{background:#000;box-shadow:0 -2px 0 #71f5e0,0 -10px 28px rgba(113,245,224,.55)}
`;
const LAYERS = ['heat', 'shimmer', 'murk', 'bubbles', 'ripple', 'burn', 'vignette', 'black', 'scan', 'wipe'];

const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
const smooth = (a, b, x) => { const k = clamp01((x - a) / (b - a)); return k * k * (3 - 2 * k); };

export function createScreenEffects({ low = false, reducedMotion } = {}) {
  const hasDOM = typeof document !== 'undefined';
  if (reducedMotion === undefined) reducedMotion = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const motion = !reducedMotion;

  let root = { style: {} }, sheet = null;
  const L = {};
  if (hasDOM) {
    sheet = document.createElement('style');
    sheet.textContent = CSS(low);
    document.head.appendChild(sheet);
    root = document.createElement('div');
    root.className = 'sfx';
    root.setAttribute('aria-hidden', 'true');
  }
  for (const name of LAYERS) {
    const el = hasDOM ? document.createElement('div') : { style: {} };
    if (hasDOM) { el.className = name; root.appendChild(el); }
    L[name] = { el, o: 0, tf: '' };
  }
  if (hasDOM) document.body.appendChild(root);

  // opacity, quantised and written only on change; display:none at zero
  function put(layer, o) {
    o = o < 0.004 ? 0 : Math.round(Math.min(o, 1) * 250) / 250;
    if (o === layer.o) return;
    if (!o) layer.el.style.display = 'none';
    else {
      if (!layer.o) layer.el.style.display = 'block';
      layer.el.style.opacity = o;
    }
    layer.o = o;
  }
  // transforms only matter while shown; skip the string work otherwise
  const shown = (layer) => layer.o > 0;
  function transform(layer, value) {
    if (value !== layer.tf) layer.el.style.transform = layer.tf = value;
  }

  // transition: phase 0 idle, 1 die, 2 hold, 3 fade
  let phase = 0, t = 0, cause = 'pit', clock = 0, heat = 0;
  const fromP = [0, 0, 0], fromQ = [0, 0, 0, 1];
  const out = { holding: false };

  function start(event) {
    phase = 1; t = 0;
    cause = event.kind === 'burned' ? 'burned' : event.cause === 'water' ? 'water' : 'pit';
    const f = event.from;
    if (f) {
      for (let i = 0; i < 3; i++) fromP[i] = f.position[i];
      for (let i = 0; i < 4; i++) fromQ[i] = f.quaternion[i];
    } else if (event.position) { // no pose given: stage it at the respawn point
      for (let i = 0; i < 3; i++) fromP[i] = event.position[i];
      fromQ[0] = fromQ[1] = fromQ[2] = 0; fromQ[3] = 1;
    }
  }

  // Camera at the death pose, sinking / tumbling / collapsing. k = 0..1 through the die phase.
  function stage(camera, k) {
    camera.position.fromArray(fromP);
    camera.quaternion.fromArray(fromQ);
    if (motion) {
      let drop, pitch, roll, amp;
      const s = k * k * (3 - 2 * k);
      if (cause === 'water') { // plunge: slam, sink and tilt back toward the surface
        drop = 1.1 * s; pitch = 0.38 * s; roll = 0.2 * s;
        amp = 0.06 * Math.exp(-t / 0.16) + 0.006;
      } else if (cause === 'pit') { // free fall into space, tumbling forward and over
        drop = 4.9 * t * t; pitch = -1.15 * k * k; roll = 1.4 * k * k;
        amp = 0.004;
      } else { // burned: knees give, then the body drops onto its side
        const c = smooth(0.12, 0.8, k);
        drop = 1.25 * c * c; pitch = -0.22 * c; roll = 1.2 * c * c;
        amp = 0.014 * (1 - c) + (k > 0.8 ? 0.03 * Math.exp(-(k - 0.8) * 20) : 0); // tremble, then floor hit
      }
      camera.position.y -= drop;
      camera.position.x += amp * Math.sin(clock * 71.3);
      camera.position.y += amp * Math.sin(clock * 89.7 + 1.1);
      camera.rotateX(pitch + amp * 0.8 * Math.sin(clock * 63.1 + 0.5));
      camera.rotateZ(roll + amp * 0.8 * Math.sin(clock * 47.9 + 2.3));
    }
    camera.updateMatrixWorld();
  }

  function overlays(k) {
    const die = phase === 1, water = die && cause === 'water', burned = die && cause === 'burned';
    // beam heat edge, with a chromatic heat shimmer
    put(L.heat, heat * (0.55 + 0.45 * heat) * (1 + 0.1 * Math.sin(clock * 9.3)));
    put(L.shimmer, heat * 0.85);
    if (motion && shown(L.shimmer)) {
      const a = 1 + 3 * heat;
      transform(L.shimmer, `translate(${(a * Math.sin(clock * 23.1)).toFixed(1)}px,${(a * Math.sin(clock * 31.7 + 1)).toFixed(1)}px) scaleY(${(1 + 0.01 * heat * Math.sin(clock * 13)).toFixed(3)})`);
    }
    // water plunge: blue murk with a wobble, rising bubbles, an impact ripple
    put(L.murk, water ? 0.92 * smooth(0, 0.35, k) : 0);
    put(L.bubbles, water ? smooth(0.05, 0.3, k) * (1 - smooth(0.75, 1, k)) : 0);
    put(L.ripple, water ? 0.85 * (1 - smooth(0, 0.55, k)) : 0);
    if (water && motion) {
      const w = Math.sin(t * 17), w2 = Math.sin(t * 11 + 1.3);
      transform(L.murk, `translate(${(6 * w).toFixed(1)}px,${(4 * w2).toFixed(1)}px) skewX(${(1.8 * w2).toFixed(2)}deg) scale(1.04)`);
      transform(L.bubbles, `translate3d(${(5 * w).toFixed(1)}px,${(-50 * k).toFixed(2)}%,0)`);
      transform(L.ripple, `scale(${(0.7 + 1.6 * k).toFixed(3)})`);
    }
    // burned: hot red, then white burn-out
    put(L.burn, burned ? 0.96 * smooth(0.15, 0.62, k) : 0);
    // closing darkness, then black
    const close = !die ? 0 : cause === 'pit' ? smooth(0, 0.45, k) : smooth(0.05, 0.6, k);
    put(L.vignette, phase === 2 ? 1 : close);
    put(L.black, phase === 2 ? 1 : die ? smooth(cause === 'burned' ? 0.72 : 0.6, 1, k) : 0);
    // reboot: a teal wipe line reveals the live view top-down through fading scanlines
    const fade = phase === 3, e = fade ? 1 - (1 - k) ** 3 : 0;
    put(L.wipe, fade && e < 1 ? 1 : 0);
    if (fade) transform(L.wipe, `translateY(${(103 * e).toFixed(2)}%)`);
    put(L.scan, fade ? 0.7 * (1 - k) * (0.8 + 0.2 * Math.sin(clock * 60)) : 0);
  }

  return {
    update(state = {}, frame = {}, camera) {
      const dt = frame.dt || 0;
      clock += dt;
      if (phase) t += dt;
      const events = frame.events;
      if (events) for (let i = 0; i < events.length; i++) {
        const kind = events[i].kind;
        if (kind === 'fall' || kind === 'burned') start(events[i]);
      }
      if (phase === 1 && t >= DIE) { phase = 2; t -= DIE; }
      if (phase === 2 && t >= HOLD) { phase = 3; t -= HOLD; }
      if (phase === 3 && t >= FADE) { phase = 0; t = 0; }

      // heat follows contact quickly and cools smoothly; a burn holds it until the screen is black
      const target = phase === 1 && cause === 'burned' ? 1 : phase === 2 ? 0 : clamp01((state.contact || 0) / 2);
      if (phase === 2) heat = 0;
      else heat += (target - heat) * (1 - Math.exp(-dt / (target > heat ? 0.06 : 0.3)));
      if (heat < 0.002 && target === 0) heat = 0;

      const k = phase === 1 ? t / DIE : phase === 3 ? t / FADE : 0;
      if (camera && phase === 1) stage(camera, k);
      else if (camera && motion && heat > 0.01) { // small heat shake on the live camera
        const a = 0.006 * heat;
        camera.position.x += a * Math.sin(clock * 67.3);
        camera.position.y += a * Math.sin(clock * 83.1 + 0.7);
        camera.rotateZ(a * 1.2 * Math.sin(clock * 53.7 + 1.9));
        camera.updateMatrixWorld();
      }
      overlays(k);
      out.holding = phase === 1 || phase === 2;
      return out;
    },
    reset() {
      phase = 0; t = 0; heat = 0; out.holding = false;
      for (const name of LAYERS) put(L[name], 0);
    },
    stats: () => ({ phase: ['idle', 'die', 'hold', 'fade'][phase], t, heat, cause, layers: Object.fromEntries(LAYERS.map((n) => [n, L[n].o])) }),
    dispose() {
      root.remove?.();
      sheet?.remove();
    },
  };
}
