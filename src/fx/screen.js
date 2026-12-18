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
// - arcs branch in from the screen edges, reaching further in and multiplying as contact rises,
//   and crawl over the gun from its muzzle (drawn here, over the viewmodel, which tool.js owns)
// - sharp camera jitter on each tick, with spasm kicks on the bigger hits
// - white-hot flashes on random ticks, at most 3 a second (photosensitivity: WCAG 2.3.1)
// - tearing: on glitch ticks the game canvas is run through an SVG filter that slices it into
//   shifted scanline bands with a red / cyan split; tear lines are drawn over it too
// - a heartbeat pulse at the edges that quickens toward the 2 s limit, and the view tunnels in
// Burned: convulsions under a storm of arcs and three flashes, burn-out to white, then the picture
// collapses like a tube switching off: to a line, to a dot, to black.
// Reduced motion: no shake, flashes, tearing or collapse; arcs re-form slowly; colours and pulse stay.

export const DIE = 0.7, BURN = 1, HOLD = 0.15, FADE = 0.5;
const FLASH_GAP = 0.34; // seconds between full-screen flashes: under 3 a second

const CSS = (low) => `
.sfx{position:fixed;inset:0;z-index:9;pointer-events:none;overflow:hidden}
.sfx>div,.sfx>canvas{position:absolute;inset:0;display:none;opacity:0}
.sfx>canvas{width:100%;height:100%${low ? '' : ';filter:drop-shadow(0 0 2px #ff3a5a) drop-shadow(0 0 9px rgba(255,20,60,.85))'}}
.sfx .heat{background:radial-gradient(ellipse at 50% 50%,transparent 40%,rgba(110,0,24,.3) 66%,rgba(30,0,10,.9) 100%)}
.sfx .pulse{background:radial-gradient(ellipse at 50% 50%,transparent 36%,rgba(255,20,50,.35) 66%,rgba(255,40,70,.85) 100%)}
.sfx .flash{background:radial-gradient(ellipse at 50% 60%,#fff 30%,#ffe8f0 70%,#ffc2c8)}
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
.sfx .crt{background:#fff;box-shadow:0 0 30px 10px rgba(255,140,150,.9),0 0 90px 30px rgba(255,40,60,.6)}
.sfx .scan{background:repeating-linear-gradient(0deg,rgba(113,245,224,.13) 0 1px,transparent 1px 3px),linear-gradient(rgba(113,245,224,.07),rgba(113,245,224,.07))}
.sfx .wipe{background:#000;box-shadow:0 -2px 0 #71f5e0,0 -10px 28px rgba(113,245,224,.55)}
`;
// Stacking order: the arc canvas goes in after `flash`, under the death layers.
const LAYERS = ['heat', 'pulse', 'flash', 'zap', 'murk', 'bubbles', 'ripple', 'burn', 'vignette', 'black', 'crt', 'scan', 'wipe'];

// Scanline tear and RGB split for the game canvas. R holds the horizontal shift: banded noise,
// quantised so most rows stay put and a few slices jump. G is pinned to 0.5 (no vertical shift).
const TEAR_SVG = `<filter id="sfx-tear" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
<feTurbulence type="fractalNoise" baseFrequency="0.00001 0.03" numOctaves="2" seed="1"/>
<feComponentTransfer result="map"><feFuncR type="discrete" tableValues="0 .5 .5 .5 .5 .5 .5 .5 .5 1 .5 .5 .5 .5 .5 .5 .5 .5 .5 .2 .5 .5 .5 .5 .5 .5 .5 .5 .8 .5 .5 .5 .5 .5 .5 .5"/><feFuncG type="discrete" tableValues=".5"/></feComponentTransfer>
<feDisplacementMap in="SourceGraphic" in2="map" scale="60" xChannelSelector="R" yChannelSelector="G" result="torn"/>
<feColorMatrix in="torn" values="1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0"/><feOffset dx="5" result="r"/>
<feColorMatrix in="torn" values="0 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0"/><feOffset dx="-5" result="gb"/>
<feComposite in="r" in2="gb" operator="arithmetic" k2="1" k3="1"/></filter>`;

const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
const smooth = (a, b, x) => { const k = clamp01((x - a) / (b - a)); return k * k * (3 - 2 * k); };
const sgn = () => rand() * 2 - 1;

