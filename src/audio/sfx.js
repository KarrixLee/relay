// Sound effects (ElevenLabs takes in assets/relay/sfx, list in docs/sound-list.md).
// One-shots hang off the sim's frame events and play where they happened; loops follow the state.
const AMB = { 'relay-spillway': 'amb_lab', 'relay-breach': 'amb_hull', 'relay-lockdown': 'amb_security', 'relay-overload': 'amb_reactor' };

// event kind → sound id (or a function of the event; null = nothing)
export const ON = {
  shot: 'portal_fire', fire: 'portal_open', blocked: 'portal_blocked', transfer: 'portal_through',
  invalid: 'portal_fail', // a shot at a surface that takes no portal: a small dull fizzle where it lands
  closed: (e) => (e.death ? null : 'portal_close'),
  land: (e) => (e.speed > 3 ? 'land' : null), coatJump: 'bounce',
  pickup: 'cell_grab', drop: 'cell_drop', refused: 'cell_short', dissolve: 'cell_dissolve',
  button: (e) => (e.accepted ? 'button_press' : 'button_reject'),
  dispenser: (e) => ({ preparing: 'dispenser_load', dispensing: 'dispenser_slide' })[e.state] ?? null,
  release: 'dispenser_release', // splash: every paint blob landing (tubes pour ~40/s) — the pour loop covers it
  paint: 'gel_splash', drenched: 'gel_splat', launch: 'launch_pad',
  burned: 'death_burn', shocked: 'death_shot', crushed: 'death_crushed',
  fall: (e) => (e.cause === 'water' ? 'death_water' : 'death_crushed'),
  fieldPass: 'field_pass', won: 'won',
  lift: (e) => ({ open: 'lift_chime', closing: 'lift_doors', departing: 'lift_hiss' })[e.phase] ?? null,
  spotted: 'robot_spotted', zap: 'robot_fire', robotDown: 'robot_down',
  ductWarn: 'duct_rattle', ductBurst: 'duct_burst', robotImpact: 'cell_impact', // a robot hitting the floor (thrown, or dropped from a duct) // Stage 4's last-HP reinforcements (src/sim/index.js)
  panelHit: (e) => (e.remaining ? 'wall_hit' : 'wall_break'), coverBreak: 'wall_break', pillarDisabled: 'pillar_down',
  bossStrike: 'strike', bossShield: 'core_shield', bossRoute: 'core_shield', bossHit: (e) => (e.hp ? 'core_hit' : 'core_death'),
  bossPhase: (e) => ({ fire: 'laser_fire', recharge: 'shield_open', aim: 'laser_lock' })[e.phase] ?? null,
};

// One-shots from changes in the state (things the sim has no event for): [[id, position|null, delay s]].
export function edges(level, a, s) {
  const out = [], b = s.boss, pb = a.boss;
  if (!a.tick && a.tick !== 0) return out;
  if (s.powered && !a.powered) out.push(['powered', null]);
  if (s.doorFraction > 0 && !(a.doorFraction > 0)) out.push(['exit_door', null]);
  if (s.swingFraction > 0 && !(a.swingFraction > 0)) out.push(['swing_arm', null]);
  if ((s.padDepth > 0) !== (a.padDepth > 0)) out.push(['plate_press', null]);
  if ((s.lit?.length ?? 0) > (a.lit?.length ?? 0)) out.push(['receiver_charge', null]);
  if (s.slots?.every(Boolean) && !a.slots?.every(Boolean)) out.push(['portal_link', null]);
  if (s.dispenser?.state === 'ready' && a.dispenser?.state !== 'ready') out.push(['shutter', s.dispenser.position ?? null]);
  if (s.lifts?.arrival?.phase === 'open' && a.lifts?.arrival?.phase === 'arriving') out.push(['lift_stop', null]);
  if (a.held && !s.held && s.cell?.velocity && Math.hypot(...s.cell.velocity) > 4) out.push(['cell_throw', s.cell.position]);
  if (s.cell?.grounded && a.cell && !a.cell.grounded && a.cell.velocity?.[1] < -4) out.push(['cell_impact', s.cell.position]);
  (s.robots ?? []).forEach((r, i) => {
    const o = a.robots?.[i];
    if (!o) return;
    if (r.lock > 0 && !(o.lock > 0)) out.push(['robot_lock', r.sensor ?? r.position]);
    if (r.knocked && !o.knocked) out.push(['robot_hit', r.position]);
  });
  if (b && pb) {
    if (pb.phase === 'idle' && b.phase === 'aim' && b.hp === 3) out.push(['core_wake', null]);
    if ((b.strikes?.length ?? 0) > (pb.strikes?.length ?? 0)) { const k = b.strikes.at(-1); out.push(['strike_warn', [k.x, k.y, k.z]]); }
    if (b.hp === 0 && pb.hp > 0) out.push(['dome_shatter', null, 0.4], ['secondary_blast', null, 1.1], ['secondary_blast', null, 2.3]);
    if (b.failed && !pb.failed) out.push(['ui_failed', null]);
    if (b.phase === 'recharge' && pb.phase !== 'recharge') out.push(['core_open', null, 0.5]); // the petals ring as the shield clears
    if (pb.phase === 'recharge' && b.phase !== 'recharge' && b.hp > 0) out.push(['shield_close', null]);
  }
  if (s.won && !a.won) out.push(['ui_complete', null, 1.5]);
  return out;
}

