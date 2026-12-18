import { Vector3 } from 'three';
import { rand } from './common.js';
import { muzzleWorld } from '../tool.js';

// Screen-space feedback: the staged death and respawn transition, the water plunge, and the beam
// electrocution. createScreenEffects({low, reducedMotion}) → {update(state, frame, camera) → {holding},
// reset(), stats(), dispose()}
// DOM overlay layers (gradients, opacity, transforms) plus one 2D canvas of arcs, on top of the
// game canvas and below the HUD, so the pause screen stays readable. Hidden layers are
// display:none, so idle frames composite and write nothing. Without `document` (Node) the layers
// are plain objects and everything still runs.
// The sim respawns instantly; on `fall` / `burned` the camera is put back at the eye pose just
// before death and the death plays there while `holding` asks relay.js to freeze the sim:
//   die (0.7 s, burned 1 s) → black hold (0.15 s) → live camera, reboot wipe fade-in (0.5 s, not holding)
// The effect clock advances by frame.dt, so everything freezes while paused.
//
// Beam contact (state.contact, 0..2 s, lethal at 2) is electric, and scales with it:
// - crackle ticks every 25-55 ms re-roll everything below, so it buzzes instead of wobbling
// - the screen rim charges blue and shimmers with each tick (no drawn bolts while alive: they read
//   as stickers); bolts only storm in during the burned death
// - sharp camera jitter on each tick, with spasm kicks on the bigger hits
// - white-hot flashes on random ticks, at most 3 a second (photosensitivity: WCAG 2.3.1)
// - arcs are blue-white discharge crawling along the screen rim; a warm burn glow rises from below
// - interference: sparse static specks at the rim, jumped on every tick
// - glitch ticks: the game canvas gets a small red / cyan colour split (SVG filter)
// - a heartbeat pulse at the edges that quickens toward the 2 s limit, and the view tunnels in
// Burned: convulsions under a storm of arcs and three flashes, burn-out to white, then the picture
// collapses like a tube switching off: to a line, to a dot, to black.
// Reduced motion: no shake, flashes, tearing or collapse; arcs re-form slowly; colours and pulse stay.
// Security bolts (chamber 3): state.shock (0..1, lethal at 1) drives the same electric layers.
// `shocked` (shot down by a robot) is its own death, not the beam's burn-out: the last bolt knocks
// you back and you go down sideways, the rim charged cold blue, the view greying into black
// (no white flash, no picture collapse); reduced motion keeps the colours and the fade.
// `crushed` (Overload's ceiling comes down on you): a hard slam to the floor under a heavy shake,
// onto your side, and black; reduced motion keeps only the fade.

export const DIE = 0.7, BURN = 1, SHOT = 0.9, CRUSH = 0.8, HOLD = 0.15, FADE = 0.5;
const FLASH_GAP = 0.34; // seconds between full-screen flashes: under 3 a second

// paint on the lens: a soft tinted vignette with a few runs at the rim, no hard edges
const lensPaint = (rgb) => [[6, -2, 26], [38, -6, 18], [74, -3, 24], [102, 62, 20], [86, 104, 22], [16, 102, 24], [-4, 40, 18]]
  .map(([x, y, r]) => `radial-gradient(circle at ${x}% ${y}%,rgba(${rgb},.5),rgba(${rgb},.18) ${r * 0.6}%,transparent ${r}%)`)
  .concat(`radial-gradient(ellipse at 50% 48%,transparent 42%,rgba(${rgb},.28) 70%,rgba(${rgb},.62) 100%)`).join(',');
