import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createGlassMaterial, GLASS_RENDER_ORDER } from './glass.js';
import { shatterLayout, drawDamage, shardGeometry, debrisGeometry } from './shatter.js';
import { level as spillway, zoneAt } from '../level.js';
import { level as lockdown } from '../level3.js';

// Relay chamber signage: a backlit lightbox board on the north wall beside the exit, with a
// dot-matrix objective screen and ticker inset into the film, plus a three-tile door sign.
// Printed film is a canvas texture (browser only); LED content is pure data, so tests run in Node.
// Draws: bezel, board face, door face, glass, halo, sparks (only while sparking). One PointLight.

const TEAL = new THREE.Color(0x29e8f1), AMBER = new THREE.Color(0xffa23a);
const FACE = { w: 2.05, h: 2.98 }; // printed film, metres
const LIP = 0.07; // aluminium frame lip around the film
// Depth stack off the wall. Keep >= 8 mm between layers: depth precision is ~1 mm at 19 m.
const PROUD = { housing: 0.018, face: 0.027, glass: 0.032, lip: 0.036, screw: 0.04 };
const TILE = 0.3, TILE_GAP = 0.05; // door sign tiles
const LIGHT = 2.4; // board spill light intensity

// Face layout in metres from the film's top-left, y down. Shared by the canvas and the shader.
export const LAYOUT = {
  inset: [0.25, 1.53, 1.74, 1.74 / 76 * 43], // objective screen: 76 x 43 dots
  ticker: [0.25, 2.58, 1.74, 0.17], // 9 dots tall
};
const PITCH = LAYOUT.inset[2] / 76, TICK_PITCH = LAYOUT.ticker[3] / 9;

// Spillway's content (exported for tests); every chamber's board is a SIGNS entry below.
export const OBJECTIVES = [
  ['OPEN BOTH', 'PORTALS'],
  ['RETRIEVE THE', 'ENERGY CELL'],
  ['DELIVER CELL', 'TO THE PLATE'],
  ['PROCEED TO', 'THE EXIT'],
  ['TEST', 'COMPLETE'],
  ['REPLACEMENT', 'CELL INBOUND'],
];
export const DISTANT_OBJECTIVES = ['LINK', 'CARRY', 'PLACE', 'EXIT', 'DONE', 'WAIT'];
export const TICKER = 'TEST CELL 01 \u00b7 EXPERIMENT IN PROGRESS \u00b7 KEEP CLEAR OF LIQUID HAZARD \u00b7 ONE ENERGY CELL PER SUBJECT \u00b7 PORTALS BOND TO WHITE PANELS ONLY \u00b7 OBSERVATION IN EFFECT \u00b7 ';
export const TICKER_SPEED = 24; // dots per second

// Current objective index into OBJECTIVES. Reads the snapshot defensively.
export function objectiveFor(s) {
  if (s?.won) return 4;
  if (s?.powered) return 3;
  const d = s?.dispenser?.state;
  if (d && d !== 'ready' && d !== 'stocked') return 5; // stocked: the first cell waits in the tube
  if (s?.held) return 2;
  return s?.slots?.[0] && s?.slots?.[1] ? 1 : 0;
}

// Per-chamber board content and mounting, keyed by level.id. Objective lines are <= 12 LED
// characters, distant words 4-5; picto picks the screen animation (see picto() in FACE_FRAG);
// steps lights the progress pips. place(level) → world centres on the wall faces: the board
// (rotY turns its wall plane, which faces +z unturned) and the door tiles (on a +z-facing wall).
export const SIGNS = {
  'relay-spillway': {
    number: 1, name: 'SPILLWAY', code: 'SPW', objectives: OBJECTIVES, distant: DISTANT_OBJECTIVES, ticker: TICKER,
    picto: [0, 1, 2, 3, 4, 5], steps: [1, 2, 3, 4, 5, 2],
    // the board holds on the portal lesson until the player is out of the lobby and lab
    objectiveFor: (s) => {
      const i = objectiveFor(s), p = s?.player?.position;
      return i <= 1 && p ? (['lobby', 'lab'].includes(zoneAt(spillway, p)) ? 0 : 1) : i;
    },
    cautions: [ // [name, code, tile dye, pictogram]: amber = hazard, teal = equipment
      ['ENERGY CELL', 'EQ-01  HANDLE ONE', 'teal', 'cell'],
      ['PORTAL DEVICE', 'EQ-02  WHITE PANELS', 'teal', 'portal'],
      ['DEEP LIQUID', 'HZ-03  DO NOT ENTER', 'amber', 'liquid'],
      ['DROP EDGE', 'HZ-04  MIND THE GAP', 'amber', 'drop'],
      ['CELL DISPENSER', 'EQ-05  OVERHEAD', 'teal', 'dispenser'],
    ],
    // straight ahead as the arrival lift opens: the lobby's end wall (the original box: the east
    // wall beside the lift, facing the deck the player steps onto)
    place(level) {
      const lobby = level.solids.find((s) => s.id === 'wall.lobby.n'), north = level.solids.find((s) => s.id === 'wall.north.e');
      const east = level.solids.find((s) => s.id === 'wall.east.low');
      const { spawn, door } = level;
      return {
        board: lobby ? { position: [(lobby.min[0] + lobby.max[0] - 0.5) / 2, 2.3, lobby.max[2]], rotY: 0, ceiling: level.solids.find((s) => s.id === 'ceiling.lobby').min[1] }
          : { position: [east.min[0], spawn.position[1] + 2, spawn.position[2] - 2.5], rotY: -Math.PI / 2 },
        sign: [door.position[0] + door.width / 2 + 1.55, door.position[1] + 1.75, north.max[2]],
      };
    },
  },
  'relay-breach': {
    number: 2, name: 'BREACH', code: 'BRC',
    objectives: [['OPEN BOTH', 'PORTALS'], ['ROUTE BEAM', 'TO RECEIVER'], ['CROSS THE', 'BREACH'], ['PROCEED TO', 'THE EXIT'], ['TEST', 'COMPLETE']],
    distant: ['LINK', 'BEAM', 'CROSS', 'EXIT', 'DONE'],
    ticker: 'TEST CELL 02 \u00b7 HULL BREACH IN PROGRESS \u00b7 VACUUM BELOW DECK \u00b7 DO NOT CROSS THE BEAM \u00b7 BLUE COATING BOUNCES \u00b7 ORANGE COATING SPEEDS \u00b7 PORTALS BOND TO WHITE PANELS ONLY \u00b7 ',
    picto: [0, 6, 7, 3, 4], steps: [1, 2, 3, 4, 5],
    // the lit receiver powers the exit; then the board waits for the player to clear the pit (z < -10)
    objectiveFor: (s) => s?.won ? 4 : s?.powered ? (s?.player?.position?.[2] < -10 ? 3 : 2) : s?.slots?.[0] && s?.slots?.[1] ? 1 : 0,
    cautions: [
      ['LASER BEAM', 'HZ-01  DO NOT CROSS', 'amber', 'beam'],
      ['BOUNCE COATING', 'EQ-02  BLUE  LAUNCHES', 'blue', 'bounce'],
      ['SPEED COATING', 'EQ-03  ORANGE  RUNS', 'orange', 'speed'],
      ['HULL BREACH', 'HZ-04  VACUUM BELOW', 'amber', 'drop'],
      ['PORTAL DEVICE', 'EQ-05  WHITE PANELS', 'teal', 'portal'],
    ],
    // East wall ahead of spawn, in view as the run starts, above head height (clear of the
    // walkable volume), between panel A's 1.5 m margin and the hull rib at z -2.6.
    place(level) {
      const east = level.solids.find((s) => s.id === 'wall.east.mid'), north = level.solids.find((s) => s.id === 'wall.north.e');
      const { door } = level;
      return {
        board: { position: [east.min[0], 3.9, -1.1], rotY: -Math.PI / 2 },
        sign: [door.position[0] + door.width / 2 + 1.5, door.position[1] + 1.75, north.max[2]], // clear of the door frame
      };
    },
  },
  'relay-lockdown': {
    number: 3, name: 'LOCKDOWN', code: 'LKD',
    objectives: [['TOPPLE THE', 'HALL UNIT'], ['RETRIEVE THE', 'ENERGY CELL'], ['SHIELD THEN', 'THROW CELL'], ['CHARGE THE', 'RECEIVER'], ['PORTAL CELL', 'PAST THE EF'], ['PROCEED TO', 'THE EXIT']],
    distant: ['GRAB', 'CELL', 'THROW', 'BEAM', 'PLACE', 'EXIT'],
    ticker: 'TEST CELL 03 \u00b7 SECURITY LOCKDOWN IN EFFECT \u00b7 UNITS FIRE ON SIGHT \u00b7 UNITS ARE BLIND BEHIND \u00b7 DOWNED UNITS STAY DOWN \u00b7 THE CELL STOPS A BOLT \u00b7 ION FIELDS DESTROY CELLS \u00b7 ',
    picto: [3, 1, 1, 6, 2, 3], steps: [1, 2, 3, 4, 5, 6],
    // by where the player is: the hall, the lab, the gauntlet, the atrium until its unit is out, then the plate
    objectiveFor: (s) => {
      if (s?.won || s?.powered) return 5;
      const p = s?.player?.position, z = p && zoneAt(lockdown, p);
      if (s?.lit?.includes('relay.bank')) return 4;
      if (z === 'atrium' || z === 'ledge') return 3;
      if (z === 'gauntlet' || (z === 'lab' && s?.held)) return 2;
      return z === 'lab' ? 1 : 0;
    },
    cautions: [
      ['SECURITY UNIT', 'HZ-01  BLIND FROM BEHIND', 'amber', 'robot'],
      ['ENERGY CELL', 'EQ-02  STOPS A BOLT', 'teal', 'cell'],
      ['LASER BEAM', 'HZ-03  OVERLOADS UNITS', 'amber', 'beam'],
      ['ION FIELD', 'HZ-04  NO CELLS NO SHOTS', 'amber', 'field'],
      ['DROP EDGE', 'HZ-05  FLOOR COLLAPSED', 'amber', 'drop'],
    ],
    // the balcony's north wall east of the glass, straight ahead out of the arrival corridor
    place(level) {
      const wall = level.solids.find((s) => s.id === 'wall.obs.n.e'), north = level.solids.find((s) => s.id === 'wall.atrium.n.e');
      const { door } = level;
      return {
        board: { position: [(wall.min[0] + wall.max[0]) / 2, 2.25, wall.max[2]], rotY: 0, ceiling: level.solids.find((s) => s.id === 'ceiling.obs').min[1] },
        sign: [door.position[0] + door.width / 2 + 1.5, door.position[1] + 1.75, north.max[2]],
      };
    },
  },
  // Broken: the core's fight has wrecked it. Hung off one bracket on the observation lab's west
  // glass, beside the arrival lift; the cover glass is starred round an impact, the LEDs round it
  // are dead, and it glitches far more often. No spill light (it is half dead, and it saves a light).
  'relay-overload': {
    number: 4, name: 'OVERLOAD', code: 'OVL', broken: true, tilt: 0.045,
    objectives: [['BREAK THE', 'CORE SHIELD'], ['STRIKE THE', 'CORE AGAIN'], ['ONE MORE', 'STRIKE'], ['EVACUATE', 'NOW'], ['TEST', 'COMPLETE']],
    distant: ['CORE', 'AGAIN', 'LAST', 'EXIT', 'DONE'],
    ticker: 'TEST CELL 04 \u00b7 CORE CONTAINMENT FAILURE \u00b7 THROW CELLS WHEN THE CORE TURNS CYAN \u00b7 DO NOT CROSS THE LASER \u00b7 CEILING UNSTABLE \u00b7 EVACUATION LIFT NORTH \u00b7 ',
    picto: [1, 1, 1, 3, 4], steps: [1, 2, 3, 4, 5],
    objectiveFor: (s) => s?.won ? 4 : Math.min(3, Math.max(0, 3 - (s?.boss?.hp ?? 3))),
    cautions: [
      ['CORE LASER', 'HZ-01  DO NOT CROSS', 'amber', 'beam'],
      ['ENERGY CELL', 'EQ-02  THROW AT CORE', 'teal', 'cell'],
      ['LAUNCH PAD', 'EQ-03  FLIGHT NORTH', 'blue', 'bounce'],
      ['ION FIELD', 'HZ-04  NO CELLS NO SHOTS', 'amber', 'field'],
      ['PORTAL DEVICE', 'EQ-05  WHITE PANELS', 'teal', 'portal'],
    ],
    place(level) {
      const pane = level.solids.find((s) => s.id === 'lab.glass.-1'), north = level.solids.find((s) => s.id === 'north.e');
      const { door } = level;
      return {
        board: { position: [pane.max[0], 2.0, 17.3], rotY: Math.PI / 2, ceiling: level.solids.find((s) => s.id === 'lab.roof').min[1] },
        sign: [door.position[0] + door.width / 2 + 1.5, door.position[1] + 1.75, north.max[2]],
      };
    },
  },
};