// Where a loop comes from: the nearest point of its source to the ear, or null (everywhere: the room, you).
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const inBox = (b, e) => b.min.map((m, i) => clamp(e[i], m, b.max[i]));
function onSegment(a, b, e) {
  const d = b.map((v, i) => v - a[i]), L = d.reduce((t, v) => t + v * v, 0) || 1;
  const k = clamp(d.reduce((t, v, i) => t + v * (e[i] - a[i]), 0) / L, 0, 1);
  return a.map((v, i) => v + d[i] * k);
}
export function sourceOf(id, level, s, e) {
  const pts = {
    beam: () => (s.beams ?? []).map((b) => onSegment(b.from, b.to, e)),
    gel_pour: () => (level.pourers ?? []).map((p) => p.position),
    launch_idle: () => (level.launchers ?? []).map((l) => l.position),
    water: () => (level.triggers ?? []).filter((t) => t.kind === 'hazard').map((t) => inBox(t, e)),
    field_hum: () => (level.fields ?? []).map((f) => inBox(f, e)),
    portal_hum: () => (s.slots ?? []).filter(Boolean).map((p) => p.pose?.position).filter(Boolean),
    robot_gyro: () => (s.robots ?? []).filter((r) => r.alive && r.active).map((r) => r.position),
    robot_scan: () => (s.robots ?? []).filter((r) => r.alive && r.seen).map((r) => r.position),
    boss_servo: () => (level.boss?.center ? [level.boss.center] : []),
    robot_panic: () => (s.robots ?? []).filter((r) => r.held).map((r) => r.position),
  }[id]?.();
  if (!pts?.length) return null;
  const d = (p) => Math.hypot(p[0] - e[0], p[1] - e[1], p[2] - e[2]);
  return pts.reduce((a, b) => (d(b) < d(a) ? b : a));
}

// Set-piece sounds: heard across the whole arena (they still pan), louder than the rest.
export const BIG = { debris_land: 1.3, duct_burst: 1.4, shield_open: 1.5, shield_close: 1.6, core_hit: 1.8, core_death: 1.8, core_shield: 1.3, core_open: 1.3, laser_fire: 2, strike: 2, wall_break: 1.3, pillar_down: 1.3, dome_shatter: 1.8, secondary_blast: 1.6 };

// Per-sound trims on top of the levelled files.
export const GAIN = { portal_fail: 0.5, portal_blocked: 0.45, portal_fire: 0.7 };
// The gun's own sounds: a new shot cuts the last one short instead of piling on top of it.
export const MONO = new Set(['portal_fire', 'portal_fail', 'portal_blocked']);