// Arc strokes, outer to inner: wide red glow, red and cyan fringes either side, white-hot core.
const GLOW = 'rgba(255,30,60,.4)', RED = 'rgba(255,40,90,.8)', CYAN = 'rgba(90,230,255,.75)', CORE = '#fff';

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
  if (hasDOM) { document.body.appendChild(root); ctx = L.zap.el.getContext('2d'); }
  const turbulence = svg?.querySelector('feTurbulence'), displace = svg?.querySelector('feDisplacementMap');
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
  const fromP = [0, 0, 0], fromQ = [0, 0, 0, 1];
  const out = { holding: false };
  // electric state, re-rolled on each crackle tick
  const z = { gun: false, tick: 0, beat: 0, flash: 0, lastFlash: -9, kick: 0, tear: 0, torn: false, arcs: 0, flashes: 0,
    jx: 0, jy: 0, jp: 0, jr: 0, kx: 0, ky: 0 };
  const dieTime = () => cause === 'burned' ? BURN : DIE;

  function start(event) {
    phase = 1; t = 0;
    cause = event.kind === 'burned' ? 'burned' : event.cause === 'water' ? 'water' : 'pit';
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
  // Glow, red and cyan fringes either side, then a white-hot core that thins toward the tip.
  function strokeBolt(buf, n, w) {
    const s = w * W / 960, q = n >> 2; // widths are tuned for a 960 px wide canvas
    ctx.strokeStyle = GLOW; ctx.lineWidth = 7 * s; path(buf, 0, n, 0, 0); ctx.stroke();
    ctx.lineWidth = 2 * s;
    ctx.strokeStyle = RED; path(buf, 0, n, -2.5 * s, 0); ctx.stroke();
    ctx.strokeStyle = CYAN; path(buf, 0, n, 2.5 * s, 0); ctx.stroke();
    ctx.strokeStyle = CORE;
    ctx.lineWidth = 2.6 * s; path(buf, 0, q, 0, 0); ctx.stroke();
    ctx.lineWidth = 1.8 * s; path(buf, q, 3 * q, 0, 0); ctx.stroke();
    ctx.lineWidth = 1 * s; path(buf, 3 * q, n, 0, 0); ctx.stroke();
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
  // One bolt in from a screen edge (bottom-weighted: the beam usually crosses the body below
  // the view) toward the centre, `reach` of the half-diagonal long.
  function arc(reach, w) {
    const e = rand();
    let x0, y0;
    if (e < 0.4) { x0 = rand() * W; y0 = H + 4; }
    else if (e < 0.6) { x0 = -4; y0 = rand() * H; }
    else if (e < 0.8) { x0 = W + 4; y0 = rand() * H; }
    else { x0 = rand() * W; y0 = -4; }
    let dx = W * 0.5 - x0 + sgn() * W * 0.25, dy = H * 0.5 - y0 + sgn() * H * 0.25;
    const len = Math.sqrt(dx * dx + dy * dy) || 1, r = reach * 0.5 * Math.sqrt(W * W + H * H) * (0.55 + 0.45 * rand());
    arcFrom(x0, y0, dx * r / len, dy * r / len, w);
  }
  // Over the gun: from below the screen up the barrel to the muzzle, or leaping off the muzzle.
  function gunArc(w) {
    if (rand() < 0.6) { const x = mx + (W - mx) * (0.2 + 0.8 * rand()); arcFrom(x, H + 4, mx - x, my - H - 4, w); }
    else arcFrom(mx, my, sgn() * W * 0.12, -rand() * H * 0.15, w * 0.8);
  }
  // Torn scanlines: dark slices with a bright edge split red / cyan.
  function tears(n) {
    for (let i = 0; i < n; i++) {
      const y = rand() * H, h = 2 + rand() * H * 0.03, x = sgn() * W * 0.04;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.fillRect(0, y, W, h);
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = RED; ctx.fillRect(x - 6, y, W, 1.5);
      ctx.fillStyle = CYAN; ctx.fillRect(x + 6, y + h, W, 1.5);
    }
  }
  function drawZap(power, reach, w, tearLines, camera) {
    z.arcs = power > 0 ? Math.round(1 + 9 * power * power) : 0;
    z.gun = power > 0 && camera && rand() < 0.3 + 0.7 * power;
    if (!ctx) return;
    const tw = Math.ceil(innerWidth * (low ? 0.4 : 0.6)), th = Math.ceil(innerHeight * (low ? 0.4 : 0.6));
    if (tw !== W || th !== H) { L.zap.el.width = W = tw; L.zap.el.height = H = th; }
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);
    if (tearLines) tears(tearLines);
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
      turbulence.setAttribute('seed', 1 + (rand() * 999 | 0));
      displace.setAttribute('scale', Math.round(20 + 90 * power));
      const split = Math.round(2 + 7 * power);
      offsets[0].setAttribute('dx', split); offsets[1].setAttribute('dx', -split);
    }
    if (on !== z.torn) game.style.filter = (z.torn = on) ? 'url(#sfx-tear)' : '';
  }

  // One crackle tick: re-roll the jitter, flashes, tears and arcs for the next 25-55 ms.
  function crackle(power, dying, camera) {
    z.tick = motion ? 0.025 + 0.03 * rand() : 0.3;
    z.jx = sgn(); z.jy = sgn(); z.jp = sgn(); z.jr = sgn();
    const blank = motion && !dying && rand() < 0.25 - 0.18 * power; // arcs drop out: crackle, not glow
    let tearLines = 0;
    if (motion) {
      const hit = rand() < (dying ? 0.5 : 0.04 + 0.3 * power * power);
      if (hit) { z.kick = 1; z.kx = sgn(); z.ky = sgn(); }
      if ((hit || dying) && clock - z.lastFlash >= FLASH_GAP && rand() < (dying ? 1 : 0.25 + 0.6 * power)) {
        z.flash = dying ? 0.85 : 0.18 + 0.4 * power; z.lastFlash = clock; z.flashes++;
      }
      z.tear = rand() < (dying ? 0.8 : power * power * 0.55) ? 1 + (rand() * 2 | 0) : 0;
      if (z.tear) tearLines = 2 + (rand() * 4 | 0);
    }
    if (tearing) tear(z.tear > 0, power);
    drawZap(blank ? 0 : power, dying ? 0.95 : 0.16 + 0.6 * power, dying ? 1.6 : 0.7 + 0.6 * power, tearLines, dying ? null : camera);
  }

  function electric(dt, power, dying, camera) {
    if (power <= 0) {
      if (z.arcs || z.torn) { z.arcs = 0; tear(false, 0); drawZap(0, 0, 0, 0, null); }
      put(L.zap, 0); put(L.flash, 0); put(L.pulse, 0);
      z.beat = z.flash = z.kick = 0;
      return;
    }
    // the heartbeat quickens from ~1.3 to ~8 beats a second toward the limit; gentle when reduced
    z.beat += dt * (motion ? 1.3 + 6.7 * power * power : 0.8);
    const f = z.beat % 1, beat = motion ? Math.exp(-f * 7) : 0.5 - 0.5 * Math.cos(f * 6.2832);
    put(L.pulse, beat * (0.1 + 0.8 * power * Math.sqrt(power)));
    z.tick -= dt;
    if (z.tick <= 0 && dt > 0) crackle(power, dying, camera);
    if (!dt) { z.flash = 0; if (z.torn) tear(false, 0); } // paused: no frozen flash or tear
    z.flash *= Math.exp(-dt / 0.05);
    z.kick *= Math.exp(-dt / 0.07);
    put(L.flash, z.flash);
    put(L.zap, z.arcs || z.gun ? (motion ? 1 : 0.7) : 0);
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

  function overlays(k) {
    const die = phase === 1, water = die && cause === 'water', burned = die && cause === 'burned';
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
        if (kind === 'fall' || kind === 'burned') start(events[i]);
      }
      if (phase === 1 && t >= dieTime()) { phase = 2; t -= dieTime(); }
      if (phase === 2 && t >= HOLD) { phase = 3; t -= HOLD; }
      if (phase === 3 && t >= FADE) { phase = 0; t = 0; }

      // heat follows contact quickly and cools smoothly; a burn holds it until the picture dies
      const burning = phase === 1 && cause === 'burned';
      const target = burning ? 1 : phase === 2 ? 0 : clamp01((state.contact || 0) / 2);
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
      out.holding = phase === 1 || phase === 2;
      return out;
    },
    reset() {
      phase = 0; t = 0; heat = 0; out.holding = false;
      electric(0, 0, false, null);
      for (const name of LAYERS) put(L[name], 0);
    },
    stats: () => ({ phase: ['idle', 'die', 'hold', 'fade'][phase], t, heat, cause, arcs: z.arcs, flashes: z.flashes,
      torn: z.torn, layers: Object.fromEntries(LAYERS.map((n) => [n, L[n].o])) }),
    dispose() {
      tear(false, 0);
      root.remove?.();
      sheet?.remove();
      svg?.remove();
    },
  };
}