// ---------- glitch schedule: seeded bursts, pure function of the effect clock ----------

export const GLITCH = { flicker: 0, roll: 1, tear: 2, blackout: 3 };

export function glitchSchedule(seed = 0x5eed, n = 48, gap = 1) {
  let a = seed >>> 0;
  const rnd = () => { // mulberry32
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const start = new Float64Array(n), dur = new Float32Array(n), kind = new Uint8Array(n), seeds = new Float32Array(n);
  let t = 1.2;
  for (let i = 0; i < n; i++) {
    t += (2 + 5 * rnd()) * gap;
    const r = rnd();
    kind[i] = r < 0.34 ? GLITCH.flicker : r < 0.6 ? GLITCH.roll : r < 0.87 ? GLITCH.tear : GLITCH.blackout;
    // blackout = 0.22 s dark + strike flutter; the rest are 60-300 ms bursts
    dur[i] = kind[i] === GLITCH.blackout ? 0.5 : 0.06 + 0.24 * rnd();
    seeds[i] = rnd() * 100;
    start[i] = t;
  }
  return { start, dur, kind, seeds, period: t + 3 };
}

// Fill `out` with the burst at time t: {active, kind, phase 0..1, age since burst start, seed}.
export function glitchAt(s, t, out) {
  const tt = ((t % s.period) + s.period) % s.period;
  let lo = 0, hi = s.start.length - 1, i = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (s.start[m] <= tt) { i = m; lo = m + 1; } else hi = m - 1; }
  if (i < 0) { out.active = false; out.kind = -1; out.age = Infinity; out.phase = 0; out.seed = 0; return out; }
  out.age = tt - s.start[i];
  out.kind = s.kind[i];
  out.seed = s.seeds[i];
  out.active = out.age < s.dur[i];
  out.phase = Math.min(out.age / s.dur[i], 1);
  return out;
}

const hash1 = (x) => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// Backlight level for a burst: fluorescent stutter, brown-out, dark-then-strike.
export function backlight(g, clock) {
  const hum = 1 + 0.012 * Math.sin(clock * 2.1) + 0.006 * Math.sin(clock * 7.3);
  if (g.kind === GLITCH.blackout && g.age < 1) {
    if (g.age < 0.22) return 0.02;
    if (g.age < 0.5) return hash1(Math.floor(g.age * 38) + g.seed) > 0.45 ? 1.2 : 0.08;
    return hum * (1 + 0.25 * Math.max(0, 1 - (g.age - 0.5) / 0.4)); // surge settles
  }
  if (!g.active) return hum;
  if (g.kind === GLITCH.flicker) return hash1(Math.floor(g.age * 60) + g.seed) > 0.5 ? 0.92 : 0.32;
  if (g.kind === GLITCH.roll) return 0.86 * hum;
  return (0.93 + 0.07 * hash1(Math.floor(g.age * 50) + g.seed)) * hum;
}

// ---------- LED data: 5x7 font rasterised into an R8 texture (no DOM) ----------

export const FONT = {
  A: '0E11111F111111', B: '1E11111E11111E', C: '0E11101010110E', D: '1C12111111121C', E: '1F10101E10101F',
  F: '1F10101E101010', G: '0E11101711110F', H: '1111111F111111', I: '0E04040404040E', J: '0702020202120C',
  K: '11121418141211', L: '1010101010101F', M: '111B1515111111', N: '11111915131111', O: '0E11111111110E',
  P: '1E11111E101010', Q: '0E11111115120D', R: '1E11111E141211', S: '0F10100E01011E', T: '1F040404040404',
  U: '1111111111110E', V: '11111111110A04', W: '1111111515150A', X: '11110A040A1111', Y: '1111110A040404',
  Z: '1F01020408101F', 0: '0E11131519110E', 1: '040C040404040E', 2: '0E11010204081F',
  3: '1F02040201110E', 4: '02060A121F0202', 5: '1F101E0101110E', 6: '0608101E11110E', 7: '1F010204080808',
  8: '0E11110E11110E', 9: '0E11110F01020C', ' ': '00000000000000', '\u00b7': '0000040E040000', '/': '00010204081000',
  '-': '0000001F000000', '.': '00000000000C0C', ':': '000C0C000C0C00', '!': '04040404040004',
};
export const LED_W = 1024, LED_H = 192, TICKER_ROW = 100;

function blit(data, text, x0, row) {
  for (const ch of text) {
    const g = FONT[ch] ?? FONT[' '];
    for (let r = 0; r < 7; r++) {
      const bits = parseInt(g.slice(r * 2, r * 2 + 2), 16);
      for (let x = 0; x < 5; x++) if (bits & (16 >> x)) data[(row + r) * LED_W + x0 + x] = 255;
    }
    x0 += 6;
  }
}

export function ledData(sign = SIGNS['relay-spillway']) {
  const data = new Uint8Array(LED_W * LED_H);
  sign.objectives.forEach((lines, i) => lines.forEach((t, j) => blit(data, t, Math.floor((76 - (t.length * 6 - 1)) / 2), i * 16 + j * 8)));
  blit(data, sign.ticker, 0, TICKER_ROW);
  sign.distant.forEach((t, i) => blit(data, t, 0, 128 + i * 8));
  return { data, tickerLen: sign.ticker.length * 6 };
}

// ---------- printed film (browser only) ----------

const ATLAS = 2048, PX = ATLAS / FACE.h; // px per metre
const FACE_U = Math.round(FACE.w * PX) / ATLAS; // face occupies u 0..FACE_U
const TILE_PX = 320, TILE_X = Math.round(FACE.w * PX) + 16; // door tiles column in the atlas
const INK = '#14191e', FILM = '#f4f7f9';
const F_TEAL = '#08a5b3', F_AMBER = '#ef8a12'; // film dyes: saturated enough to survive the backlight gain
const DYE = { teal: F_TEAL, amber: F_AMBER, blue: '#2f6bff', orange: '#ff6a1a' }; // blue/orange = Breach's coatings
const FONT_STACK = '"DIN Alternate", "DIN Condensed", Bahnschrift, "Roboto Condensed", "Arial Narrow", Arial, sans-serif';