// Which loops the moment wants, and how loud.
export function loops(level, s) {
  const out = { [AMB[level.id] ?? 'amb_lab']: 0.35 }, b = s.boss, L = s.lifts;
  if (b && b.hp > 0) { out.core_hum = 0.45; if (b.phase === 'aim') out.laser_charge = 0.5; }
  if (b?.escape != null && !s.won) { out.escape_alarm = 0.5; out.collapse = 0.6; }
  if (L?.arrival?.phase === 'arriving' || L?.exit?.phase === 'departing') out.lift_ride = 0.6;
  if (s.held) out.cell_carry = 0.35;
  if (s.holding) out.device_idle = 0.25;
  if (b && b.hp > 0) { const q = b.phase === 'fire' ? 0.4 : 1; out.core_hum *= q; out.turbines = 0.3 * q; out.gantry = 0.25 * q; if (b.phase === 'fire') out.laser_beam = 0.9; }
  if (s.beams?.length) out.beam = 0.5;
  if (s.contact > 0) out.beam_burn = 0.6;
  if (s.blobs?.length) out.gel_pour = 0.5;
  if (s.slots?.some(Boolean)) out.portal_hum = 0.35;
  if (s.shock > 0) out.zapped = 0.6;
  if (s.shock > 0.3 || b?.scorch > 0.3) out.heartbeat = 0.7;
  if (level.triggers?.some((t) => t.kind === 'hazard')) out.water = 0.4;
  if (level.fields?.length && !s.boss?.escape) out.field_hum = 0.45;
  if (level.launchers?.length) out.launch_idle = 0.35;
  const bots = (s.robots ?? []).filter((r) => r.alive);
  if (bots.some((r) => r.active)) out.robot_gyro = 0.25;
  if (bots.some((r) => r.seen)) out.robot_scan = 0.3;
  if (bots.some((r) => r.held)) out.robot_panic = 0.5;
  const p = s.player, v = p?.velocity;
  if (p?.grounded && v && Math.hypot(v[0], v[2]) > 6.5) out.slide = 0.5; // faster than a run: on speed paint
  return out;
}

