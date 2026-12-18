// The facility's voice and the run's slow turn. Captions, voiced where a clip exists (opts.voice:
// src/audio/voice.js, one clip per line id). Per chamber, keyed by level.id:
//   lines:  [{id, text, cue(s, m) → bool, sound?}] in order; a line plays once, the first frame its
//           cue holds after the line before it has been queued. sound lines are bracketed captions.
//   unease: (s, m) → 0..1, how far the calm has gone: dims the lights, lets the board glitch and one
//           ceiling panel fail. Chamber 1 starts plain and only drifts late; each later chamber
//           starts further gone (see the arc note on STORY).
//   crash:  true plays the impact on the exit ride (chamber 1 → 2: the lab was a ship).
// m is the run memory: zones visited, first-time flags, seconds in the run.
import { zoneAt } from './level.js';

const sp = (s) => s.player?.position;
const inZone = (lv, s, id) => !!sp(s) && zoneAt(lv, sp(s)) === id;
const both = (s) => !!(s.slots?.[0] && s.slots?.[1]);
const on = (s, id) => s.slots?.some((x) => x?.hostId === id);

// The arc: every chamber exposes more of what happened. 1 is an ordinary, friendly lab tutorial
// that turns a little wrong only at the end, then the crash; 2 opens on the blast-damaged deck,
// the voice degraded, space through the holes. Later chambers slot in here with their own lines,
// an unease floor that keeps rising, and the damage their level shows.
export const STORY = {
  'relay-spillway': {
    speaker: 'Relay Lab · System',
    crash: true,
    exposure: 0.86, // soft, slightly dim clinical light
    unease: (s, m) => (s.won ? 1 : s.powered ? 0.85 : m.seen.deck ? 0.6 : m.seen.bay ? 0.25 : 0),
    lines: [
      { id: 'sp.01.welcome', cue: (s, m) => m.t > 1.2 && s.lifts?.arrival?.phase !== 'arriving', text: 'Good morning, and welcome to the Relay transfer lab.' },
      { id: 'sp.02.board', cue: () => true, text: 'Your objective is always on the board. Step out when you are ready.' },
      { id: 'sp.03.panels', cue: (s, m) => m.seen.lab, text: 'Your device opens portals. They only take on white panels.' },
      { id: 'sp.04.first', cue: (s) => !!(s.slots?.[0] || s.slots?.[1]), text: 'That is one. Put the other on the panel up on the landing.' },
      { id: 'sp.05.walk', cue: both, text: 'Linked. Walk into the lower panel.' },
      { id: 'sp.06.through', cue: (s, m) => m.seen.gallery, text: 'Well done. That is all a portal is: two doors, one room apart.' },
      { id: 'sp.07.drop', cue: () => true, text: 'The cell bay is below the end of the gallery. You can drop down.' },
      { id: 'sp.08.bay', cue: (s, m) => m.seen.bay, text: 'This is the cell bay. Press the button to let the energy cell down.' },
      { id: 'sp.09.portals', cue: (s) => s.cell?.phase === 'free', text: 'Before you lift it: one portal on the panel here, one across the trench.' },
      { id: 'sp.10.carry', cue: (s) => on(s, 'A') && on(s, 'B'), text: 'Good. Pick the cell up with E, and carry it through.' },
      // from here the calm slips: a sound with no source, a line that catches
      { id: 'sp.11.rumble', sound: true, cue: (s, m) => m.seen.deck, text: '[a low rumble, somewhere below]' },
      { id: 'sp.12.plate', cue: () => true, text: 'Set the cell on the plate. On the... plate.' },
      { id: 'sp.13.exit', cue: (s) => s.powered, text: 'The exit is powered. Please proceed to the lift.' },
      { id: 'sp.14.exit', cue: (s, m) => s.powered && m.since > 5, text: 'Please proceed to the lift.' },
      { id: 'sp.15.done', cue: (s) => s.won, text: 'Orientation complete. Transferring you to test deck two.' },
    ],
    // the ride down: impact, blackout, alarm; the fade to chamber 2 follows
    crashLines: [
      { id: 'sp.c1.impact', sound: true, at: 0, text: '[impact]' },
      { id: 'sp.c2.alarm', sound: true, at: 1.4, text: '[alarm]' },
      { id: 'sp.c3.calm', at: 2.6, text: 'Please rem— remain calm. Remain c—' },
    ],
  },
  'relay-breach': {
    speaker: 'Relay · System (degraded)',
    unease: () => 1,
    lines: [
      { id: 'br.01.restore', cue: (s, m) => m.t > 1.5, text: '—restoring. Test environment... restored.' },
      { id: 'br.02.pressure', cue: (s, m) => m.t > 5, text: 'Pressure loss on this deck. The test will continue.' },
      { id: 'br.03.hull', cue: (s, m) => m.t > 9, text: 'Hull breach on deck two. Do not approach the breach.' },
      { id: 'br.04.beam', cue: (s, m) => m.t > 16 || !!(s.slots?.[0] || s.slots?.[1]), text: 'Do not touch the beam. Route it with portals.' },
      { id: 'br.05.safety', cue: (s, m) => m.t > 26, text: 'Safety systems: offline. Deck two: evacuated.' },
      { id: 'br.06.coat', cue: (s, m) => m.t > 40, text: 'Orange coating: speed. Blue coating: bounce.' },
      { id: 'br.07.powered', cue: (s) => s.powered, text: 'Receiver online. Exit powered.' },
      { id: 'br.08.done', cue: (s) => s.won, text: 'Test complete. Descending to deck three.' },
    ],
  },
  // 3: deeper in. The voice is failing and has stopped pretending; the ship's own security is the threat.
  'relay-lockdown': {
    speaker: 'Relay · System (failing)',
    unease: () => 1,
    lines: [
      { id: 'ld.01.status', cue: (s, m) => m.t > 1.5, text: 'Deck three. Security status: lockdown. Lockdown. Lock—' },
      { id: 'ld.02.units', cue: (s, m) => m.seen.obs, text: 'Ship security is active. Units will fire on any unregistered... on anyone.' },
      { id: 'ld.02b.offline', cue: (s, m) => m.t > 9 || s.holding === 'R0', text: 'That one is offline. They balance on two wheels. Once down, they stay down.' },
      { id: 'ld.03.glass', cue: (s, m) => m.t > 14, text: 'The glass stops a bolt. You will not.' },
      { id: 'ld.03b.field', cue: (s, m) => m.t > 6, text: 'Ion fields erase your links. Push a machine through one and it goes dark.' },
      { id: 'ld.04.colours', cue: (s, m) => m.seen.hall, text: 'Amber is looking. Red is firing. Be somewhere else.' },
      { id: 'ld.04b.behind', cue: (s, m) => m.seen.hall && m.t > 4, text: 'They cannot see behind themselves. Nobody designed them to be picked up.' },
      { id: 'ld.05.seen', cue: (s) => !!s.robots?.some((r) => r.lock > 0.6), text: 'You have been seen. You have been s—' },
      { id: 'ld.06.lab', cue: (s, m) => m.seen.lab, text: 'Cell bay. The energy cell is rated to absorb a bolt. Probably.' },
      { id: 'ld.07.gauntlet', cue: (s, m) => m.seen.gauntlet || (m.seen.lab && !!s.held), text: 'Corridor unit ahead. Hold the cell up. Keep it between you. Then let go.' },
      { id: 'ld.08.atrium', sound: true, cue: (s, m) => m.seen.atrium, text: '[gyros whining, up on the ledge]' },
      { id: 'ld.09.ledge', cue: () => true, text: 'That unit watches the floor below the ledge. It does not see under its own feet.' },
      { id: 'ld.10.down', cue: (s) => s.robots?.find((r) => r.id === 'R3')?.alive === false, text: 'Unit three is not responding. Good. G—good.' },
      { id: 'ld.11.field', cue: (s) => s.lit?.includes('relay.bank'), text: 'Receiver charged. Reuse your links to reach the high platform with the cell.' },
      { id: 'ld.12.powered', cue: (s) => s.powered, text: 'Exit powered. Security will be... there is no security.' },
      { id: 'ld.13.done', cue: (s) => s.won, text: 'Test complete. Nobody is left to record it.' },
    ],
  },
};