function drawFilm(sign) {
  const nn = String(sign.number).padStart(2, '0'), rc = `RC-${nn}`;
  const cv = document.createElement('canvas');
  cv.width = cv.height = ATLAS;
  const c = cv.getContext('2d');
  const m = (v) => v * PX;
  c.fillStyle = '#000'; c.fillRect(0, 0, ATLAS, ATLAS);
  c.fillStyle = FILM; c.fillRect(0, 0, m(FACE.w), ATLAS);
  const text = (s, x, y, size, { weight = 700, color = INK, align = 'left', spacing = 0 } = {}) => {
    c.font = `${weight} ${m(size)}px ${FONT_STACK}`;
    c.letterSpacing = `${m(spacing)}px`;
    c.textAlign = align; c.textBaseline = 'alphabetic'; c.fillStyle = color;
    c.fillText(s, m(x), m(y));
  };
  const rect = (x, y, w, h, color) => { c.fillStyle = color; c.fillRect(m(x), m(y), m(w), m(h)); };

  // edge column: teal strip + vertical chamber ID
  rect(0.06, 0.1, 0.045, 2.78, F_TEAL);
  rect(0.06, 2.2, 0.045, 0.68, F_AMBER);
  c.save(); c.translate(m(0.185), m(2.86)); c.rotate(-Math.PI / 2);
  text(`RELAY  TEST CELL  ${rc}  \u2022  ${sign.name}`, 0, 0, 0.062, { spacing: 0.012 });
  c.restore();

  // hero chamber number: original chamfered stencil digits
  text('CHAMBER', 0.26, 0.17, 0.05, { spacing: 0.02 });
  const digit = (d, x0, y0, w, h, s) => {
    const k = 0.13; // chamfer
    c.fillStyle = INK; c.beginPath();
    const oct = (x, y, ww, hh, kk, ccw) => {
      const p = [[x + kk, y], [x + ww - kk, y], [x + ww, y + kk], [x + ww, y + hh - kk], [x + ww - kk, y + hh], [x + kk, y + hh], [x, y + hh - kk], [x, y + kk]];
      if (ccw) p.reverse();
      p.forEach(([px, py], i) => (i ? c.lineTo(m(px), m(py)) : c.moveTo(m(px), m(py))));
      c.closePath();
    };
    if (d === 0) {
      oct(x0, y0, w, h, k, false);
      oct(x0 + s, y0 + s, w - 2 * s, h - 2 * s, k * 0.55, true);
      c.fill();
      // slashed counter, Relay's own zero
      c.beginPath();
      c.moveTo(m(x0 + w - s - 0.02), m(y0 + s + 0.12)); c.lineTo(m(x0 + w - s), m(y0 + s + 0.2));
      c.lineTo(m(x0 + s + 0.02), m(y0 + h - s - 0.12)); c.lineTo(m(x0 + s), m(y0 + h - s - 0.2)); c.closePath(); c.fill();
    } else if (d !== 1) { // 2-9: thick centre-line paths; bevel joins and explicit corners keep the chamfers
      const L = x0 + s / 2, R = x0 + w - s / 2, T = y0 + s / 2, B = y0 + h - s / 2, M = y0 + h / 2, k = 0.1;
      const paths = {
        2: [[[L, T + k + 0.06], [L, T + k], [L + k, T], [R - k, T], [R, T + k], [R, M - 0.08], [L, B - 0.04], [L, B], [R + s / 2, B]]],
        3: [[[L - s / 2, T], [R - k, T], [R, T + k], [R, M - k], [R - k, M], [L + 0.1, M]], [[R - k, M], [R, M + k], [R, B - k], [R - k, B], [L - s / 2, B]]],
        4: [[[L + 0.02, y0], [L, M + 0.1], [R + s / 2, M + 0.1]], [[R - 0.05, M - 0.16], [R - 0.05, y0 + h]]],
        5: [[[R + s / 2, T], [L, T], [L, M - 0.03], [R - k, M - 0.03], [R, M - 0.03 + k], [R, B - k], [R - k, B], [L - s / 2, B]]],
        6: [[[R, T], [L + k, T], [L, T + k], [L, B - k], [L + k, B], [R - k, B], [R, B - k], [R, M + k], [R - k, M], [L, M]]],
        7: [[[L, T + 0.08], [L, T], [R, T], [R, T + 0.16], [L + 0.1, y0 + h]]],
        8: [[[L + k, T], [R - k, T], [R, T + k], [R, M - k], [R - k, M], [L + k, M], [L, M - k], [L, T + k], [L + k, T]],
          [[L + k, M], [R - k, M], [R, M + k], [R, B - k], [R - k, B], [L + k, B], [L, B - k], [L, M + k], [L + k, M]]],
        9: [[[L, B], [R - k, B], [R, B - k], [R, T + k], [R - k, T], [L + k, T], [L, T + k], [L, M - k], [L + k, M], [R, M]]],
      };
      c.strokeStyle = INK; c.lineWidth = m(s); c.lineJoin = 'bevel'; c.lineCap = 'butt';
      for (const pts of paths[d]) { c.beginPath(); pts.forEach(([px, py], i) => (i ? c.lineTo(m(px), m(py)) : c.moveTo(m(px), m(py)))); c.stroke(); }
    } else {
      const sx = x0 + w - s - 0.04;
      c.moveTo(m(sx), m(y0)); c.lineTo(m(sx + s), m(y0)); c.lineTo(m(sx + s), m(y0 + h)); c.lineTo(m(sx), m(y0 + h)); c.closePath();
      c.moveTo(m(sx), m(y0)); c.lineTo(m(sx), m(y0 + 0.2)); c.lineTo(m(x0 + 0.04), m(y0 + 0.34)); c.lineTo(m(x0 + 0.04), m(y0 + 0.2)); c.closePath();
      c.fill();
    }
    // stencil breaks
    c.fillStyle = FILM;
    c.fillRect(m(x0 - 0.01), m(y0 + h * 0.5 - 0.012), m(w + 0.02), m(0.024));
  };
  digit(+nn[0], 0.26, 0.23, 0.46, 1.0, 0.13);
  digit(+nn[1], 0.76, 0.23, 0.46, 1.0, 0.13);

  // progress: a vertical column of eight cells, lit from the bottom
  for (let i = 0; i < 8; i++) {
    const y = 1.23 - (i + 1) * 0.125 + 0.02;
    if (i < sign.number) rect(1.285, y, 0.06, 0.105, F_TEAL);
    else { c.strokeStyle = INK; c.lineWidth = m(0.008); c.strokeRect(m(1.289), m(y + 0.004), m(0.052), m(0.097)); }
  }
  text(nn, 1.315, 1.31, 0.048, { align: 'center' });
  text('/08', 1.315, 1.355, 0.03, { align: 'center', weight: 600 });

  // caution column: own pictograms, amber = hazard, teal = equipment
  text('CAUTION', 1.42, 0.17, 0.05, { spacing: 0.016 });
  rect(1.42, 0.19, 0.57, 0.008, INK);
  sign.cautions.forEach(([name, code, dye, kind], i) => {
    const x = 1.42, y = 0.235 + i * 0.205, s = 0.165;
    c.fillStyle = DYE[dye];
    c.beginPath(); c.roundRect(m(x), m(y), m(s), m(s), m(0.022)); c.fill();
    drawIcon(c, kind, m(x + s / 2), m(y + s / 2), m(s));
    text(name, x + s + 0.025, y + 0.07, 0.046, {});
    text(code, x + s + 0.025, y + 0.125, 0.03, { weight: 500, color: '#4a535b' });
  });

  // accent band with hatch
  rect(0.25, 1.395, 1.74, 0.045, F_AMBER);
  c.save(); c.beginPath(); c.rect(m(1.6), m(1.395), m(0.39), m(0.045)); c.clip();
  c.fillStyle = INK;
  for (let x = 1.55; x < 2.05; x += 0.06) { c.beginPath(); c.moveTo(m(x), m(1.44)); c.lineTo(m(x + 0.03), m(1.44)); c.lineTo(m(x + 0.075), m(1.395)); c.lineTo(m(x + 0.045), m(1.395)); c.fill(); }
  c.restore();
  rect(0.25, 1.395, 0.06, 0.045, F_TEAL);

  text('CURRENT OBJECTIVE', 0.26, 1.505, 0.042, { spacing: 0.012 });
  text(`LIVE FEED  ${rc}`, 1.99, 1.505, 0.03, { align: 'right', weight: 600, color: '#4a535b' });
  // inset cut-outs: shader draws the LED screens here
  const [ix, iy, iw, ih] = LAYOUT.inset, [tx, ty, tw, th] = LAYOUT.ticker;
  rect(ix - 0.012, iy - 0.012, iw + 0.024, ih + 0.024, INK);
  rect(tx - 0.012, ty - 0.012, tw + 0.024, th + 0.024, INK);
  rect(0.25, 2.8, 1.74, 0.004, INK);
  text('AUTHORISED TEST SUBJECTS ONLY  \u2022  RELAY OPERATIONS', 0.26, 2.865, 0.034, { weight: 600, spacing: 0.006 });
  text(`${rc}/${sign.code}`, 1.99, 2.865, 0.034, { align: 'right' });

  drawDoorTiles(c, text);
  return cv;
}