export function createSfx(level, { base = 'assets/relay/sfx/' } = {}) {
  const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!AC || typeof fetch === 'undefined') return { update() {}, listen() {}, pause() {}, busy: () => false };
  const ctx = new AC(), main = new GainNode(ctx, { gain: 0.8 }), out = new GainNode(ctx, { gain: 0 }), ui = new GainNode(ctx, { gain: 0.6 });
  main.connect(new DynamicsCompressorNode(ctx, { threshold: -6, knee: 4, ratio: 12, attack: 0.002, release: 0.15 })).connect(ctx.destination); // catches stacked set pieces before they clip
  out.connect(main); ui.connect(main); // out: the game (muted while paused); ui: menus
  let crashed = false, aimDir = null, turn = 0, busy = false, loudUntil = 0, prev = {}, clock = 0, nextAmb = 8, active = false;
  const later = []; // [time, id, position]
  const DEATH = new Set(['burned', 'shocked', 'fall', 'crushed']);
  const FAULTS = level.id === 'relay-spillway' ? [] : ['light_buzz', 'sparks', 'servo_strain'];
  const bufs = new Map(), last = new Map(), live = new Map(), mono = new Map();
  let paused = true, stride = 0, wasGrounded = true;
  const wake = () => { if (ctx.state === 'suspended') ctx.resume(); };
  for (const ev of ['pointerdown', 'keydown', 'relay:wake']) addEventListener(ev, wake, { capture: true });
  fetch(`${base}manifest.json`).then((r) => r.json()).then((ids) => Promise.all(ids.map((id) =>
    fetch(`${base}${id}.mp3`).then((r) => r.arrayBuffer()).then((a) => ctx.decodeAudioData(a)).then((b) => bufs.set(id, b)).catch(() => {})))).catch(() => {});

  const landings = []; // the ceiling coming down after the core dies (src/chamber/cinematic.js)
  addEventListener('relay:landing', (e) => { if (landings.length < 16) landings.push(e.detail); });
  const BTN = 'button,a,[role=button]';
  addEventListener('click', (e) => { if (e.target.closest?.(BTN)) play('ui_click', null, 1, 1, ui); }, { capture: true });
  addEventListener('pointerover', (e) => { // a soft, higher tick as you move onto a button
    const b = e.target.closest?.(BTN);
    if (b && !b.contains(e.relatedTarget)) play('ui_click', null, 1.5, 0.35, ui);
  }, { capture: true });
  addEventListener('relay:focus', () => play('ui_click', null, 1.5, 0.35, ui)); // the same tick, moving with a controller
  function play(id, at, rate = 1, gain = 1, bus = out, when = 0) {
    const buf = bufs.get(id), now = ctx.currentTime;
    if (!buf || (paused && bus === out) || (!when && now - (last.get(id) ?? -1) < (id === 'gel_splash' ? 1.2 : 0.06))) return; // the same sound twice in a frame is one sound
    last.set(id, now);
    const src = new AudioBufferSourceNode(ctx, { buffer: buf, playbackRate: rate });
    const g = new GainNode(ctx, { gain: gain * (BIG[id] ?? 1) * (GAIN[id] ?? 1) });
    let node = src.connect(g);
    if (MONO.has(id)) {
      const old = mono.get(id);
      if (old) { old.g.gain.setTargetAtTime(0, now + when, 0.03); try { old.src.stop(now + when + 0.15); } catch {} }
      mono.set(id, { src, g });
    }
    if (at) node = node.connect(new PannerNode(ctx, { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: BIG[id] ? 40 : 3, rolloffFactor: 1, positionX: at[0], positionY: at[1], positionZ: at[2] }));
    node.connect(bus);
    src.start(now + when);
  }
  function loop(id, level, at) {
    let l = live.get(id);
    if (!l && level > 0 && bufs.has(id)) {
      const src = new AudioBufferSourceNode(ctx, { buffer: bufs.get(id), loop: true, loopEnd: bufs.get(id).duration }), g = new GainNode(ctx, { gain: 0 });
      src.connect(g);
      // a thing's hum sits on the thing and fades with distance; the room's and your own are everywhere
      const pan = at && new PannerNode(ctx, { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: 2, rolloffFactor: 1.6 });
      (pan ? g.connect(pan) : g).connect(out);
      src.start(0, Math.random() * src.buffer.duration); // start somewhere in the loop, so repeats never line up
      live.set(id, (l = { src, g, pan, level: 0 }));
    }
    if (l?.pan && at) { const t = ctx.currentTime; l.pan.positionX.setTargetAtTime(at[0], t, 0.05); l.pan.positionY.setTargetAtTime(at[1], t, 0.05); l.pan.positionZ.setTargetAtTime(at[2], t, 0.05); }
    if (!l || l.level === level) return;
    l.level = level;
    l.g.gain.setTargetAtTime(level, ctx.currentTime, 0.4);
    clearTimeout(l.stop);
    if (!level) l.stop = setTimeout(() => { l.src.stop(); live.delete(id); }, 2500);
  }

  return {
    update(state, frame = {}) {
      // Spillway's exit ride crashes after the run is over (the game has paused itself), so it plays past the pause
      if (state.crash && !crashed) { crashed = true; play('crash', null, 1, 1, ui); play('rumble', null, 1, 0.8, ui, 0.3); play('crash', null, 0.85, 0.6, ui, 1.1); play('crash_alarm', null, 1, 0.5, ui, 1.6); }
      if (!state.crash) crashed = false;
      if (paused) { landings.length = 0; return; }
      clock += frame.dt ?? 0;
      for (const e of frame.events ?? []) {
        const id = typeof ON[e.kind] === 'function' ? ON[e.kind](e) : ON[e.kind];
        if (id) { play(id, e.position); if (BIG[id]) loudUntil = clock + 1.5; }
        if (e.kind === 'bossHit' && e.hp) { // a hit on the core: electric thunderclap, explosion, the shriek, weight, then crackling
          play('strike', e.position, 1.05, 1); play('secondary_blast', e.position, 0.9, 1.1, out, 0.04); play('rumble', null, 1, 1.2);
          play('sparks', null, 1, 0.9, out, 0.45); play('sparks', null, 0.85, 0.8, out, 1.0);
        }
        if (e.kind === 'ductBurst') play('robot_roll', e.position, 1, 1, out, 0.3);
        if (DEATH.has(e.kind)) later.push([clock + 0.9, 'respawn', null]);
        if (e.kind === 'checkpoint') play('ui_notice', null, 1, 1, ui);
      }
      for (const [id, at, delay] of edges(level, prev, state)) delay ? later.push([clock + delay, id, at]) : play(id, at);
      for (let i = later.length - 1; i >= 0; i--) if (later[i][0] <= clock) { play(later[i][1], later[i][2]); later.splice(i, 1); }
      prev = state;
      const eye = state.eye?.position;
      if (eye && FAULTS.length && clock > nextAmb) { // the ship creaks: a fault somewhere near you every so often
        nextAmb = clock + 10 + Math.random() * 15;
        play(FAULTS[(Math.random() * FAULTS.length) | 0], [eye[0] + (Math.random() - 0.5) * 16, eye[1] + 3, eye[2] + (Math.random() - 0.5) * 16], 0.9 + Math.random() * 0.2, 0.5);
      }
      for (const { p, mass, glass } of landings.splice(0)) { // every piece of ceiling that lands, sized by its weight
        last.delete('debris_land'); // pieces land together; each one is heard
        if (glass) play('dome_shatter', p, 1.5 + Math.random() * 0.3, 0.6);
        else play('debris_land', p, 1.25 - Math.min(mass, 2.5) * 0.2 + Math.random() * 0.1, 0.6 + mass * 0.35);
        if (mass >= 2) play('wall_break', p, 0.9, 0.7);
        else if (mass >= 1.5) play('crash', p, 1.3, 0.5);
        loudUntil = clock + 1;
      }
      const want = loops(level, state);
      const ear = state.eye?.position ?? [0, 0, 0];
      const b = state.boss, c = level.boss?.center;
      if (b?.target && c && b.hp > 0) { // the core's mount grinds as it turns to follow you
        const d = [b.target[0] - c[0], b.target[1] - c[1], b.target[2] - c[2]], n = Math.hypot(...d) || 1, u = d.map((v) => v / n);
        if (aimDir && frame.dt) turn += (Math.acos(Math.min(1, u[0] * aimDir[0] + u[1] * aimDir[1] + u[2] * aimDir[2])) / frame.dt - turn) * Math.min(1, frame.dt * 6);
        aimDir = u;
        want.boss_servo = Math.min(1, 0.15 + turn / 1.2) * 0.9;
      } else aimDir = null;
      busy = b?.phase === 'fire' || clock < loudUntil;
      for (const id of new Set([...Object.keys(want), ...live.keys()])) loop(id, want[id] ?? 0, want[id] ? sourceOf(id, level, state, ear) : null);
      // footsteps and jumps from the player's own motion
      const p = state.player;
      if (p) {
        const [vx, vy, vz] = p.velocity ?? [0, 0, 0];
        if (p.grounded) { stride += Math.hypot(vx, vz) * (frame.dt ?? 0); if (stride > 1.9) { stride = 0; play('step', null, 0.9 + Math.random() * 0.2, 0.5); } }
        else if (wasGrounded && vy > 1.5) play('jump', null, 1, 0.6);
        wasGrounded = p.grounded;
      }
    },
    listen(camera) { // ears at the eye, facing where you look
      const e = camera.matrixWorld.elements, L = ctx.listener;
      if (L.positionX) {
        const t = ctx.currentTime;
        [[L.positionX, e[12]], [L.positionY, e[13]], [L.positionZ, e[14]], [L.forwardX, -e[8]], [L.forwardY, -e[9]], [L.forwardZ, -e[10]], [L.upX, e[4]], [L.upY, e[5]], [L.upZ, e[6]]].forEach(([q, v]) => q.setValueAtTime(v, t));
      } else { L.setPosition(e[12], e[13], e[14]); L.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]); }
    },
    busy: () => busy, // a set piece is going off: the music steps back
    pause(on) {
      if (on === paused) return;
      paused = on;
      out.gain.setTargetAtTime(on ? 0 : 1, ctx.currentTime, 0.05);
      if (on && active) play('ui_pause', null, 1, 1, ui);
      if (!on) { active = true; if (ctx.state === 'suspended') ctx.resume(); }
    },
  };
}