const CSS = (low) => `
.sfx{position:fixed;inset:0;z-index:9;pointer-events:none;overflow:hidden}
.sfx>div,.sfx>canvas{position:absolute;inset:0;display:none;opacity:0}
.sfx>canvas{width:100%;height:100%;-webkit-mask-image:radial-gradient(ellipse at 50% 50%,transparent 30%,rgba(0,0,0,.6) 60%,#000 88%);mask-image:radial-gradient(ellipse at 50% 50%,transparent 30%,rgba(0,0,0,.6) 60%,#000 88%)${low ? '' : ';filter:blur(.5px) drop-shadow(0 0 6px rgba(90,130,255,.7)) drop-shadow(0 0 18px rgba(60,90,255,.45))'}}
.sfx .heat{background:radial-gradient(ellipse 130% 75% at 50% 112%,rgba(255,170,80,.6) 0,rgba(235,60,25,.38) 40%,transparent 72%),radial-gradient(ellipse at 50% 45%,transparent 42%,rgba(50,0,6,.5) 78%,rgba(18,0,4,.92) 100%)}
.sfx .pulse{background:radial-gradient(ellipse at 50% 50%,transparent 48%,rgba(255,40,24,.22) 76%,rgba(255,70,40,.6) 100%)}
.sfx .charge{background:radial-gradient(ellipse at 50% 50%,transparent 48%,rgba(60,105,255,.32) 76%,rgba(125,170,255,.72) 100%);mix-blend-mode:screen}
.sfx .ion{background:radial-gradient(ellipse at 50% 50%,rgba(120,70,255,.08) 25%,rgba(140,90,255,.4) 62%,rgba(185,130,255,.85) 100%);mix-blend-mode:screen}
.sfx .grain{inset:-200px;mix-blend-mode:screen;background-size:192px 192px;image-rendering:pixelated;-webkit-mask-image:radial-gradient(ellipse at 50% 50%,transparent 38%,#000 80%);mask-image:radial-gradient(ellipse at 50% 50%,transparent 38%,#000 80%)}
.sfx .coatB{inset:-3%;background:${lensPaint('43,98,255')}}
.sfx .coatS{inset:-3%;background:${lensPaint('255,106,26')}}
.sfx .flash{background:radial-gradient(ellipse at 50% 60%,#fff 18%,rgba(214,228,255,.9) 58%,rgba(120,150,255,.55))}
.sfx .murk{inset:-24px;background:linear-gradient(180deg,rgba(80,180,210,.5),rgba(10,52,84,.9) 62%,rgba(2,14,30,.97))${low ? '' : ';-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px)'}}
.sfx .bubbles{bottom:-100%;background-size:100% 50%;background-image:
  radial-gradient(circle at 12% 20%,rgba(220,250,255,.75) 0 3px,transparent 5px),radial-gradient(circle at 27% 64%,rgba(220,250,255,.6) 0 6px,transparent 8px),
  radial-gradient(circle at 39% 38%,rgba(220,250,255,.7) 0 2px,transparent 4px),radial-gradient(circle at 51% 82%,rgba(220,250,255,.55) 0 9px,transparent 12px),
  radial-gradient(circle at 63% 12%,rgba(220,250,255,.7) 0 4px,transparent 6px),radial-gradient(circle at 72% 55%,rgba(220,250,255,.6) 0 3px,transparent 5px),
  radial-gradient(circle at 84% 30%,rgba(220,250,255,.65) 0 7px,transparent 10px),radial-gradient(circle at 93% 74%,rgba(220,250,255,.7) 0 2px,transparent 4px),
  radial-gradient(circle at 6% 88%,rgba(220,250,255,.6) 0 5px,transparent 7px),radial-gradient(circle at 45% 6%,rgba(220,250,255,.5) 0 12px,transparent 15px)}
.sfx .ripple{background:repeating-radial-gradient(ellipse at 50% 42%,transparent 0 26px,rgba(210,245,255,.22) 29px,transparent 34px)}
.sfx .burn{background:radial-gradient(circle at 50% 55%,#fff 0,#fff6f2 38%,rgba(255,170,150,.97) 76%,rgba(200,20,40,.97) 100%)}
.sfx .vignette{background:radial-gradient(ellipse at 50% 50%,transparent 22%,rgba(0,0,0,.72) 62%,#000 100%)}
.sfx .black{background:#000}
.sfx .shot{background:radial-gradient(ellipse at 50% 50%,rgba(20,30,50,.25) 20%,rgba(30,60,140,.6) 62%,rgba(150,190,255,.85) 100%);${low ? '' : '-webkit-backdrop-filter:grayscale(1) brightness(.7);backdrop-filter:grayscale(1) brightness(.7);'}}
.sfx .crt{background:#fff;box-shadow:0 0 30px 10px rgba(255,140,150,.9),0 0 90px 30px rgba(255,40,60,.6)}
.sfx .scan{background:repeating-linear-gradient(0deg,rgba(113,245,224,.13) 0 1px,transparent 1px 3px),linear-gradient(rgba(113,245,224,.07),rgba(113,245,224,.07))}
.sfx .wipe{background:#000;box-shadow:0 -2px 0 #71f5e0,0 -10px 28px rgba(113,245,224,.55)}
`;
// Stacking order: the arc canvas goes in after `flash`, under the death layers.
const LAYERS = ['coatB', 'coatS', 'heat', 'pulse', 'grain', 'charge', 'ion', 'flash', 'zap', 'murk', 'bubbles', 'ripple', 'burn', 'shot', 'vignette', 'black', 'crt', 'scan', 'wipe'];