// Pictogram ink on a coloured tile; cx, cy, s in px.
export function drawIcon(c, kind, cx, cy, s) {
  const u = s / 100; // design units: tile = 100
  c.save(); c.translate(cx, cy); c.scale(u, u);
  c.strokeStyle = c.fillStyle = INK; c.lineWidth = 7; c.lineJoin = 'round'; c.lineCap = 'round';
  const line = (...p) => { c.beginPath(); p.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke(); };
  if (kind === 'cell') {
    c.strokeRect(-24, -26, 48, 52);
    c.beginPath(); c.moveTo(4, -18); c.lineTo(-10, 4); c.lineTo(2, 4); c.lineTo(-4, 20); c.lineTo(12, -4); c.lineTo(0, -4); c.closePath(); c.fill();
    line([-32, -26], [-32, 26]); line([32, -26], [32, 26]);
  } else if (kind === 'portal') {
    c.beginPath(); c.ellipse(-22, 0, 12, 30, 0, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.ellipse(22, 0, 12, 30, 0, 0, Math.PI * 2); c.stroke();
    line([-6, 0], [6, 0]); line([0, -6], [6, 0], [0, 6]);
  } else if (kind === 'liquid') {
    for (const y of [6, 20, 34]) { c.beginPath(); for (let x = -34; x <= 34; x += 2) c.lineTo(x, y + Math.sin(x / 7) * 4); c.stroke(); }
    line([0, -36], [0, -8]); line([-10, -18], [0, -8], [10, -18]);
  } else if (kind === 'drop') {
    c.fillRect(-36, -8, 34, 44);
    c.beginPath(); c.arc(18, -28, 7, 0, Math.PI * 2); c.fill();
    line([16, -18], [22, 2]); line([22, 2], [14, 16]); line([22, 2], [32, 12]); line([18, -12], [6, -4]); line([18, -12], [30, -16]);
    line([8, 30], [16, 38], [24, 30]);
  } else if (kind === 'beam') { // emitter, beam, burn where it lands
    c.fillRect(-40, -14, 20, 28);
    c.lineWidth = 9; line([-20, 0], [24, 0]);
    c.lineWidth = 6; line([30, -6], [40, -18]); line([30, 6], [40, 18]); line([32, 0], [44, 0]);
    line([-8, 22], [0, 32], [8, 22]); line([-8, -22], [0, -32], [8, -22]);
  } else if (kind === 'bounce') { // body launched up off a coated floor
    c.fillRect(-38, 26, 76, 10);
    c.beginPath(); c.arc(0, -30, 8, 0, Math.PI * 2); c.fill();
    line([0, 18], [0, -14]); line([-12, -4], [0, -16], [12, -4]);
    line([-26, 16], [-18, 6]); line([26, 16], [18, 6]);
  } else if (kind === 'speed') { // speed lines and a double chevron over a coated floor
    c.fillRect(-38, 28, 76, 8);
    line([-38, -12], [-12, -12]); line([-32, 2], [-6, 2]); line([-38, 16], [-12, 16]);
    line([-2, -20], [16, 2], [-2, 24]); line([16, -20], [34, 2], [16, 24]);
  } else if (kind === 'dispenser') {
    line([-20, -38], [-20, 30]); line([20, -38], [20, 30]); line([-28, -38], [28, -38]);
    c.fillRect(-11, -10, 22, 22);
    line([0, 20], [0, 34]); line([-7, 28], [0, 35], [7, 28]);
  } else if (kind === 'robot') { // a two-wheeled unit: head with its slit, hull, wheel; its sight cone and a bolt
    c.fillRect(-36, -30, 34, 14); // head
    c.fillRect(-32, -12, 26, 30); // hull
    c.beginPath(); c.arc(-19, 28, 9, 0, Math.PI * 2); c.fill(); // wheel
    c.lineWidth = 4; line([0, -26], [40, -38]); line([0, -20], [40, -4]);
    c.lineWidth = 6; line([10, -26], [18, -16], [12, -10], [22, 0]);
  } else if (kind === 'field') { // two posts, an arc between them, a portal ring struck out
    c.fillRect(-40, -38, 9, 76); c.fillRect(31, -38, 9, 76);
    c.lineWidth = 5; line([-31, -24], [-16, -14], [-24, -2], [-8, 8], [-14, 20], [0, 30]);
    c.lineWidth = 6; c.beginPath(); c.ellipse(14, -2, 9, 20, 0, 0, Math.PI * 2); c.stroke();
    line([0, 24], [28, -28]);
  }
  c.restore();
}

// Door tiles: 0 exit arrow, 1 walking figure, 2 locked, 3 open. White film, dark ink.
function drawDoorTiles(c, text) {
  const T = TILE_PX;
  for (let k = 0; k < 4; k++) {
    const x = TILE_X, y = k * T;
    c.fillStyle = FILM; c.fillRect(x, y, T, T);
    c.save(); c.translate(x + T / 2, y + T / 2);
    c.strokeStyle = c.fillStyle = INK; c.lineCap = 'round'; c.lineJoin = 'round';
    const line = (w, ...p) => { c.lineWidth = w; c.beginPath(); p.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py))); c.stroke(); };
    if (k === 0) {
      c.fillStyle = F_TEAL; c.fillRect(-T / 2, T / 2 - 34, T, 34); c.fillStyle = INK;
      c.beginPath(); c.moveTo(-100, -10); c.lineTo(-20, -90); c.lineTo(-20, -45); c.lineTo(100, -45); c.lineTo(100, 25); c.lineTo(-20, 25); c.lineTo(-20, 70); c.closePath(); c.fill();
      c.font = `700 30px ${FONT_STACK}`; c.textAlign = 'center'; c.letterSpacing = '6px'; c.fillText('EXIT', 0, 118);
    } else if (k === 1) {
      line(14, [-120, 110], [-120, -100], [-40, -100], [-40, 110]); // doorway
      c.beginPath(); c.arc(40, -78, 22, 0, Math.PI * 2); c.fill();
      line(26, [36, -44], [22, 26]); // torso
      line(20, [22, 26], [-6, 70], [-26, 100]); line(20, [22, 26], [44, 64], [70, 96]); // legs
      line(18, [34, -30], [4, -2], [-14, 10]); line(18, [34, -30], [62, -4], [80, 18]); // arms
    } else {
      const open = k === 3;
      c.lineWidth = 22;
      c.beginPath();
      if (open) { c.moveTo(-50, -10); c.lineTo(-50, -60); c.arc(-10, -60, 40, Math.PI, Math.PI * 1.95); }
      else { c.moveTo(-40, -10); c.lineTo(-40, -50); c.arc(0, -50, 40, Math.PI, 0); c.lineTo(40, -10); }
      c.stroke();
      c.beginPath(); c.roundRect(-70, -16, 140, 104, 12); c.fill();
      c.fillStyle = FILM; c.beginPath(); c.arc(0, 26, 13, 0, Math.PI * 2); c.fill(); c.fillRect(-6, 26, 12, 34);
      c.fillStyle = INK; c.font = `700 30px ${FONT_STACK}`; c.textAlign = 'center'; c.letterSpacing = '5px';
      c.fillText(open ? 'OPEN' : 'LOCKED', 0, 128);
    }
    c.restore();
  }
}

// ---------- shaders ----------

const COMMON = /* glsl */ `
float sq(float x) { return x * x; } // pow(x, 2.0) is undefined for x < 0 in GLSL
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float sdBox(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
// film over a diffuser: two tube hot-spots, edge vignette
float backlit(vec2 uv) {
  float tubes = 0.84 + 0.16 * (exp(-sq((uv.x - 0.28) / 0.17)) + exp(-sq((uv.x - 0.72) / 0.17)));
  vec2 e = min(uv, 1.0 - uv);
  float vig = mix(0.62, 1.0, smoothstep(0.0, 0.09, e.x)) * mix(0.7, 1.0, smoothstep(0.0, 0.06, e.y));
  return tubes * vig * (0.96 + 0.06 * uv.y);
}
`;

const VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
#ifdef TILES
attribute float aTile;
varying float vTile;
#endif
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
#ifdef TILES
  vTile = aTile;