const CRASH_AT = 0.9; // seconds into the exit cab's descent
const MIN_SHOW = 2.6, PER_WORD = 0.33, GAP = 0.45;
const showFor = (l) => Math.max(MIN_SHOW, 1.2 + PER_WORD * l.text.split(/\s+/).length);

/**
 * createStory(level, opts) → { update(state, frame, camera, active) → {exposure, shake},
 *   crashing, done, dispose() }.
 * opts: chamber (Spillway's createChamber result: its board and flickering panel), lifts (cab light),
 *       signage (a separate board), caption (element), hud (element), reduced (reduced motion).
 * Never touches input: captions are a status line, the sim keeps running under them.
 */
export function createStory(level, opts = {}) {
  const def = STORY[level.id];
  const caption = opts.caption ?? null;
  const reduced = opts.reduced ?? (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const boards = [opts.chamber?.signage, opts.signage].filter((b) => b?.state);
  const m = { t: 0, since: 0, seen: {}, poweredAt: -1 };
  let next = 0, queue = [], showing = null, left = 0, gap = 0, crashT = null, crashLine = 0, tremor = 0, wasPowered = false;
  const out = { exposure: 1, shake: 0 };
  const shakeOff = [0, 0, 0];

  const played = []; // line ids in the order shown (tests, and later the voice clips)
  function show(line) {
    showing = line;
    played.push(line.id);
    const spoken = line.sound ? null : opts.voice?.play(line.id); // a voiced line stays up as long as it is spoken
    left = spoken ? spoken + 0.5 : showFor(line);
    if (!caption) return;
    caption.replaceChildren();
    if (!line.sound) {
      const who = document.createElement('b');
      who.textContent = def.speaker;
      caption.append(who);
    }
    caption.append(line.text);
    caption.classList.toggle('sound', !!line.sound);
    caption.classList.add('on');
  }
  function hide() {
    showing = null;
    opts.voice?.stop();
    caption?.classList.remove('on');
  }
  function setCalm(calm) {
    for (const b of boards) b.state.calm = calm;
    if (opts.chamber) opts.chamber.calm = calm;
  }
  setCalm(true);

  function update(s, frame, camera, active) {
    const dt = frame.dt;
    out.shake = 0;
    if (!def) return out;
    opts.voice?.pause(!active);
    // the exit ride: the crash plays on real time (the sim pauses once the cab has gone)
    const riding = s.lifts?.exit?.phase === 'departing' || s.lifts?.exit?.phase === 'gone';
    if (def.crash && s.won && riding && crashT === null) crashT = -CRASH_AT;
    if (crashT !== null && !s.won) crashT = null; // replayed with R
    if (crashT !== null) crashT += frame.realDt ?? dt;
    if (crashT !== null && crashT >= 0) return crash(frame.realDt ?? dt, camera);
    if (opts.chamber) opts.chamber.lamps = 1;
    if (crashLine) { crashLine = 0; opts.lifts?.light?.color.setHex(0xeef4ff); opts.hud?.classList.remove('crash'); } // replayed mid-crash

    if (!active) { if (showing) caption?.classList.remove('on'); return ambient(s, dt, camera); }
    if (showing) caption?.classList.add('on');
    m.t += dt;
    if (s.powered && !wasPowered) m.since = 0;
    wasPowered = !!s.powered;
    m.since += dt;
    const z = sp(s) && zoneAt(level, sp(s));
    if (z) m.seen[z] = true;
    // Drop combat instructions as soon as the corresponding threat has passed.
    if (level.id === 'relay-lockdown') {
      const stale = line => {
        if (s.won) return line.id !== 'ld.13.done';
        if (s.powered) return !['ld.12.powered','ld.13.done'].includes(line.id);
        if (line.id === 'ld.07.gauntlet') return s.robots?.find(r => r.id === 'R2')?.alive === false;
        return false;
      };
      if (showing && stale(showing)) hide();
      queue = queue.filter(line => !stale(line));
      // A player can get past a unit without ever entering its sight cone.
      if (m.seen.lab && def.lines[next]?.id === 'ld.05.seen') next++;
      if (s.powered || s.won) {
        const target = def.lines.length - (s.won ? 1 : 2);
        next = Math.max(next, target);
      }
    }
    // A fast Breach solve can reach the exit while timed puzzle hints are still queued.
    if (level.id === 'relay-breach' && s.won && next < def.lines.length) {
      hide();
      queue = [];
      gap = 0;
      next = def.lines.length - 1;
    }
    // queue cues in order: a line waits for the one before it
    while (next < def.lines.length && def.lines[next].cue(s, m)) queue.push(def.lines[next++]);
    // a run that races ahead skips stale lines rather than reading a backlog
    if (queue.length > 2) queue = queue.slice(-2);
    if (showing && (left -= dt) <= 0) { hide(); gap = GAP; }
    if (!showing && (gap -= dt) <= 0 && queue.length) show(queue.shift());
    return ambient(s, dt, camera);
  }

  function ambient(s, dt, camera) {
    const u = def.unease(s, m);
    setCalm(u < 0.5);
    out.exposure = (def.exposure ?? 1) * (1 - 0.14 * u); // the lab dims a touch as it goes
    // one tremor with the rumble line, small and short
    if (showing?.id === 'sp.11.rumble' && tremor === 0) tremor = 0.9;
    if (tremor > 0 && !reduced) {
      tremor = Math.max(0, tremor - dt);
      jolt(camera, 0.012 * Math.sin(Math.PI * tremor / 0.9), 23);
      if (tremor === 0) tremor = -1;
    }
    return out;
  }

  // camera jolt: a decaying offset, never a roll the player has to fight (none at all if reduced)
  function jolt(camera, amp, hz) {
    if (!camera || reduced || amp <= 0) return;
    const t = m.t + Math.max(crashT ?? 0, 0);
    shakeOff[0] = amp * Math.sin(t * hz * 6.1);
    shakeOff[1] = amp * Math.sin(t * hz * 7.3 + 1.7) * 0.7;
    shakeOff[2] = amp * Math.sin(t * hz * 5.3 + 0.4);
    camera.position.x += shakeOff[0];
    camera.position.y += shakeOff[1];
    camera.position.z += shakeOff[2];
    camera.rotateZ(amp * 0.9 * Math.sin(t * hz * 4.7));
    out.shake = amp;
  }

  function crash(dt, camera) {
    const t = crashT;
    if (!crashLine) { queue = []; hide(); opts.hud?.classList.add('crash'); }
    while (crashLine < def.crashLines.length && t >= def.crashLines[crashLine].at) show(def.crashLines[crashLine++]);
    // impact: a hard jolt that rings down over ~1.6 s, a second smaller hit at 1.1 s
    const hit = (t0, a, d) => (t >= t0 ? a * Math.exp(-(t - t0) / d) : 0);
    jolt(camera, hit(0, 0.09, 0.45) + hit(1.1, 0.035, 0.3), 9);
    // lights: a stutter on impact, then blackout under a slow red emergency pulse (≤ 1 per second)
    const stutter = t < 0.6 ? (Math.floor(t * 5.5) % 2 ? 0.25 : 0.9) : 0.16;
    out.exposure = reduced ? 0.3 : stutter;
    if (opts.chamber) opts.chamber.lamps = reduced ? 0.3 : t < 0.6 ? stutter : 0.06; // the lamps go too, not just the light
    const cab = opts.lifts?.light;
    if (cab) {
      if (t < 0.6) cab.intensity *= stutter;
      else {
        cab.color.setRGB(1, 0.08, 0.04);
        const pulse = 0.5 - 0.5 * Math.cos((t - 0.6) * Math.PI * 2 * 0.8); // 0.8 Hz
        cab.intensity = 9 * (reduced ? 0.6 : pulse);
      }
    }
    for (const b of boards) b.state.calm = false;
    return out;
  }

  return {
    update,
    played,
    get crashing() { return crashT !== null && crashT >= 0; },
    // seconds of crash still to play before the fade may start
    get crashLeft() { return def?.crash ? Math.max(0, 4.4 - Math.max(crashT ?? 0, 0)) : 0; },
    dispose() { hide(); opts.hud?.classList.remove('crash'); },
  };
}