// Colour split for the game canvas on glitch ticks: red one way, green/blue the other.
const TEAR_SVG = `<filter id="sfx-tear" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
<feColorMatrix in="SourceGraphic" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0"/><feOffset dx="4" result="r"/>
<feColorMatrix in="SourceGraphic" values="0 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0"/><feOffset dx="-4" result="gb"/>
<feComposite in="r" in2="gb" operator="arithmetic" k2="1" k3="1"/></filter>`;

const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
const smooth = (a, b, x) => { const k = clamp01((x - a) / (b - a)); return k * k * (3 - 2 * k); };
const sgn = () => rand() * 2 - 1;

// Arc strokes, outer to inner: a wide blue glow, a pale blue sheath, then a white-hot core.
const GLOW = 'rgba(90,135,255,.14)', SHEATH = 'rgba(160,195,255,.42)', CORE = 'rgba(232,240,255,.85)';

export function createScreenEffects({ low = false, reducedMotion } = {}) {
  const hasDOM = typeof document !== 'undefined';
  if (reducedMotion === undefined) reducedMotion = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const motion = !reducedMotion, tearing = motion && !low;

  let root = { style: {} }, sheet = null, svg = null, ctx = null, game = null;
  const L = {};
  if (hasDOM) {
    sheet = document.createElement('style');
    sheet.textContent = CSS(low);
    document.head.appendChild(sheet);
    root = document.createElement('div');
    root.className = 'sfx';
    root.setAttribute('aria-hidden', 'true');
    if (tearing) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
      svg.style.position = 'absolute';
      svg.innerHTML = TEAR_SVG;
      document.body.appendChild(svg);
    }
  }
  for (const name of LAYERS) {
    const el = hasDOM ? document.createElement(name === 'zap' ? 'canvas' : 'div') : { style: {} };
    if (hasDOM) { el.className = name; root.appendChild(el); }
    L[name] = { el, o: 0, tf: '' };
  }
  if (hasDOM) {
    document.body.appendChild(root); ctx = L.zap.el.getContext('2d');
    // interference: sparse bright specks, screened over the view and jumped on every crackle tick
    const c = document.createElement('canvas'), n = 96;
    c.width = c.height = n;
    const g = c.getContext('2d'), im = g.createImageData(n, n);
    for (let i = 0; i < im.data.length; i += 4) {
      const v = rand() < 0.95 ? 0 : 90 + rand() * 165;
      im.data[i] = v * 0.82; im.data[i + 1] = v * 0.9; im.data[i + 2] = v; im.data[i + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    L.grain.el.style.backgroundImage = `url(${c.toDataURL()})`;
  }
  const offsets = svg?.querySelectorAll('feOffset');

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
  // passing through an ion field (EF): a violet vignette and a quick shake, every pass
  let ion = 0, ionT = 9, ionDir = 1;
  // paint over the lens: each drench tops up `coat`; `lens` eases toward it (in over ~0.4 s, out over ~2 s)
  const coat = { bounce: 0, speed: 0 }, lens = { bounce: 0, speed: 0 };
  const fromP = [0, 0, 0], fromQ = [0, 0, 0, 1];
  const out = { holding: false };
  // electric state, re-rolled on each crackle tick
  const z = { gun: false, flick: 0.5, charge: 0, tick: 0, beat: 0, flash: 0, lastFlash: -9, kick: 0, tear: 0, torn: false, arcs: 0, flashes: 0,
    jx: 0, jy: 0, jp: 0, jr: 0, kx: 0, ky: 0 };
  const dieTime = () => cause === 'burned' ? BURN : cause === 'shot' ? SHOT : cause === 'crushed' ? CRUSH : DIE;

  function start(event) {
    phase = 1; t = 0;
    cause = event.kind === 'burned' ? 'burned' : event.kind === 'shocked' ? 'shot' : event.kind === 'crushed' ? 'crushed' : event.cause === 'water' ? 'water' : 'pit';
    z.tick = 0; // first convulsion frame at once
    const f = event.from;
    if (f) {
      for (let i = 0; i < 3; i++) fromP[i] = f.position[i];
      for (let i = 0; i < 4; i++) fromQ[i] = f.quaternion[i];
    } else if (event.position) { // no pose given: stage it at the respawn point
      for (let i = 0; i < 3; i++) fromP[i] = event.position[i];
      fromQ[0] = fromQ[1] = fromQ[2] = 0; fromQ[3] = 1;
    }
  }

  // ---- arcs: midpoint-displaced bolts in a preallocated buffer, drawn on a reduced-size canvas
  const P = new Float32Array(2 * 33), Q = new Float32Array(2 * 17), muzzle = new Vector3();
  let W = 0, H = 0, mx = 0, my = 0;
  function bolt(buf, n, x0, y0, x1, y1, rough) {
    buf[0] = x0; buf[1] = y0; buf[2 * n] = x1; buf[2 * n + 1] = y1;
    for (let step = n; step > 1; step >>= 1) {
      for (let i = 0; i < n; i += step) {
        const a = 2 * i, b = 2 * (i + step), m = 2 * (i + (step >> 1));
        const dx = buf[b] - buf[a], dy = buf[b + 1] - buf[a + 1], off = sgn() * rough;
        buf[m] = (buf[a] + buf[b]) * 0.5 - dy * off;
        buf[m + 1] = (buf[a + 1] + buf[b + 1]) * 0.5 + dx * off;
      }
    }
  }
  function path(buf, i0, i1, ox, oy) {
    ctx.beginPath();
    ctx.moveTo(buf[2 * i0] + ox, buf[2 * i0 + 1] + oy);
    for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(buf[2 * i] + ox, buf[2 * i + 1] + oy);
  }
  // Glow, a pale sheath, then a white-hot core that thins toward the tip.
  function strokeBolt(buf, n, w) {
    const s = w * W / 960, q = n >> 2; // widths are tuned for a 960 px wide canvas
    ctx.strokeStyle = GLOW; ctx.lineWidth = 9 * s; path(buf, 0, n, 0, 0); ctx.stroke();
    ctx.strokeStyle = SHEATH; ctx.lineWidth = 2 * s; path(buf, 0, n, 0, 0); ctx.stroke();
    ctx.strokeStyle = CORE;
    ctx.lineWidth = 0.9 * s; path(buf, 0, q, 0, 0); ctx.stroke();
    ctx.lineWidth = 0.6 * s; path(buf, q, 3 * q, 0, 0); ctx.stroke();
    ctx.lineWidth = 0.35 * s; path(buf, 3 * q, n, 0, 0); ctx.stroke();
  }
  // A trunk from (x0, y0) by (dx, dy), a fainter twin channel beside it, and forks off the trunk.
  function arcFrom(x0, y0, dx, dy, w) {
    bolt(P, 32, x0, y0, x0 + dx, y0 + dy, 0.26);
    strokeBolt(P, 32, w);
    for (let f = 0, forks = 1 + (rand() * 3 | 0); f < forks; f++) {
      const i = 2 * (5 + (rand() * 22 | 0)), x = P[i], y = P[i + 1], turn = sgn() * 1.1;
      const c = Math.cos(turn), sn = Math.sin(turn), k = 0.2 + 0.35 * rand();
      bolt(Q, 16, x, y, x + (dx * c - dy * sn) * k, y + (dx * sn + dy * c) * k, 0.32);
      strokeBolt(Q, 16, w * 0.55);
    }
    if (rand() < 0.5) { bolt(P, 32, x0, y0, P[64], P[65], 0.2); strokeBolt(P, 32, w * 0.4); }
  }
  // A discharge crawling along a screen edge (bottom-weighted: the beam usually crosses the body
  // below the view), leaning in a little; `reach` of the half-diagonal long. It stays at the rim.
  function arc(reach, w) {
    const e = rand();
    let x0, y0, tx = 1, ty = 0, nx = 0, ny = 0;
    if (e < 0.4) { x0 = rand() * W; y0 = H + 2; ny = -1; }
    else if (e < 0.6) { x0 = -2; y0 = rand() * H; tx = 0; ty = 1; nx = 1; }
    else if (e < 0.8) { x0 = W + 2; y0 = rand() * H; tx = 0; ty = 1; nx = -1; }
    else { x0 = rand() * W; y0 = -2; ny = 1; }
    const len = reach * 0.42 * Math.sqrt(W * W + H * H) * (0.5 + 0.5 * rand()), dir = rand() < 0.5 ? -1 : 1, lean = 0.2 + 0.45 * rand();
    arcFrom(x0, y0, (tx * dir + nx * lean) * len, (ty * dir + ny * lean) * len, w);
  }
  // Over the gun: from below the screen up the barrel to the muzzle, or leaping off the muzzle.
  function gunArc(w) {
    if (rand() < 0.6) { const x = mx + (W - mx) * (0.2 + 0.8 * rand()); arcFrom(x, H + 4, mx - x, my - H - 4, w); }
    else arcFrom(mx, my, sgn() * W * 0.12, -rand() * H * 0.15, w * 0.8);
  }
  function drawZap(power, reach, w, camera) {
    z.arcs = power > 0 ? Math.round(1 + 6 * power * power) : 0;
    z.gun = power > 0 && camera && rand() < 0.3 + 0.7 * power;
    if (!ctx) return;
    const tw = Math.ceil(innerWidth * (low ? 0.4 : 0.6)), th = Math.ceil(innerHeight * (low ? 0.4 : 0.6));
    if (tw !== W || th !== H) { L.zap.el.width = W = tw; L.zap.el.height = H = th; }
    if (!z.arcs && !z.gun) { ctx.clearRect(0, 0, W, H); return; }
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    for (let i = 0; i < z.arcs; i++) arc(reach, w);
    if (z.gun) { // the muzzle on screen, where tool.js draws it at rest
      muzzleWorld(camera, 0, muzzle, 0.5).project(camera);
      mx = (muzzle.x * 0.5 + 0.5) * W; my = (0.5 - muzzle.y * 0.5) * H;
      gunArc(w);
    }
  }

  // The game canvas tears on glitch ticks. Found lazily: relay.js owns it.
  function tear(on, power) {
    if (!svg) return;
    game ??= document.querySelector('body > canvas');
    if (!game) return;
    if (on) {
      const split = Math.round(1 + 4 * power);
      offsets[0].setAttribute('dx', split); offsets[1].setAttribute('dx', -split);
    }
    if (on !== z.torn) game.style.filter = (z.torn = on) ? 'url(#sfx-tear)' : '';
  }

  // One crackle tick: re-roll the jitter, flashes, tears and arcs for the next 25-55 ms.
  function crackle(power, dying, camera) {
    z.tick = motion ? 0.025 + 0.03 * rand() : 0.3;
    z.jx = sgn(); z.jy = sgn(); z.jp = sgn(); z.jr = sgn();
    const blank = motion && !dying && rand() < 0.25 - 0.18 * power; // arcs drop out: crackle, not glow
    if (motion) {
      const hit = rand() < (dying ? 0.5 : 0.04 + 0.3 * power * power);
      if (hit) { z.kick = 1; z.kx = sgn(); z.ky = sgn(); }
      if ((hit || dying) && clock - z.lastFlash >= FLASH_GAP && rand() < (dying ? 1 : 0.25 + 0.6 * power)) {
        z.flash = dying ? 0.85 : 0.06 + 0.14 * power; z.lastFlash = clock; z.flashes++;
      }
      z.tear = rand() < (dying ? 0.8 : power * power * 0.4) ? 1 : 0;
    }
    if (shown(L.grain)) L.grain.el.style.backgroundPosition = `${rand() * 192 | 0}px ${rand() * 192 | 0}px`;
    if (tearing) tear(z.tear > 0, power);
    z.flick = motion ? rand() : 0.5;
    if (blank || !dying) { z.arcs = 0; z.gun = false; return; } // live contact: the rim charges, no bolts
    drawZap(power, dying ? 0.95 : 0.2 + 0.6 * power, dying ? 1.5 : 0.7 + 0.5 * power, dying ? null : camera);
  }

  function electric(dt, power, dying, camera) {
    if (power <= 0) {
      if (z.live) { z.live = false; tear(false, 0); drawZap(0, 0, 0, null); }
      put(L.zap, 0); put(L.flash, 0); put(L.pulse, 0); put(L.grain, 0); put(L.charge, 0);
      z.beat = z.flash = z.kick = z.charge = 0;
      return;
    }
    z.live = true;
    // the heartbeat quickens from ~1.3 to ~8 beats a second toward the limit; gentle when reduced
    z.beat += dt * (motion ? 1.3 + 6.7 * power * power : 0.8);
    const f = z.beat % 1, beat = motion ? Math.exp(-f * 7) : 0.5 - 0.5 * Math.cos(f * 6.2832);
    put(L.pulse, beat * (0.1 + 0.8 * power * Math.sqrt(power)));
    put(L.grain, (dying ? 0.5 : power * (0.1 + 0.3 * power)) * (motion ? 1 : 0.5));
    z.tick -= dt;
    if (z.tick <= 0 && dt > 0) crackle(power, dying, camera);
    if (!dt) { z.flash = 0; if (z.torn) tear(false, 0); } // paused: no frozen flash or tear
    if (ctx && W && dt > 0) { // afterglow: arcs fade out over ~0.1 s instead of popping off
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = `rgba(0,0,0,${(1 - Math.exp(-dt / (motion ? 0.06 : 0.25))).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }
    // the screen rim charges blue, flickering with each crackle tick (eased: a shimmer, not a strobe)
    const target = dying ? 0 : power * (0.4 + 0.3 * z.flick);
    z.charge += (target - z.charge) * (1 - Math.exp(-dt / 0.05));
    put(L.charge, z.charge);
    z.flash *= Math.exp(-dt / 0.05);
    z.kick *= Math.exp(-dt / 0.07);
    put(L.flash, z.flash);
    put(L.zap, dying ? 1 : motion ? 0.55 + 0.45 * power : 0.6);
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
      } else if (cause === 'crushed') { // slammed flat: down hard, onto your side, shaking
        const c = smooth(0, 0.3, k);
        drop = 1.3 * c; pitch = -0.45 * c; roll = 0.9 * c * c;
        amp = 0.11 * Math.exp(-t / 0.12) + 0.008;
      } else if (cause === 'shot') { // the bolt knocks you back, a stagger, then down onto your side
        const hit = Math.exp(-t / 0.08), c = smooth(0.15, 0.85, k);
        drop = 1.25 * c * c; pitch = 0.35 * smooth(0, 0.25, k) - 0.15 * c; roll = -1.25 * c * c;
        camera.translateZ(0.25 * smooth(0, 0.2, k));
        amp = 0.03 * hit;
      } else { // burned: convulsing on the beam, knees giving, then the picture dies
        const c = smooth(0.1, 0.6, k), fit = 1 - smooth(0.45, 0.62, k);
        drop = 0.9 * c * c; pitch = -0.25 * c; roll = 0.7 * c * c;
        // violent jerks, a new pose every crackle tick
        const j = fit * (0.05 + 0.06 * z.kick);
        camera.position.x += 0.04 * fit * z.jx;
        camera.position.y += 0.03 * fit * z.jy;
        pitch += j * z.jp; roll += j * 1.4 * z.jr;
        camera.rotateY(j * z.jx);
        amp = 0;
      }
      camera.position.y -= drop;
      camera.position.x += amp * Math.sin(clock * 71.3);
      camera.position.y += amp * Math.sin(clock * 89.7 + 1.1);
      camera.rotateX(pitch + amp * 0.8 * Math.sin(clock * 63.1 + 0.5));
      camera.rotateZ(roll + amp * 0.8 * Math.sin(clock * 47.9 + 2.3));
    }
    camera.updateMatrixWorld();
  }

  // Live camera while touching the beam: sharp per-tick jitter plus decaying spasm kicks.
  function jitter(camera) {
    const a = heat * heat, m = 0.002 + 0.009 * a, r = 0.0025 + 0.02 * a, kick = z.kick * (0.006 + 0.03 * a);
    camera.position.x += m * z.jx + 0.01 * kick * z.kx;
    camera.position.y += m * z.jy + 0.01 * kick * z.ky;
    camera.rotateX(r * z.jp + kick * z.ky);
    camera.rotateY(r * 0.6 * z.jx + kick * z.kx);
    camera.rotateZ(r * 1.2 * z.jr);
    camera.updateMatrixWorld();
  }

  // paint on the lens: eases in, lingers, then slowly slides down and fades
  function paintLens(dt) {
    for (const [c, layer] of [['bounce', L.coatB], ['speed', L.coatS]]) {
      coat[c] = phase === 2 ? 0 : Math.max(0, coat[c] - dt * 0.5);
      lens[c] = phase === 2 ? 0 : lens[c] + (coat[c] - lens[c]) * (1 - Math.exp(-dt * (coat[c] > lens[c] ? 6 : 2.5)));
      const o = lens[c] < 0.01 ? 0 : 0.85 * smooth(0, 0.8, lens[c]);
      put(layer, o);
      if (o && motion) transform(layer, `translateY(${(4 * (1 - lens[c])).toFixed(2)}%)`);
    }
  }

  function overlays(k) {
    const die = phase === 1, water = die && cause === 'water', burned = die && cause === 'burned', shot = die && cause === 'shot';
    put(L.shot, shot ? smooth(0, 0.25, k) : 0);
    // contact: a hot edge that tunnels the view in as death nears
    put(L.heat, heat * (0.45 + 0.55 * heat));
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
    // burned: burn-out to white, then the tube dies: white collapses to a line, then a dot
    let crt = 0;
    if (burned) {
      put(L.burn, smooth(0.3, 0.6, k) * (1 - smooth(0.6, 0.64, k)));
      crt = k < 0.6 ? 0 : motion ? 1 - smooth(0.9, 0.97, k) : 1 - smooth(0.62, 0.85, k);
      if (motion && crt) {
        const sy = 1 - 0.996 * smooth(0.6, 0.76, k), sx = 1 - 0.997 * smooth(0.78, 0.92, k);
        transform(L.crt, `scale(${sx.toFixed(4)},${sy.toFixed(4)})`);
      }
    } else put(L.burn, 0);
    put(L.crt, crt);
    // closing darkness, then black; a strong burn tunnels in before death
    const close = !die ? 0.65 * smooth(0.5, 1, heat) : cause === 'pit' ? smooth(0, 0.45, k) : burned ? 0 : smooth(0.05, 0.6, k);
    put(L.vignette, phase === 2 ? 1 : close);
    put(L.black, phase === 2 ? 1 : burned ? (k >= 0.6 ? 1 : 0) : die ? smooth(0.6, 1, k) : 0);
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
        if (kind === 'fall' || kind === 'burned' || kind === 'shocked' || kind === 'crushed') start(events[i]);
        else if (kind === 'drenched') { const c = events[i].coat; coat[c] = Math.min(1, coat[c] + 0.2); }
        else if (kind === 'fieldPass' || kind === 'fieldCleared') { ion = 1; ionT = 0; ionDir = Math.random() < 0.5 ? -1 : 1; }
      }
      if (phase === 1 && t >= dieTime()) { phase = 2; t -= dieTime(); }
      if (phase === 2 && t >= HOLD) { phase = 3; t -= HOLD; }
      if (phase === 3 && t >= FADE) { phase = 0; t = 0; }

      // heat follows contact quickly and cools smoothly; a burn holds it until the picture dies
      const burning = phase === 1 && cause === 'burned';
      const target = burning ? 1 : phase === 2 ? 0 : clamp01(Math.max((state.contact || 0) / 2, state.shock || 0));
      if (phase === 2) heat = 0;
      else heat += (target - heat) * (1 - Math.exp(-dt / (target > heat ? 0.06 : 0.3)));
      if (heat < 0.002 && target === 0) heat = 0;

      const k = phase === 1 ? t / dieTime() : phase === 3 ? t / FADE : 0;
      // electricity: off once the burned picture has collapsed, and during other deaths
      const live = phase === 0 || phase === 3, fit = burning && k < 0.6;
      electric(dt, fit ? 1 : live ? heat : 0, fit, camera);
      if (camera && phase === 1) stage(camera, k);
      else if (camera && motion && heat > 0.01) jitter(camera);
      overlays(k);
      paintLens(dt);
      ion *= Math.exp(-dt / 0.45); if (ion < 0.03) ion = 0;
      put(L.ion, phase ? 0 : 0.9 * ion);
      ionT += dt;
      if (camera && motion && !phase && ionT < 0.4) { // a damped buzz: a jolt of ~2 degrees, gone in 0.4 s
        const e = Math.exp(-ionT / 0.1), a = 0.035 * e * Math.sin(ionT * 70);
        camera.rotateZ(a * ionDir); camera.rotateX(0.5 * a); camera.rotateY(0.3 * e * Math.sin(ionT * 53 + 1) * 0.035);
        camera.position.y += 0.015 * e * Math.sin(ionT * 61); camera.updateMatrixWorld();
      }
      out.holding = phase === 1 || phase === 2;
      return out;
    },
    reset() {
      phase = 0; t = 0; heat = 0; ion = 0; ionT = 9; out.holding = false; coat.bounce = coat.speed = lens.bounce = lens.speed = 0;
      electric(0, 0, false, null);
      for (const name of LAYERS) put(L[name], 0);
    },
    stats: () => ({ phase: ['idle', 'die', 'hold', 'fade'][phase], t, heat, cause, arcs: z.arcs, charge: z.charge, flashes: z.flashes,
      torn: z.torn, layers: Object.fromEntries(LAYERS.map((n) => [n, L[n].o])) }),
    dispose() {
      tear(false, 0);
      root.remove?.();
      sheet?.remove();
      svg?.remove();
    },
  };
}