#endif
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FACE_FRAG = /* glsl */ `
uniform sampler2D uMap, uLed;
uniform float uTime, uBright, uSeed, uTicker, uTickLen, uStep, uMix, uFaceU;
uniform vec4 uGlitch; // roll, tear, split, phase
varying vec3 vWorld;
uniform vec2 uObj, uPicto, uDist; // from, to: objective, its pictogram, its distant word length
uniform vec4 uInset, uTick; // metres x, y, w, h
uniform vec2 uFace, uPitch; // face size; LED pitch (objective, ticker)
uniform vec3 uTeal, uAmber;
varying vec2 vUv;
#ifdef BROKEN
uniform sampler2D uDmg; // shatter.js drawDamage: R crack seams, G shard id, B ink / cavity
uniform vec2 uHit; // impact, face metres
#endif
${COMMON}
float on(float d, float w) { return step(d, w); }

// Animated objective pictograms on a 20x20 dot grid. q in [-1, 1], y up. -> (teal, amber)
vec2 picto(float id, vec2 q, float t) {
  if (id < 0.5) { // two rings drawing in
    float T = mod(t, 2.2);
    vec2 a = (q - vec2(-0.48, 0.0)) / vec2(0.36, 0.82), b = (q - vec2(0.48, 0.0)) / vec2(0.36, 0.82);
    float fa = fract(atan(a.x, -a.y) / 6.2832), fb = fract(atan(-b.x, -b.y) / 6.2832);
    float ra = on(abs(length(a) - 1.0) * 0.36, 0.06) * step(fa, clamp(T / 0.8, 0.0, 1.0));
    float rb = on(abs(length(b) - 1.0) * 0.36, 0.06) * step(fb, clamp((T - 0.4) / 0.8, 0.0, 1.0));
    float pulse = T > 1.5 ? 0.6 + 0.4 * step(0.5, fract(T * 4.0)) : 1.0;
    return vec2(ra, rb) * pulse;
  }
  if (id < 1.5) { // cell with rising chevrons
    vec2 c = q - vec2(0.0, -0.42 + 0.05 * sin(t * 4.0));
    float cube = on(abs(sdBox(c, vec2(0.34))), 0.055);
    float core = on(sdBox(c, vec2(0.08, 0.2)), 0.0);
    float ch = 0.0;
    for (int k = 0; k < 2; k++) {
      float f = fract(t * 0.9 + float(k) * 0.5), y = 0.15 + f * 0.7;
      ch += on(min(sdSeg(q, vec2(-0.32, y - 0.24), vec2(0.0, y)), sdSeg(q, vec2(0.32, y - 0.24), vec2(0.0, y))), 0.06) * (1.0 - f * 0.6);
    }
    return vec2(cube + ch, core);
  }
  if (id < 2.5) { // cell drops onto the plate, plate lights
    float T = mod(t, 1.9), f = clamp(T / 0.7, 0.0, 1.0);
    vec2 c = q - vec2(0.0, mix(0.8, -0.4, f * f));
    float cube = on(abs(sdBox(c, vec2(0.3))), 0.055) + on(sdBox(c, vec2(0.07, 0.17)), 0.0);
    float landed = step(0.7, T);
    float plate = on(sdBox(q - vec2(0.0, -0.84), vec2(0.78, 0.06)), 0.0);
    float rays = landed * step(T, 1.3) * on(min(sdSeg(q, vec2(-0.55, -0.55), vec2(-0.8, -0.35)), sdSeg(q, vec2(0.55, -0.55), vec2(0.8, -0.35))), 0.05);
    return vec2(cube + plate * landed + rays, plate * (1.0 - landed));
  }
  if (id < 3.5) { // chevrons marching into a doorway
    float door = on(abs(sdBox(q - vec2(0.42, -0.02), vec2(0.36, 0.86))), 0.055) * step(-0.86, q.y);
    float ch = 0.0;
    for (int k = 0; k < 3; k++) {
      float f = fract(t * 0.8 + float(k) / 3.0), x = -0.85 + f * 1.25;
      ch += on(min(sdSeg(q, vec2(x - 0.2, 0.26), vec2(x, 0.0)), sdSeg(q, vec2(x - 0.2, -0.26), vec2(x, 0.0))), 0.06) * smoothstep(1.0, 0.75, f);
    }
    return vec2(door * 0.7 + ch, 0.0);
  }
  if (id < 4.5) { // check mark draws inside a ring
    float pr = clamp(mod(t, 2.4) / 0.8, 0.0, 1.0);
    vec2 a = vec2(-0.45, 0.0), b = vec2(-0.12, -0.34), c = vec2(0.46, 0.36);
    float d = sdSeg(q, a, mix(a, b, clamp(pr * 2.0, 0.0, 1.0)));
    if (pr > 0.5) d = min(d, sdSeg(q, b, mix(b, c, pr * 2.0 - 1.0)));
    return vec2(on(abs(length(q) - 0.84), 0.06) + on(d, 0.07), 0.0);
  }
  if (id < 5.5) { // replacement cell falling through the tube
    float tube = on(min(abs(q.x - 0.46), abs(q.x + 0.46)), 0.05) * step(-0.95, q.y);
    vec2 c = q - vec2(0.0, 1.3 - fract(t / 1.3) * 2.6);
    float cube = on(sdBox(c, vec2(0.22)), 0.0) * step(abs(q.y), 0.95);
    return vec2(tube * 0.6, cube);
  }
  if (id < 6.5) { // beam draws in off a panel into the receiver, which lights
    float pr = clamp(mod(t, 2.2) / 0.9, 0.0, 1.0);
    vec2 a = vec2(-0.66, -0.5), b = vec2(0.05, -0.5), c = vec2(0.55, 0.32);
    float d = sdSeg(q, a, mix(a, b, clamp(pr * 2.0, 0.0, 1.0)));
    if (pr > 0.5) d = min(d, sdSeg(q, b, mix(b, c, pr * 2.0 - 1.0)));
    float em = on(sdBox(q - vec2(-0.82, -0.5), vec2(0.13, 0.17)), 0.0);
    float panel = on(sdSeg(q, vec2(-0.16, -0.62), vec2(0.26, -0.38)), 0.05);
    float ring = on(abs(length(q - c) - 0.3), 0.06), core = step(1.0, pr) * on(length(q - c), 0.14);
    return vec2(em * 0.7 + panel * 0.7 + ring + core, on(d, 0.06));
  }
  // a body arcs over the gap between two decks, a dotted trail behind it
  float f = clamp(mod(t, 1.8) / 1.2, 0.0, 1.0);
  float decks = on(sdBox(q - vec2(-0.72, -0.8), vec2(0.28, 0.1)), 0.0) + on(sdBox(q - vec2(0.72, -0.8), vec2(0.28, 0.1)), 0.0);
  float trail = 0.0;
  for (int k = 1; k < 4; k++) {
    float g = f - float(k) * 0.12;
    trail += step(0.0, g) * on(length(q - vec2(mix(-0.62, 0.62, g), -0.5 + 3.9 * g * (1.0 - g))), 0.06) * 0.5;
  }
  float body = on(length(q - vec2(mix(-0.62, 0.62, f), -0.5 + 3.9 * f * (1.0 - f))), 0.14);
  return vec2(decks + trail, body);
}

float dotShape(vec2 f, float aa) {
  float r = length(f);
  float s = 1.0 - smoothstep(0.36 - aa, 0.36 + aa, r);
  s += 0.35 * exp(-r * r * 9.0);
  return mix(s, 0.55, smoothstep(0.3, 0.9, aa)); // dots below a pixel average out (no moire)
}

float textAt(float obj, vec2 c) {
  // Taller glyphs make the objective readable across the chamber.
  float line = step(30.0, c.y);
  float r = floor((c.y - mix(18.0, 30.0, line)) / 1.5);
  if (r < 0.0 || r > 6.0 || c.x < 0.0 || c.x > 75.0) return 0.0;
  return texelFetch(uLed, ivec2(int(c.x), int(obj * 16.0 + line * 8.0 + r)), 0).r;
}

// teal, amber intensity of the objective screen at dot c
vec2 objectiveLit(vec2 c) {
  float jit = hash(vec2(c.y, 7.0)) * 5.0, wipe = uMix * 92.0 - 8.0;
  bool to = c.x + jit < wipe;
  float obj = to ? uObj.y : uObj.x;
  vec2 lit = vec2(textAt(obj, c), 0.0);
  if (c.x >= 2.0 && c.x <= 21.0 && c.y >= 2.0 && c.y <= 15.0) lit += picto(to ? uPicto.y : uPicto.x, vec2((c.x - 1.5) / 10.0 - 1.0, 1.0 - (c.y - 1.5) / 7.0), uTime);
  // step pips
  float k = floor((c.x - 52.0) / 5.0);
  if (k >= 0.0 && k < 5.0 && mod(c.x - 52.0, 5.0) < 3.0 && c.y >= 9.0 && c.y <= 11.0) {
    float cur = step(abs(k - (uStep - 1.0)), 0.1);
    lit.x += k < uStep ? mix(1.0, 0.35 + 0.65 * step(0.5, fract(uTime * 1.4)), cur) : 0.0;
  }
  if (c == vec2(68.0, 37.0)) lit.y = step(0.4, hash(vec2(floor(uTime * 9.0), 3.0))); // stuck dot
  lit *= 1.0 - step(uMix, 0.999) * 0.6 * (1.0 - smoothstep(0.0, 3.0, abs(c.x + jit - wipe)));
  lit += step(uMix, 0.999) * (1.0 - smoothstep(0.0, 1.5, abs(c.x + jit - wipe))) * step(c.y, 42.0); // wipe bar
  return lit;
}

float tickerLit(vec2 c) {
  float r = c.y - 1.0;
  if (r < 0.0 || r > 6.0) return 0.0;
  float x = mod(c.x + floor(uTicker), uTickLen);
  return texelFetch(uLed, ivec2(int(x), int(${TICKER_ROW}.0 + r)), 0).r;
}

float tearShift(float row) {
  float band = step(0.62, hash(vec2(floor(row / 3.0), floor(uTime * 30.0) + uSeed)));
  return uGlitch.y * band * floor(hash(vec2(row, uSeed)) * 9.0 - 4.0);
}

vec3 screen(vec2 p, bool isTicker) {
  vec4 R = isTicker ? uTick : uInset;
  float pitch = isTicker ? uPitch.y : uPitch.x;
  vec2 g = (p - R.xy) / pitch;
  g.x += tearShift(floor(g.y));
  vec2 c = floor(g), f = fract(g) - 0.5;
  float aa = length(fwidth(g)) * 0.7;
  float shape = dotShape(f, aa);
  vec3 col;
  if (isTicker) col = uAmber * tickerLit(c);
  else { vec2 l = objectiveLit(c); col = uTeal * l.x + uAmber * l.y; }
#ifndef LOW
  if (uGlitch.z > 0.0) { // RGB channel split
    vec3 a, b;
    if (isTicker) { a = uAmber * tickerLit(c + vec2(2.0, 0.0)); b = uAmber * tickerLit(c - vec2(2.0, 0.0)); }
    else { vec2 la = objectiveLit(c + vec2(2.0, 0.0)), lb = objectiveLit(c - vec2(2.0, 0.0)); a = uTeal * la.x + uAmber * la.y; b = uTeal * lb.x + uAmber * lb.y; }
    col = vec3(a.r, col.g, b.b) * 1.15;
  }
#endif
  col = max(col, vec3(0.006, 0.011, 0.013)); // unlit LEDs stay faintly visible
  float snow = uGlitch.y * step(0.985, hash(c + floor(uTime * 40.0)));
  float power = mix(1.0, uBright, 0.7);
  return (col * shape * 2.4 + snow * 0.6) * power + vec3(0.004, 0.006, 0.008);
}

float inRect(vec2 p, vec4 r) {
  vec2 d = abs(p - r.xy - r.zw * 0.5) - r.zw * 0.5;
  float aa = length(fwidth(p));
  return 1.0 - smoothstep(-aa, aa, max(d.x, d.y));
}

// At chamber distance individual LED dots are too small to read. Use a large
// solid glyph per pixel of the same font, centered in the objective screen.
vec3 distantScreen(vec2 p) {
  float obj = uMix < 0.5 ? uObj.x : uObj.y, len = uMix < 0.5 ? uDist.x : uDist.y;
  vec2 g = (p - uInset.xy) / uInset.zw * vec2(76.0, 43.0);
  float width = (len * 6.0 - 1.0) * 2.2;
  vec2 cell = floor(vec2((g.x - (76.0 - width) * 0.5) / 2.2, (g.y - 5.75) / 4.5));
  float lit = 0.0;
  if (cell.x >= 0.0 && cell.x < len * 6.0 - 1.0 && cell.y >= 0.0 && cell.y < 7.0)
    lit = texelFetch(uLed, ivec2(int(cell.x), int(128.0 + obj * 8.0 + cell.y)), 0).r;
  return vec3(0.009, 0.016, 0.019) + uTeal * lit * 1.7;
}
#ifdef BROKEN
float vnoise(vec2 x) { vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
#endif
vec3 face(vec2 uv) {
  vec2 p = vec2(uv.x, 1.0 - uv.y) * uFace;
  vec3 film = texture2D(uMap, vec2(uv.x * uFaceU, uv.y)).rgb;
  float bl = backlit(uv) * uBright;
  // rolling dark band of a failing tube, sweeping down once per roll burst
  float by = (1.0 - uv.y) - mix(-0.2, 1.2, uGlitch.w);
  bl *= 1.0 - uGlitch.x * (0.97 * exp(-sq(by * 3.2)) - 0.3 * exp(-sq((by + 0.28) * 25.0)));
  float mx = max(film.r, max(film.g, film.b));
  float sat = (mx - min(film.r, min(film.g, film.b))) / max(mx, 1e-4);
  vec3 col = film * bl * mix(2.2, 1.1, sat); // dyed film transmits less: keeps teal/amber saturated under AgX
  float mi = inRect(p, uInset), mt = inRect(p, uTick);
  if (mi > 0.0) {
    float farView = smoothstep(7.0, 9.0, distance(cameraPosition, vWorld));
    vec3 led = mix(screen(p, false), distantScreen(p), farView);
    col = mix(col, led, mi);
  }
  if (mt > 0.0) col = mix(col, screen(p, true), mt);
  return col;
}
void main() {
#ifndef BROKEN
  vec3 col = face(vUv);
#else
  vec2 uv = vUv, p0 = vec2(uv.x, 1.0 - uv.y) * uFace;
  vec4 dm = texture2D(uDmg, vUv);
  float hitR = length(p0 - uHit), near = 1.0 - smoothstep(0.08, 0.7, hitR), shard = step(0.02, dm.g);
  float ragged = hitR + 0.3 * vnoise(p0 * 3.5) + 0.08 * vnoise(p0 * 14.0) - 0.15;
  float zone = 1.0 - smoothstep(0.35, 0.9, ragged); // the failing part of the panel round the strike
  // each shard of the starred cover glass sits at its own angle: the image behind it jumps across every crack
  vec2 jump = vec2(hash(vec2(dm.g * 97.0, 1.0)), hash(vec2(dm.g * 97.0, 2.0))) - 0.5;
  uv += jump * vec2(0.034, -0.024) * near * shard / uFace;
  // the damaged panel tears: bands of the image slip sideways, re-rolled 3 times a second
  float tick = floor(uTime * 3.0), band = floor(p0.y / 0.035);
  float slip = (hash(vec2(band, tick)) - 0.5) * step(0.5, hash(vec2(band + 7.0, tick)));
  float burst = max(uGlitch.y, uGlitch.z); // the whole board joins in during a scheduled burst
  uv.x += slip * (0.16 * zone + 0.06 * burst) / uFace.x;
  // chroma split: red and blue torn apart, widest in the damaged zone and in bursts
  // (the red ghost takes the left copy's brightness, so even teal text throws a red fringe)
  float ca = (0.024 + 0.04 * abs(slip)) * zone + 0.03 * burst;
  vec3 col = face(uv);
  if (ca > 0.0005) {
    vec3 l = face(uv + vec2(ca / uFace.x, 0.0)), r = face(uv - vec2(ca / uFace.x, 0.004 * zone / uFace.y));
    col = vec3(max(l.r, dot(l, vec3(0.2, 0.5, 0.3)) * 0.9), col.g, max(r.b, dot(r, vec3(0.3, 0.5, 0.2)) * 0.6));
  }
  // the backlight behind the strike is dead: dark round it, ragged at the edge
  float lit = smoothstep(0.15, 1.3, ragged);
  col *= lit * lit * lit * lit; // AgX lifts the darks: it has to go nearly black to read as dead
  // dead LEDs: one dead column, one stuck magenta, the bottom tube gone dim
  float mi0 = inRect(p0, uInset);
  col *= 1.0 - 0.9 * mi0 * step(abs(p0.x - 0.78), 0.012);
  col = mix(col, vec3(0.75, 0.04, 0.62) * (0.3 + 0.7 * uBright), mi0 * step(abs(p0.x - 1.86), 0.008) * 0.9);
  col *= mix(0.45, 1.0, smoothstep(2.95, 2.3, p0.y));
  // corrupt blocks in the failing zone: stuck teal, magenta, green cells, re-rolled 3 times a second
  vec2 blk = floor(p0 / vec2(0.07, 0.035));
  float bad = step(0.88, hash(blk + tick * 1.7)) * zone;
  col = mix(col, (0.5 + 0.5 * cos(6.2832 * (hash(blk + 3.1 + tick) + vec3(0.0, 0.33, 0.67)))) * 0.55 * (0.4 + 0.6 * uBright), bad * 0.85);
  // crushed LCD ink spreads from the cracks, an oily fringe at its edge
  float cav = smoothstep(0.88, 0.97, dm.b), ink = clamp(dm.b * 1.9, 0.0, 1.0) * (1.0 - cav);
  col = mix(col, vec3(0.004, 0.002, 0.007), ink * 0.96);
  col += (0.5 + 0.5 * cos(6.2832 * (dm.b * 2.5 + vec3(0.0, 0.33, 0.67)))) * ink * (1.0 - ink) * 0.22 * uBright;
  // every shard catches the room a little differently; the ones round the strike flutter (2 Hz, small, dim)
  float sh = hash(vec2(dm.g * 53.0, 5.0));
  col *= mix(1.0, 0.65 + 0.6 * sh, shard * (0.35 + 0.65 * near));
  col += vec3(0.42, 0.5, 0.55) * 0.08 * sh * sh * shard * (0.3 + 0.7 * near);
  col *= 1.0 - 0.4 * (1.0 - smoothstep(0.1, 0.4, hitR)) * step(0.6, hash(vec2(floor(uTime * 2.0), 11.0)));
  // crack seams: a shadow cast down-right, then the bright chipped edge (lit by the room, not the panel)
  float shade = texture2D(uDmg, vUv + vec2(-0.0024, 0.0016)).r;
  float seam = clamp(dm.r * 1.15, 0.0, 1.0);
  col *= 1.0 - 0.75 * shade * (1.0 - seam);
  col = mix(col, vec3(0.8, 0.86, 0.9) * (0.6 + 0.4 * uBright), seam);
  // where the glass and panel are gone: a dark cavity with a few board components, one dying ember
  float comp = step(0.82, hash(floor(p0 * 90.0))) * 0.035;
  float ember = (1.0 - smoothstep(0.0, 0.012, length(p0 - uHit - vec2(0.05, 0.04)))) * step(0.5, hash(vec2(floor(uTime * 2.5), 3.0)));
  col = mix(col, vec3(0.006, 0.007, 0.008) + vec3(0.25, 0.4, 0.3) * comp + vec3(1.0, 0.35, 0.08) * ember * 0.6, cav);
#endif
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const DOOR_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uOpen, uBright, uTileU0, uTileS, uTileT;
uniform vec3 uLocked, uOpened;
varying vec2 vUv;
varying float vTile;
${COMMON}
vec3 tile(float k, vec2 uv) { return texture2D(uMap, vec2(uTileU0 + uv.x * uTileS, 1.0 - (k + 1.0 - uv.y) * uTileT)).rgb; }
void main() {
  vec3 film;
  if (vTile < 1.5) film = tile(vTile, vUv);
  else {
    float w = uOpen * 1.3 - 0.15 - (vUv.y - 0.5) * 0.25; // slanted wipe
    float s = step(vUv.x, w);
    vec3 tint = mix(uLocked, uOpened, s);
    film = mix(tile(2.0, vUv), tile(3.0, vUv), s) * tint * tint * 1.1; // squared: deeper dye
    film += tint * (1.0 - smoothstep(0.0, 0.025, abs(vUv.x - w))) * step(0.001, uOpen) * step(uOpen, 0.999) * 2.0;
  }
  gl_FragColor = vec4(film * backlit(vUv) * uBright * 2.3, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const HALO_VERT = /* glsl */ `
attribute vec4 aRect; // centre xy, half size xy (metres on the sign's own wall plane)
attribute vec2 aPlane; // vertex xy on that plane, before mounting
attribute float aKind;
varying vec2 vP;
varying vec2 vHalf;
varying float vKind;
void main() {
  vP = aPlane - aRect.xy; vHalf = aRect.zw; vKind = aKind;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const HALO_FRAG = /* glsl */ `
uniform float uBright, uDoorBright;
uniform vec3 uColor, uDoorColor;
varying vec2 vP;
varying vec2 vHalf;
varying float vKind;
${COMMON}
void main() {
  float d = max(sdBox(vP, vHalf), 0.0);
  bool door = vKind > 0.5;
  float i = door ? exp(-d * 9.0) * 0.16 : exp(-d * 2.6) * 0.07 + exp(-d * 12.0) * 0.16;
  i *= 1.0 - smoothstep(0.0, door ? 0.4 : 1.2, d) * smoothstep(0.0, door ? 0.4 : 1.2, d); // zero at the quad edge
  vec3 c = door ? uDoorColor * uDoorBright : uColor * uBright;
  gl_FragColor = vec4(c * i, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const SPARK_VERT = /* glsl */ `
attribute vec3 aSeed;
uniform float uAge;
varying float vFade;
void main() {
  float t = max(uAge - aSeed.z * 0.12, 0.0);
  vec3 v = vec3((aSeed.x - 0.5) * 2.4, 0.4 + aSeed.y * 1.6, 0.5 + aSeed.z * 1.1);
  vec3 p = position + v * t + vec3(0.0, -4.9, 0.0) * t * t;
  vFade = clamp(1.0 - t / (0.45 + 0.4 * aSeed.y), 0.0, 1.0) * step(0.0001, t);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = 14.0 * (0.4 + vFade) / -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const SPARK_FRAG = /* glsl */ `
varying float vFade;
void main() {
  float r = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, r) * vFade;
  gl_FragColor = vec4(vec3(1.0, 0.5, 0.16) * a * 2.5, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// ---------- geometry ----------

function colored(geo, hex) {
  if (geo.index) geo = geo.toNonIndexed(); // RoundedBoxGeometry is non-indexed; merge needs one kind
  const c = new THREE.Color(hex), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(a, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}
const FIN = { housing: 0x23282e, lip: 0xb4bac0, screw: 0x6b737b, conduit: 0x8a9198, bracket: 0x3b4249 };

// Box spanning z0..z1 off the wall at (x, y) centre.
function slab(parts, x, y, w, h, z0, z1, hex, r = 0.004) {
  const g = new RoundedBoxGeometry(w, h, z1 - z0, 2, Math.min(r, (z1 - z0) / 2.2, w / 2.2, h / 2.2));
  parts.push(colored(g.translate(x, y, (z0 + z1) / 2), hex));
}
function screw(parts, x, y, z0) {
  const g = new THREE.CylinderGeometry(0.011, 0.012, PROUD.screw - z0, 6).rotateX(Math.PI / 2);
  parts.push(colored(g.translate(x, y, (z0 + PROUD.screw) / 2), FIN.screw));
}
// Housing, lip frame and screws around a w x h face centred at (x, y); wall at z = 0.
function frame(parts, x, y, w, h, lip) {
  slab(parts, x, y, w + 2 * lip + 0.02, h + 2 * lip + 0.02, 0, PROUD.housing, FIN.housing, 0.01);
  const L = lip + 0.012; // lip overlaps the film edge by 12 mm
  for (const s of [-1, 1]) {
    slab(parts, x, y + s * (h / 2 + lip - L / 2 + 0.012), w + 2 * lip, L, PROUD.housing - 0.004, PROUD.lip, FIN.lip, 0.005);
    slab(parts, x + s * (w / 2 + lip - L / 2 + 0.012), y, L, h + 2 * lip - 2 * L, PROUD.housing - 0.004, PROUD.lip, FIN.lip, 0.005);
  }
  const sx = w / 2 + lip / 2, sy = h / 2 + lip / 2;
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) screw(parts, x + a * sx, y + b * sy, PROUD.lip);
}

// Broken board: the bezel's bottom-right corner torn off its screws and sprung out from the wall,
// its bracket sheared and hanging, and cables pulled out of the corner. Edits frame()'s parts.
function breakFrame(parts, { x, y }) {
  const w = FACE.w, h = FACE.h, L = LIP + 0.012, z0 = PROUD.housing - 0.004;
  for (const i of [12, 9, 6, 4, 1]) parts.splice(i, 1)[0].dispose(); // screws (1,0) (0,-1) (1,-1); right and bottom lips
  const bent = (build, hinge, rot) => {
    const tmp = [];
    build(tmp);
    for (const g of tmp) parts.push(g.translate(-hinge[0], -hinge[1], -hinge[2]).applyMatrix4(rot).translate(...hinge));
  };
  const R = (ax, ay, az) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(ax, ay, az));
  const by = y - (h / 2 + LIP - L / 2 + 0.012), rx = x + (w / 2 + LIP - L / 2 + 0.012), x0 = x - w / 2 - LIP, x1 = x + w / 2 + LIP;
  const xs = x + 0.32, ys = y - 0.62, yb = y - h / 2 - LIP + L, yt = y + h / 2 + LIP - L;
  slab(parts, (x0 + xs) / 2, by, xs - x0, L, z0, PROUD.lip, FIN.lip, 0.005); // bottom lip, intact run
  slab(parts, rx, (ys + yt) / 2, L, yt - ys, z0, PROUD.lip, FIN.lip, 0.005); // right lip, intact run
  bent((p) => slab(p, (xs + x1) / 2, by, x1 - xs, L, z0, PROUD.lip, FIN.lip, 0.005), [xs, by, PROUD.lip], R(0, -0.14, -0.07));
  bent((p) => slab(p, rx, (yb + ys) / 2, L, ys - yb, z0, PROUD.lip, FIN.lip, 0.005), [rx, ys, PROUD.lip], R(-0.16, 0.04, 0.03));
  // the sheared bracket swings off its last screw
  const bx = x + 0.7, byk = y - (h / 2 + LIP + 0.06);
  bent((p) => { slab(p, bx, byk, 0.16, 0.1, 0, 0.008, FIN.bracket, 0.003); screw(p, bx - 0.045, byk - 0.015, 0.008); }, [bx - 0.045, byk - 0.015, 0], R(0, 0, -1.1));
  // cables pulled out of the corner, bare copper at the ends
  const out = [[0.06, -0.32, 0.12, 0x1c1e21], [0.0, -0.45, 0.06, 0x7a2a22], [0.1, -0.24, 0.2, 0x9c8526]];
  out.forEach(([dx, dy, dz, hex], i) => {
    const a = new THREE.Vector3(x1 - 0.12 - i * 0.04, yb + 0.06, 0.012);
    const c = new THREE.CatmullRomCurve3([a, a.clone().add(new THREE.Vector3(dx * 0.4, -0.06, 0.06 + dz * 0.3)), a.clone().add(new THREE.Vector3(dx, dy * 0.7, dz)), a.clone().add(new THREE.Vector3(dx * 0.8, dy, dz * 0.9))]);
    parts.push(colored(new THREE.TubeGeometry(c, 14, 0.0055, 5), hex));
    const e = c.getPoint(1), d = c.getTangent(1);
    const tip = new THREE.CylinderGeometry(0.0025, 0.0025, 0.03, 4).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d)).translate(...e.addScaledVector(d, 0.012).toArray());
    parts.push(colored(tip, 0xc07a3a));
  });
}

/**
 * createSignage(level, { low, materials }) → { group, update(snapshot, frame), dispose(), state, forceGlitch(kind) }
 * frame = { events, dt, time }; the effect clock advances by frame.dt only.
 */
export function createSignage(level, { low = false, sign = SIGNS[level.id] ?? SIGNS['relay-spillway'] } = {}) {
  // The group sits on the door wall (door tiles built at z = 0 there). The board's pieces are
  // built on a local wall plane (x along the wall, +z out) and baked through `mount`.
  const at = sign.place(level), [bx, by, bz] = at.board.position, wz = at.sign[2];
  const ceiling = level.solids.find((s) => s.id === 'ceiling');
  const mount = new THREE.Object3D();
  mount.name = 'signage.mount';
  mount.position.set(bx, 0, bz - wz);
  mount.rotation.set(0, at.board.rotY, sign.tilt ?? 0); // a broken board hangs askew
  mount.updateMatrix();
  const board = { x: 0, y: by };
  const plate = { x: at.sign[0], y: at.sign[1], w: 3 * TILE + 4 * TILE_GAP, h: TILE + 2 * TILE_GAP };
  const group = new THREE.Group();
  group.name = 'signage';
  group.position.z = wz;
  const disposables = [];
  const add = (obj, name) => { obj.name = name; group.add(obj); return obj; };

  // hardware: housings, frames, screws, brackets, conduit to the overhead duct
  const parts = [], boardParts = [];
  frame(boardParts, board.x, board.y, FACE.w, FACE.h, LIP);
  if (sign.broken) breakFrame(boardParts, board);
  for (const sy of [-1, 1]) for (const sx of [-0.7, 0.7]) {
    if (sign.broken && sx > 0 && sy < 0) continue; // sheared off: see breakFrame
    const y = board.y + sy * (FACE.h / 2 + LIP + 0.06);
    slab(boardParts, board.x + sx, y, 0.16, 0.1, 0, 0.008, FIN.bracket, 0.003);
    for (const dx of [-0.045, 0.045]) screw(boardParts, board.x + sx + dx, y + sy * 0.015, 0.008);
  }
  // conduit runs up to the ceiling
  const cx = board.x + FACE.w / 2 - 0.3, top = board.y + FACE.h / 2 + LIP + 0.01, ductY = at.board.ceiling ?? ceiling.min[1]; // place() may name a lower roof
  slab(boardParts, cx, top + 0.06, 0.16, 0.12, 0, 0.034, FIN.housing, 0.006);
  screw(boardParts, cx, top + 0.06, 0.034);
  boardParts.push(colored(new THREE.CylinderGeometry(0.017, 0.017, ductY - top - 0.12, 12).translate(cx, (top + 0.12 + ductY) / 2, 0.019), FIN.conduit));
  for (let y = top + 0.5; y < ductY - 0.1; y += 0.55) slab(boardParts, cx, y, 0.06, 0.025, 0, 0.038, FIN.bracket, 0.003);
  for (const g of boardParts) parts.push(g.applyMatrix4(mount.matrix));
  slab(parts, plate.x, plate.y, plate.w + 0.04, plate.h + 0.04, 0, 0.012, FIN.housing, 0.005);
  for (let k = 0; k < 3; k++) {
    const tx = plate.x + (k - 1) * (TILE + TILE_GAP);
    for (const s of [-1, 1]) {
      slab(parts, tx, plate.y + s * (TILE / 2 + 0.008), TILE + 0.032, 0.016, 0.01, 0.03, FIN.lip, 0.004);
      slab(parts, tx + s * (TILE / 2 + 0.008), plate.y, 0.016, TILE, 0.01, 0.03, FIN.lip, 0.004);
    }
  }
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) screw(parts, plate.x + a * (plate.w / 2 - 0.004), plate.y + b * (plate.h / 2 - 0.004), 0.012);
  const hardwareGeo = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  const hardwareMat = new THREE.MeshStandardMaterial({ name: 'signage.hardware', vertexColors: true, metalness: 0.85, roughness: 0.36 });
  const hardware = add(new THREE.Mesh(hardwareGeo, hardwareMat), 'signage.hardware');
  hardware.castShadow = hardware.receiveShadow = true;
  disposables.push(hardwareGeo, hardwareMat);

  // textures
  const browser = typeof document !== 'undefined';
  const film = browser ? new THREE.CanvasTexture(drawFilm(sign)) : new THREE.DataTexture(new Uint8Array([240, 244, 247, 255]), 1, 1);
  film.colorSpace = THREE.SRGBColorSpace;
  film.anisotropy = 8;
  film.needsUpdate = true;
  const led = ledData(sign);
  const ledTex = new THREE.DataTexture(led.data, LED_W, LED_H, THREE.RedFormat, THREE.UnsignedByteType);
  ledTex.needsUpdate = true;
  disposables.push(film, ledTex);
  const shatter = sign.broken ? shatterLayout({ w: FACE.w, h: FACE.h }) : null;
  let damage = null;
  if (shatter) {
    damage = browser ? new THREE.CanvasTexture(drawDamage(shatter, FACE.w, FACE.h)) : new THREE.DataTexture(new Uint8Array(4), 1, 1);
    damage.anisotropy = 8;
    damage.needsUpdate = true;
    disposables.push(damage);
  }

  // board face
  const fu = {
    ...(sign.broken ? { uDmg: { value: damage }, uHit: { value: new THREE.Vector2(...shatter.hit) } } : {}),
    uMap: { value: film }, uLed: { value: ledTex }, uTime: { value: 0 }, uBright: { value: 1 }, uSeed: { value: 0 },
    uTicker: { value: 0 }, uTickLen: { value: led.tickerLen }, uStep: { value: 1 }, uMix: { value: 1 }, uFaceU: { value: FACE_U },
    uGlitch: { value: new THREE.Vector4() }, uObj: { value: new THREE.Vector2() }, uPicto: { value: new THREE.Vector2() }, uDist: { value: new THREE.Vector2(4, 4) },
    uInset: { value: new THREE.Vector4(...LAYOUT.inset) }, uTick: { value: new THREE.Vector4(...LAYOUT.ticker) },
    uFace: { value: new THREE.Vector2(FACE.w, FACE.h) }, uPitch: { value: new THREE.Vector2(PITCH, TICK_PITCH) },
    uTeal: { value: TEAL.clone() }, uAmber: { value: AMBER.clone() },
  };
  const faceMat = new THREE.ShaderMaterial({ name: 'signage.face', uniforms: fu, vertexShader: VERT, fragmentShader: FACE_FRAG, defines: { ...(low ? { LOW: 1 } : {}), ...(sign.broken ? { BROKEN: 1 } : {}) } });
  const faceGeo = new THREE.PlaneGeometry(FACE.w, FACE.h).translate(board.x, board.y, PROUD.face).applyMatrix4(mount.matrix);
  add(new THREE.Mesh(faceGeo, faceMat), 'signage.board');
  disposables.push(faceMat, faceGeo);

  // door tiles
  const tiles = [];
  for (let k = 0; k < 3; k++) {
    const g = new THREE.PlaneGeometry(TILE, TILE).translate(plate.x + (k - 1) * (TILE + TILE_GAP), plate.y, 0.021);
    g.setAttribute('aTile', new THREE.BufferAttribute(new Float32Array(4).fill(k), 1));
    tiles.push(g);
  }
  const doorGeo = mergeGeometries(tiles);
  tiles.forEach((g) => g.dispose());
  const du = {
    uMap: { value: film }, uOpen: { value: 0 }, uBright: { value: 1 },
    uTileU0: { value: TILE_X / ATLAS }, uTileS: { value: TILE_PX / ATLAS }, uTileT: { value: TILE_PX / ATLAS },
    uLocked: { value: AMBER.clone() }, uOpened: { value: TEAL.clone() },
  };
  const doorMat = new THREE.ShaderMaterial({ name: 'signage.door', uniforms: du, vertexShader: VERT, fragmentShader: DOOR_FRAG, defines: { TILES: 1 } });
  add(new THREE.Mesh(doorGeo, doorMat), 'signage.doorSign');
  disposables.push(doorGeo, doorMat);

  // cover glass: shared Relay glass, diffuse reflections to keep the sign legible from the entry
  const glassGeo = mergeGeometries([
    ...(sign.broken ? [] : [new THREE.PlaneGeometry(FACE.w + 0.03, FACE.h + 0.03).translate(board.x, board.y, PROUD.glass).applyMatrix4(mount.matrix)]),
    new THREE.PlaneGeometry(plate.w, plate.h).translate(plate.x, plate.y, 0.026),
  ]);
  const glassMat = createGlassMaterial();
  glassMat.name = 'signage.glass';
  glassMat.opacity = 0.025;
  glassMat.roughness = 0.28;
  glassMat.userData.glass.specBoost.value = 0.035;
  glassMat.color.set(0x9fb8c4);
  glassMat.side = THREE.FrontSide;
  const glass = add(new THREE.Mesh(glassGeo, glassMat), 'signage.glass');
  glass.renderOrder = GLASS_RENDER_ORDER;
  disposables.push(glassGeo, glassMat);

  // broken: the cover glass is starred into shards (one draw, with the glass fallen on the floor)
  if (sign.broken) {
    const toPlane = (fx, fy) => [board.x - FACE.w / 2 + fx, board.y + FACE.h / 2 - fy];
    const level0 = new THREE.Matrix4().makeRotationY(at.board.rotY).setPosition(bx, 0, bz - wz); // the mount without its tilt
    const [hx] = toPlane(shatter.hit[0], 0);
    const shardGeo = mergeGeometries([
      shardGeometry(shatter, { toPlane, z: PROUD.glass + 0.001 }).applyMatrix4(mount.matrix),
      debrisGeometry((u, v) => new THREE.Vector3(hx - 0.5 + 1.1 * u, 0, 0.06 + 0.7 * v * v).applyMatrix4(level0), 18),
    ]);
    const shardMat = createGlassMaterial();
    shardMat.name = 'signage.shards';
    shardMat.opacity = 0.05;
    shardMat.roughness = 0.08;
    shardMat.color.set(0xb8d0da);
    shardMat.userData.glass.specBoost.value = 0.9;
    shardMat.userData.glass.fresnelAlpha.value = 0.45;
    const shards = add(new THREE.Mesh(shardGeo, shardMat), 'signage.shards');
    shards.renderOrder = GLASS_RENDER_ORDER;
    disposables.push(shardGeo, shardMat);
  }

  // halo + light (skipped on low)
  let haloMat = null, light = null;
  if (!low) {
    const quad = (x, y, hw, hh, pad, kind) => {
      const g = new THREE.PlaneGeometry(2 * (hw + pad), 2 * (hh + pad)).translate(x, y, 0.006);
      const n = g.attributes.position.count;
      g.setAttribute('aRect', new THREE.BufferAttribute(new Float32Array(n * 4).map((_, i) => [x, y, hw, hh][i % 4]), 4));
      g.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(n).fill(kind), 1));
      g.setAttribute('aPlane', new THREE.BufferAttribute(new Float32Array(n * 2).map((_, i) => g.attributes.position.array[(i >> 1) * 3 + (i & 1)]), 2));
      return g;
    };
    const haloGeo = mergeGeometries([
      quad(board.x, board.y, FACE.w / 2 + LIP, FACE.h / 2 + LIP, 1.2, 0).applyMatrix4(mount.matrix),
      quad(plate.x, plate.y, plate.w / 2, plate.h / 2, 0.42, 1),
    ]);
    haloMat = new THREE.ShaderMaterial({
      name: 'signage.halo', vertexShader: HALO_VERT, fragmentShader: HALO_FRAG,
      uniforms: { uBright: { value: 1 }, uDoorBright: { value: 1 }, uColor: { value: new THREE.Color(0.8, 0.93, 1.0) }, uDoorColor: { value: AMBER.clone() } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
    });
    add(new THREE.Mesh(haloGeo, haloMat), 'signage.halo').renderOrder = GLASS_RENDER_ORDER;
    disposables.push(haloGeo, haloMat);
    if (!sign.broken) {
      light = add(new THREE.PointLight(0xe4f1ff, LIGHT, 10, 2), 'signage.light');
      light.position.set(board.x, board.y - 0.5, 1.6);
      mount.add(light);
    }
  }

  // sparks at the conduit junction on a blackout
  const N = 28, sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3).map((_, i) => [cx, top + 0.02, 0.04][i % 3]), 3));
  let a = 9;
  const rnd = () => ((a = (a * 16807) % 2147483647) / 2147483647);
  sparkGeo.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(N * 3).map(rnd), 3));
  sparkGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, top - 0.5, 0.5), 2.5);
  const sparkMat = new THREE.ShaderMaterial({
    name: 'signage.sparks', vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG, uniforms: { uAge: { value: 9 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const sparks = add(new THREE.Points(sparkGeo, sparkMat), 'signage.sparks');
  sparks.visible = false;
  mount.add(sparks);
  group.add(mount);
  sparks.renderOrder = GLASS_RENDER_ORDER;
  disposables.push(sparkGeo, sparkMat);

  // ---------- per-frame ----------
  const schedule = sign.broken ? glitchSchedule(0xb40c, 96, 0.45) : glitchSchedule();
  const g = { active: false, kind: -1, phase: 0, age: Infinity, seed: 0 };
  // calm: no scheduled glitches (forced ones still play); the story lets the board go late in a run
  const state = { clock: 0, ticker: 0, objective: -1, from: 0, mix: 1, bright: 1, open: 0, glitch: g, calm: !!sign.calm };
  let forced = -1, forcedAt = 0;

  function update(snapshot, frame) {
    const dt = Math.max(frame?.dt || 0, 0);
    state.clock += dt;
    const t = state.clock;
    if (state.calm) { g.active = false; g.kind = -1; g.age = Infinity; g.phase = 0; g.seed = 0; }
    else glitchAt(schedule, t, g);
    if (forced >= 0) {
      const age = t - forcedAt, dur = forced === GLITCH.blackout ? 0.5 : 0.25;
      if (age < 1.2) { g.kind = forced; g.age = age; g.active = age < dur; g.phase = Math.min(age / dur, 1); g.seed = 42; } else forced = -1;
    }
    const b = backlight(g, t);
    state.bright = b;

    const obj = sign.objectiveFor(snapshot);
    if (state.objective < 0) { state.objective = state.from = obj; state.mix = 1; }
    else if (obj !== state.objective) { state.from = state.mix < 0.5 ? state.from : state.objective; state.objective = obj; state.mix = 0; }
    state.mix = Math.min(1, state.mix + dt / 0.7);
    state.ticker = (state.ticker + dt * TICKER_SPEED) % led.tickerLen;
    state.open = Math.min(1, Math.max(0, state.open + (snapshot?.powered ? dt : -dt) / 0.6));

    const on = g.active ? 1 : 0;
    fu.uTime.value = t;
    fu.uBright.value = b;
    fu.uSeed.value = g.seed;
    fu.uGlitch.value.set(g.kind === GLITCH.roll ? on : 0, (g.kind === GLITCH.tear || g.kind === GLITCH.roll ? on : 0) || Math.max(0, 1 - state.mix * 3), // glitch-in
      g.kind === GLITCH.tear ? on : 0, g.phase);
    fu.uObj.value.set(state.from, state.objective);
    fu.uPicto.value.set(sign.picto[state.from], sign.picto[state.objective]);
    fu.uDist.value.set(sign.distant[state.from].length, sign.distant[state.objective].length);
    fu.uMix.value = state.mix;
    fu.uStep.value = sign.steps[state.objective];
    fu.uTicker.value = state.ticker;
    du.uOpen.value = state.open;
    du.uBright.value = 0.8 + 0.2 * b; // the door sign shares the circuit but rides it out
    if (haloMat) {
      haloMat.uniforms.uBright.value = b;
      haloMat.uniforms.uDoorBright.value = du.uBright.value;
      haloMat.uniforms.uDoorColor.value.lerpColors(AMBER, TEAL, state.open);
    }
    if (light) light.intensity = LIGHT * b;
    sparks.visible = g.kind === GLITCH.blackout && g.age < 1.2;
    sparkMat.uniforms.uAge.value = g.age - 0.2; // sparks fly when the tube strikes
  }

  return {
    group,
    state,
    update,
    forceGlitch(kind) { forced = kind; forcedAt = state.clock; },
    dispose() {
      group.parent?.remove(group);
      for (const d of disposables) d.dispose();
      light?.dispose();
    },
  };
}
