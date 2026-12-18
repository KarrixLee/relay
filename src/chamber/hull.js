import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { boxUV } from './index.js';
import { defaultLoader } from './materials.js';
import { createGlassMaterial, GLASS_RENDER_ORDER } from './glass.js';
import { floorFace, glassPartition, fittings, flickerLevel } from './labKit.js';

// Breach's hull (src/level2.js): the room's own surfaces as a bombed spaceship.
// Riveted plate panels on a service cavity, ring frames and stringers, soot and heat staining that
// radiate from level.blast (a shader on every hull material), buckled and missing panels, a
// layered torn cut (skin, gold-foil insulation, frames, outer skin, curled petals, hot edges) for
// every entry of level.breaches, a cracked and bent east window holding glass, and floor debris.
// Render only: every solid stays collision. Sources and licences: docs/breach-assets-hull.md.

const DIR = 'assets/relay/breach/hull/';
const TAU = Math.PI * 2;
const PANEL = 0.025; // panel plate, flush with the collision face
const CAV = 0.3; // service cavity behind the panels (walls are 0.5 m solids)
const SEAM = 0.016;
const SKIN = 0.42; // outer skin starts here (hull 0.5 m)
const TOP = 0.08; // deck top plate
const CRAWL = 1.4; // how far the crawlspace under each deck lies open at the pit
const KICK = 0.4;
const RINGS = [-17, -2.6, 7]; // ring frames (wall ribs + ceiling beams): clear of hosts, beam lines and tubes
const STRINGERS = [-7.5, -2.5, 2.5, 7.5];
const HOT = new THREE.Color(1.0, 0.36, 0.06);
const WIRE_COLORS = [0x8a1a14, 0xc8a018, 0x15171a, 0x1a3c8a, 0x9aa0a6, 0x1f6a2a].map((c) => new THREE.Color(c));

// role → material spec: maps (paths under DIR or the chamber's own maps), tile = metres per repeat
const T = (name, ...slots) => Object.fromEntries(slots.map((s) => [s, `${DIR}${name}_${{ map: 'baseColor', normalMap: 'normal', roughnessMap: 'roughness', metalnessMap: 'metalness' }[s]}.jpg`]));
export const HULL_TEXTURES = {
  plate: T('metalplates001', 'map', 'normalMap', 'roughnessMap', 'metalnessMap'),
  burn: `${DIR}metalplates013_baseColor.jpg`,
  foil: T('foil002', 'map', 'normalMap', 'roughnessMap'),
  hazard: T('paintedmetal016', 'map', 'normalMap', 'roughnessMap'),
};
export const HULL_TILE = { plate: 3, frame: 2, deck: 0.5, foil: 1.2, hazard: 1.5, crack: 1, glow: 1, wire: 1, seam: 1 };

export const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const seedOf = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 2147483646, 7) + 1;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const box = (min, max) => new THREE.BoxGeometry(...min.map((v, k) => max[k] - v)).translate(...min.map((v, k) => (v + max[k]) / 2));
const V = (a) => new THREE.Vector3(...a);

// Shape in (u, v) = axes (n+1, n+2), extruded along axis n from `offset` by `depth`.
// Cyclic axes keep the winding, so front faces stay front faces.
export function slab(shape, n, offset, depth) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
  const u = (n + 1) % 3, v = (n + 2) % 3;
  for (const name of ['position', 'normal']) {
    const a = g.attributes[name];
    for (let i = 0; i < a.count; i++) {
      const w = [0, 0, 0];
      w[u] = a.getX(i); w[v] = a.getY(i); w[n] = a.getZ(i) + (name === 'position' ? offset : 0);
      a.setXYZ(i, ...w);
    }
  }
  return g;
}

// (S+1) x (T+1) vertex grid from fn(s, t) → [x, y, z]; facing (optional) picks the front side.
function gridGeo(S, Tn, fn, facing) {
  const pos = [], idx = [];
  for (let j = 0; j <= Tn; j++) for (let i = 0; i <= S; i++) pos.push(...fn(i / S, j / Tn));
  for (let j = 0; j < Tn; j++) {
    for (let i = 0; i < S; i++) {
      const a = j * (S + 1) + i, b = a + 1, c = a + S + 1, d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
  }
  if (facing) { // flip if the middle face looks the wrong way
    const k = 6 * Math.floor(idx.length / 12), p = (i) => V(pos.slice(idx[k + i] * 3, idx[k + i] * 3 + 3));
    const n = p(1).sub(p(0)).cross(p(2).sub(p(0)));
    if (n.dot(V(facing)) < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const paint = (g, colorAt) => { // per-vertex colour from position
  const p = g.attributes.position, c = new Float32Array(p.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) colorAt(v.fromBufferAttribute(p, i), i).toArray(c, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
};

// ---------- room surfaces ----------
// Each surface is a plane n = face; out points into the hull; (h, y) are its in-plane axes H, Y
// (y is world up on walls, x on the ceiling).
// The hall these surfaces line is level.hall (its inner faces); useHall() derives them from the
// level's solids before every build: walls and ceiling on the hall's faces, the floor under each
// wall from the decks, and the face of any raised deck (Breach's ledge).
let HALL = { min: [-10, -3, -20], max: [10, 10, 12] }, CUT = null, DECKS = [], SURFACES = [];
// level.hall.cut: a block standing in the hall's west side from floor to ceiling (Breach's lab
// block, which makes the hall an L): the hull lines its east and north faces as walls too.
const inCut = (x, z, pad = 0) => !!CUT && x > CUT.min[0] - pad && x < CUT.max[0] + pad && z > CUT.min[2] - pad && z < CUT.max[2] + pad;
const westAt = (z) => (CUT && z > CUT.min[2] && z < CUT.max[2] ? CUT.max[0] : HALL.min[0]); // x of the west-facing wall at z
// top of the highest hall deck at z (a deck owns (min, max] along z), else the hall floor
const zFloor = (z) => Math.max(HALL.min[1], ...DECKS.filter((d) => z > d.min[2] + 1e-6 && z <= d.max[2] + 1e-6).map((d) => d.max[1]));
function useHall(level) {
  HALL = level.hall ?? HALL;
  CUT = HALL.cut ?? null;
  DECKS = level.solids.filter((s) => s.surface === 'deck' && isRoomSolid(s) && !level.hosts.some((h) => h.solid === s.id));
  const { min: [x0, , z0], max: [x1, y1, z1] } = HALL, low = Math.min(...DECKS.map((d) => d.max[1]));
  SURFACES = [
    { id: 'west', n: 0, face: x0, out: -1, H: 2, Y: 1, h: [z0, z1], floor: zFloor, top: y1 },
    { id: 'east', n: 0, face: x1, out: 1, H: 2, Y: 1, h: [z0, z1], floor: zFloor, top: y1 },
    { id: 'south', n: 2, face: z1, out: 1, H: 0, Y: 1, h: [x0, x1], floor: () => zFloor(z1), top: y1 },
    { id: 'north', n: 2, face: z0, out: -1, H: 0, Y: 1, h: [x0, x1], floor: () => zFloor(z0 + 0.01), top: y1 },
    ...DECKS.filter((d) => d.max[1] > low + 0.5 && d.max[2] < z1).map((d, i) => ({ id: i ? `ledge${i}` : 'ledge', n: 2, face: d.max[2], out: -1, H: 0, Y: 1, h: [d.min[0], d.max[0]], floor: () => zFloor(d.max[2] + 0.01), top: d.max[1] - TOP })),
    { id: 'ceiling', n: 1, face: y1, out: 1, H: 2, Y: 0, h: [z0, z1], floor: () => x0, top: x1 },
  ];
  if (CUT) SURFACES.push(
    { id: 'block.e', n: 0, face: CUT.max[0], out: -1, H: 2, Y: 1, h: [CUT.min[2], CUT.max[2]], floor: zFloor, top: y1 },
    { id: 'block.n', n: 2, face: CUT.min[2], out: 1, H: 0, Y: 1, h: [CUT.min[0], CUT.max[0]], floor: () => zFloor(CUT.min[2] - 0.01), top: y1 },
  );
}
const at = (S, h, y, w) => { const q = [0, 0, 0]; q[S.H] = h; q[S.Y] = y; q[S.n] = S.face + S.out * w; return q; };
const uvOf = (S, h, y) => ((S.n + 1) % 3 === S.H ? [h, y] : [y, h]);
const sbox = (S, h0, h1, y0, y1, w0, w1) => {
  const A = at(S, h0, y0, w0), B = at(S, h1, y1, w1);
  return box(A.map((c, k) => Math.min(c, B[k])), A.map((c, k) => Math.max(c, B[k])));
};
const sslab = (S, shape, w0, w1) => slab(shape, S.n, S.out > 0 ? S.face + w0 : S.face - w1, w1 - w0);
const outV = (S) => { const q = [0, 0, 0]; q[S.n] = S.out; return q; };
const shapeOf = (S, rect, holes = []) => {
  const [h0, h1, y0, y1] = rect;
  const s = new THREE.Shape([[h0, y0], [h1, y0], [h1, y1], [h0, y1]].map(([h, y]) => new THREE.Vector2(...uvOf(S, h, y))));
  for (const hole of holes) s.holes.push(new THREE.Path(hole.map(([h, y]) => new THREE.Vector2(...uvOf(S, h, y)))));
  return s;
};
// solids whose face lies on the surface: the panel grid only covers these
const isRoomSolid = (s) => ['wall', 'deck', 'ceiling'].includes(s.surface) && !s.id.startsWith('vestibule') && !s.kit; // kit solids: labKit.js
const coverOf = (S, level) => level.solids.filter((s) => isRoomSolid(s) && (S.out > 0 ? s.min[S.n] === S.face : s.max[S.n] === S.face))
  .map((s) => [s.min[S.H], s.max[S.H], s.min[S.Y], s.max[S.Y]]);
const inRect = (r, h, y, pad = 0) => h > r[0] - pad && h < r[1] + pad && y > r[2] - pad && y < r[3] + pad;

// Distance from c to the edge of rect along angle a.
function toEdge(r, c, a) {
  const dx = Math.cos(a), dy = Math.sin(a);
  return Math.min(dx > 1e-9 ? (r[1] - c[0]) / dx : dx < -1e-9 ? (r[0] - c[0]) / dx : Infinity,
    dy > 1e-9 ? (r[3] - c[1]) / dy : dy < -1e-9 ? (r[2] - c[1]) / dy : Infinity);
}
// Seeded tear profile: smooth lobes plus a few deep cracks running out into the plate.
function tearProfile(rnd, n) {
  const lobes = [1, 2, 3, 5, 8].map((k) => [k, rnd() * TAU, ((0.4 + rnd()) * 0.12) / Math.sqrt(k)]);
  const cracks = Array.from({ length: 2 + Math.floor(rnd() * 4) }, () => [rnd() * TAU, 0.05 + rnd() * 0.1, 0.1 + rnd() * 0.3]);
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TAU;
    let f = 0.8;
    for (const [k, ph, amp] of lobes) f += amp * Math.sin(k * a + ph);
    for (const [ca, w, d] of cracks) {
      const da = Math.abs((((a - ca + Math.PI) % TAU) + TAU) % TAU - Math.PI);
      f += d * Math.max(0, 1 - da / w) ** 2;
    }
    return f;
  });
}
// Star-shaped (so never self-intersecting) outline around c: radius(a, f, jag) per profile entry,
// jag = this layer's own smooth-ish raggedness in [-1, 1] (sines, not white noise: no sawtooth).
const radial = (c, prof, rnd, radius) => {
  const js = [11, 17, 29, 43].map((k) => [k, rnd() * TAU, 0.5 + rnd()]);
  return prof.map((f, i) => {
    const a = ((i + (rnd() - 0.5) * 0.3) / prof.length) * TAU;
    const jag = js.reduce((sum, [k, ph, amp]) => sum + amp * Math.sin(k * a + ph), 0) / 3 + (rnd() - 0.5) * 0.3;
    const r = radius(a, f, jag);
    return [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r];
  });
};
const pointIn = (poly, h, y) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && h < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

// A torn petal: base on the tear (3D points), first heading `inward` over the hole, then curling
// by `curl` radians towards `out`. Ragged tip, a little twist; double-sided.
function petal(base, inward, out, len, curl, rnd) {
  const S = Math.max(2, base.length - 1), Tn = 6;
  const tip = Array.from({ length: S + 1 }, () => 0.45 + 0.55 * rnd()), twist = (rnd() - 0.5) * 0.8;
  const I = V(inward).normalize(), O = V(out).normalize(), side = new THREE.Vector3().crossVectors(I, O);
  const along = (s) => { const x = s * (base.length - 1), i = Math.min(base.length - 2, Math.floor(x)); return V(base[i]).lerp(V(base[i + 1]), x - i); };
  const k = curl / len;
  return twoSided(gridGeo(S, Tn, (s, t) => {
    const col = Math.round(s * S), L = len * t * lerp(1, tip[col], t ** 2);
    const b = along(0.5 + (s - 0.5) * (1 - 0.55 * t ** 1.3)), phi = k * L;
    const bent = Math.abs(k) > 1e-4, p = b.addScaledVector(I, bent ? Math.sin(phi) / k : L).addScaledVector(O, bent ? (1 - Math.cos(phi)) / k : 0);
    return p.addScaledVector(O, twist * (s - 0.5) * L).addScaledVector(side, 0.05 * Math.sin(t * 5 + col) * t).toArray();
  }));
}

// Thin sheet seen from both sides with single-sided materials (one shader program fewer than DoubleSide).
function twoSided(g) {
  const back = g.clone(), idx = back.index.array;
  for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
  const n = back.attributes.normal.array;
  for (let i = 0; i < n.length; i++) n[i] = -n[i];
  const out = mergeGeometries([g, back]);
  g.dispose(); back.dispose();
  return out;
}

// Glow strip along a polyline: edge vertex hot, far vertex (edge + side[i]) cold unless `band`.
function ribbon(pts, sides, heat, band = false) {
  const pos = [], col = [], idx = [];
  pts.forEach((p, i) => {
    pos.push(...p, ...p.map((c, k) => c + sides[i][k]));
    const c = HOT.clone().multiplyScalar(heat[i]);
    col.push(...c.toArray(), ...(band ? c.clone().multiplyScalar(0.6).toArray() : [0, 0, 0]));
    if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i + 1, 2 * i - 2, 2 * i + 1, 2 * i);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// Heat along an edge: hot runs and cool gaps.
const heatRun = (n, heat, rnd) => { const ph = rnd() * TAU, f = 2 + rnd() * 4; return Array.from({ length: n }, (_, i) => heat * clamp(0.35 + 0.9 * Math.sin((i / n) * TAU * f + ph) + 0.3 * rnd(), 0, 1)); };

// A sagging cable from a to b (dropping `sag`), coloured.
function wire(pts, r, color) {
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(V)), 14, r, 5);
  return paint(g, () => color);
}

// Bend part of a geometry: rotate vertices with `pick(v)` about the axis through pivot.
function bend(g, pivot, axis, angle, pick) {
  const m = new THREE.Matrix4().makeTranslation(...pivot).multiply(new THREE.Matrix4().makeRotationAxis(V(axis).normalize(), angle)).multiply(new THREE.Matrix4().makeTranslation(...pivot.map((c) => -c)));
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); if (pick(v)) { v.applyMatrix4(m); p.setXYZ(i, v.x, v.y, v.z); } }
  g.computeVertexNormals();
  return g;
}
const warp = (g, fn) => { // fn(v) moves a vertex in place
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { fn(v.fromBufferAttribute(p, i)); p.setXYZ(i, v.x, v.y, v.z); }
  g.computeVertexNormals();
  return g;
};

// A breach box clamped to the room's inside faces (breach boxes run out to the hull's outer faces).
export const roomFaces = (b) => ({ min: b.min.map((v, k) => Math.max(v, HALL.min[k])), max: b.max.map((v, k) => Math.min(v, HALL.max[k])) });

// Distance damage: 1 at the blast, 0 at its radius.
const damageAt = (level, q) => clamp(1.15 - V(q).distanceTo(V(level.blast.position)) / level.blast.radius, 0, 1);

// ---------- damage zones: the layered, torn breaches ----------
// Returns {zones: [{S, rect}], build(put)} for the ceiling tears and the east window.
function breachZones(level) {
  const zones = [];
  const roomX = [HALL.min[0], HALL.max[0]], roomZ = [HALL.min[2], HALL.max[2]];
  for (const b of level.breaches ?? []) {
    if (b.kind === 'ceiling') {
      const S = SURFACES.find((s) => s.id === 'ceiling');
      const r = [b.min[2], b.max[2], b.min[0], b.max[0]]; // (h = z, y = x)
      const zone = [Math.max(roomZ[0], r[0] - 0.7), Math.min(roomZ[1], r[1] + 0.7), Math.max(roomX[0], r[2] - 0.7), Math.min(roomX[1], r[3] + 0.7)];
      zones.push({ b, S, rect: zone, hole: r, kind: 'ceiling' });
    } else if (b.kind === 'window') {
      const S = SURFACES.find((s) => s.id === 'east');
      const r = [b.min[2], b.max[2], b.min[1], b.max[1]];
      zones.push({ b, S, rect: [Math.max(-14, r[0] - 0.55), r[1] + 1.5, r[2] - 0.6, r[3] + 0.8], hole: r, kind: 'window' }); // wider towards the blast
    } else if (b.kind === 'corner') { // top north-east corner: one zone per face, C = the shared corner in face (h, y)
      const { min: [x0, y0, z0], max: [x1, y1, z1] } = roomFaces(b), M = 0.7;
      for (const [id, C, sA, RA, sB, RB] of [['east', [z0, y1], 1, z1 - z0, -1, y1 - y0], ['north', [x1, y1], -1, x1 - x0, -1, y1 - y0], ['ceiling', [z0, x1], 1, z1 - z0, -1, x1 - x0]]) {
        const S = SURFACES.find((s) => s.id === id), hA = [C[0], C[0] + sA * (RA + M)], yB = [C[1], C[1] + sB * (RB + M)];
        zones.push({ b, S, rect: [Math.min(...hA), Math.max(...hA), Math.min(...yB), Math.max(...yB)], C, sA, RA, sB, RB, kind: 'corner' });
      }
    }
  }
  return zones;
}

// Ceiling tear: inner skin, foil, frames, outer skin, petals, glow, wires. Returns the outer outline.
function ceilingTear(z, level, put) {
  const { S, rect, hole } = z, rnd = rng(seedOf(z.b.id)), N = 80;
  const heat = clamp(1.25 - V([(hole[2] + hole[3]) / 2, 10, (hole[0] + hole[1]) / 2]).distanceTo(V(level.blast.position)) / 14, 0.15, 1);
  const c = [lerp(hole[0], hole[1], 0.4 + 0.2 * rnd()), lerp(hole[2], hole[3], 0.4 + 0.2 * rnd())];
  const prof = tearProfile(rnd, N), big = [hole[0] - 0.25, hole[1] + 0.25, hole[2] - 0.25, hole[3] + 0.25];
  const layer = (scale, jag) => radial(c, prof, rnd, (a, f, j) => clamp(toEdge(big, c, a) * (f * scale + j * jag), 0.2, toEdge(rect, c, a) * 0.95));
  const inner = layer(1.0, 0.07), foil = layer(0.86, 0.3), frameCut = layer(0.84, 0.03), outer = layer(0.74, 0.06);
  const P = (h, y, w) => at(S, h, y, w), O = outV(S);
  put('plate', sslab(S, shapeOf(S, rect, [inner]), 0, PANEL));
  put('foil', sslab(S, shapeOf(S, rect, [foil]), 0.1, 0.28));
  // frames in the hull thickness, across the hole, cut and bent up
  for (let y = rect[2] + 0.45 + rnd() * 0.3; y < rect[3] - 0.3; y += 0.9 + rnd() * 0.4) {
    let enter = null, exit = null;
    for (let h = rect[0]; h <= rect[1]; h += 0.04) if (pointIn(frameCut, h, y)) { enter ??= h; exit = h; }
    const pieces = enter == null ? [[rect[0], rect[1]]] : [[rect[0], enter - rnd() * 0.15], [exit + rnd() * 0.15, rect[1]]];
    for (const [h0, h1] of pieces) {
      if (h1 - h0 < 0.1) continue;
      const g = sbox(S, h0, h1, y - 0.03, y + 0.03, PANEL, SKIN), cut = h0 === rect[0] ? h1 : h0, dirn = h0 === rect[0] ? 1 : -1;
      if (enter != null) { // the end 0.35 m bends out of the room
        const pv = P(cut - dirn * 0.35, y, SKIN), ax = [0, 0, 0]; ax[S.Y] = 1;
        bend(g, pv, ax, -dirn * S.out * (0.4 + rnd() * 0.6) * (S.H === 2 ? 1 : -1), (v) => (v.getComponent(S.H) - (cut - dirn * 0.35)) * dirn > 0);
      }
      put('frame', g);
    }
  }
  // petals: outer skin curls far out, inner skin and foil curl a little
  const petals = (poly, w, lenR, curlR, role, every) => {
    for (let i = 0; i < poly.length;) {
      const k = 3 + Math.floor(rnd() * 4);
      if (rnd() < every) {
        const base = Array.from({ length: k + 1 }, (_, j) => P(...poly[(i + j) % poly.length], w));
        const mid = poly[(i + (k >> 1)) % poly.length], A = P(...c, 0), B = P(...mid, 0);
        const r = Math.hypot(c[0] - mid[0], c[1] - mid[1]);
        put(role, petal(base, A.map((v, kk) => v - B[kk]), O, Math.min(lerp(...lenR, rnd()), r * 0.7), lerp(...curlR, rnd()), rnd));
      }
      i += k + Math.floor(rnd() * 2);
    }
  };
  petals(outer, 0.46, [0.3, 1.2], [2.0, 3.4], 'plate', 0.7);
  petals(inner, 0.012, [0.1, 0.3], [1.4, 2.4], 'plate', 0.35);
  petals(foil, 0.2, [0.15, 0.5], [0.5, 2.2], 'foil', 0.5);
  // hot edges: on the room face around the inner tear, and a band on the outer skin's cut
  const ring = (poly) => [...poly, poly[0]];
  const hIn = heatRun(N + 1, heat, rnd), hOut = heatRun(N + 1, heat, rnd);
  put('glow', ribbon(ring(inner).map(([h, y]) => P(h, y, -0.003)), ring(inner).map(([h, y], i) => {
    const d = Math.hypot(h - c[0], y - c[1]), wdt = 0.05 + 0.12 * hIn[i];
    return P(c[0] + ((h - c[0]) / d) * (d + wdt), c[1] + ((y - c[1]) / d) * (d + wdt), -0.003).map((v, k) => v - P(h, y, -0.003)[k]);
  }), hIn));
  const shrink = (h, y, w) => { const d = Math.hypot(h - c[0], y - c[1]); return P(c[0] + ((h - c[0]) / d) * (d - 0.004), c[1] + ((y - c[1]) / d) * (d - 0.004), w); };
  put('glow', ribbon(ring(outer).map(([h, y]) => shrink(h, y, SKIN - 0.01)), ring(outer).map(() => O.map((v) => v * 0.1)), hOut, true));
  // loose cables hanging into the room from the cavity
  for (let i = 0; i < 4; i++) {
    const [h, y] = foil[Math.floor(rnd() * N)], drop = 0.6 + rnd() * 1.6;
    const a = P(h, y, 0.18), sway = [rnd() - 0.5, rnd() - 0.5];
    const pts = [a, P(h + sway[0] * 0.3, y + sway[1] * 0.3, -drop * 0.4), P(h + sway[0] * 0.6, y + sway[1] * 0.6, -drop)];
    put('wire', wire(pts, 0.01 + rnd() * 0.012, WIRE_COLORS[Math.floor(rnd() * WIRE_COLORS.length)]));
  }
  return outer;
}

// Rect (h, y) with the corner nearest C cut away along arc (arc[0] on the edge through C along h,
// arc[last] on the edge along y), as a Shape for sslab. holes: inner outlines.
function notchShape(S, rect, arc, C, holes = []) {
  const [h0, h1, y0, y1] = rect, R = [[h0, y0], [h1, y0], [h1, y1], [h0, y1]];
  const k = R.reduce((best, q, i) => (Math.hypot(q[0] - C[0], q[1] - C[1]) < Math.hypot(R[best][0] - C[0], R[best][1] - C[1]) ? i : best), 0);
  const sameH = [3, 2, 1, 0][k], d = (sameH - k + 4) % 4 === 1 ? 1 : 3;
  const pts = [[arc[0][0], R[k][1]], ...arc, [R[k][0], arc.at(-1)[1]], ...[0, 1, 2].map((i) => R[(sameH + i * d) % 4])];
  const out = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 1e-4);
  const shape = new THREE.Shape(out.map(([h, y]) => new THREE.Vector2(...uvOf(S, h, y))));
  for (const hole of holes) shape.holes.push(new THREE.Path(hole.map(([h, y]) => new THREE.Vector2(...uvOf(S, h, y)))));
  return shape;
}

// Blown-out corner, one face of it: the same layers as a ceiling tear (inner skin, foil, frames,
// outer skin, petals, hot edges, cables) but cut along a ragged quarter-ellipse from the corner,
// so the three faces meet on the shared edges. Returns { S, outer, C } (outer: the skin's cut).
function cornerTear(z, level, put) {
  const { S, rect, C, sA, RA, sB, RB } = z, rnd = rng(seedOf(`corner.${S.id}`)), N = 56;
  const P = (h, y, w) => at(S, h, y, w), O = outV(S), heat = 0.75;
  const lobes = [2, 3, 5, 8, 13].map((k) => [k, rnd() * TAU, (0.05 + rnd() * 0.09) / Math.sqrt(k)]);
  const cracks = Array.from({ length: 3 }, () => [0.15 + rnd() * 1.25, 0.04 + rnd() * 0.08, 0.08 + rnd() * 0.18]);
  // ragged radius factor along the arc; zero at both ends, so neighbouring faces line up
  const arc = (scale, jag) => {
    const js = [17, 29, 41].map((k) => [k, rnd() * TAU, 0.5 + rnd()]);
    return Array.from({ length: N + 1 }, (_, i) => {
      const a = (i / N) * (Math.PI / 2), taper = Math.sin(2 * a) ** 0.6;
      let f = lobes.reduce((sum, [k, ph, amp]) => sum + amp * Math.sin(k * a * 2 + ph), 0);
      for (const [ca, w, dd] of cracks) f += dd * Math.max(0, 1 - Math.abs(a - ca) / w) ** 2;
      f += (js.reduce((sum, [k, ph, amp]) => sum + amp * Math.sin(k * a + ph), 0) / 3) * jag;
      const r = clamp(scale * (1 + taper * f), 0.5 * scale, 1.13);
      return [C[0] + sA * RA * r * Math.cos(a), C[1] + sB * RB * r * Math.sin(a)];
    });
  };
  const inner = arc(1, 0.08), foil = arc(0.88, 0.3), frameCut = arc(0.85, 0.03), outer = arc(0.78, 0.06);
  const hole = (a) => [...a, C];
  put('plate', sslab(S, notchShape(S, rect, inner, C), 0, PANEL));
  put('foil', sslab(S, notchShape(S, rect, foil, C), 0.1, 0.28));
  // frames in the hull thickness across the cut, their torn ends bent out into space
  const ax = [0, 0, 0]; ax[S.Y] = 1;
  for (let y = rect[2] + 0.45 + rnd() * 0.3; y < rect[3] - 0.3; y += 0.8 + rnd() * 0.4) {
    let enter = null, exit = null;
    for (let h = rect[0]; h <= rect[1]; h += 0.04) if (pointIn(hole(frameCut), h, y)) { enter ??= h; exit = h; }
    if (enter == null) continue;
    for (const [h0, h1] of [[rect[0], enter - rnd() * 0.15], [exit + rnd() * 0.15, rect[1]]]) {
      if (h1 - h0 < 0.3) continue;
      const g = sbox(S, h0, h1, y - 0.03, y + 0.03, PANEL, SKIN), cut = h0 === rect[0] ? h1 : h0, dirn = h0 === rect[0] ? 1 : -1;
      const pv = P(cut - dirn * 0.35, y, SKIN), pick = (v) => (v.getComponent(S.H) - (cut - dirn * 0.35)) * dirn > 0;
      const tip = V(P(cut, y, SKIN)), ang = 0.4 + rnd() * 0.6, probe = tip.clone().sub(V(pv)).applyAxisAngle(V(ax), ang).add(V(pv));
      bend(g, pv, ax, (probe.getComponent(S.n) - S.face) * S.out > SKIN ? ang : -ang, pick); // whichever way is out of the hull
      put('frame', g);
    }
  }
  // petals: inward = towards the corner (over the hole)
  const petals = (poly, w, lenR, curlR, role, every) => {
    for (let i = 1; i < poly.length - 2;) {
      const k = 3 + Math.floor(rnd() * 3);
      if (rnd() < every && i + k < poly.length) {
        const base = poly.slice(i, i + k + 1).map((q) => P(...q, w));
        const mid = poly[i + (k >> 1)], A = P(...C, 0), B = P(...mid, 0);
        put(role, petal(base, A.map((v, kk) => v - B[kk]), O, Math.min(lerp(...lenR, rnd()), Math.hypot(C[0] - mid[0], C[1] - mid[1]) * 0.6), lerp(...curlR, rnd()), rnd));
      }
      i += k + Math.floor(rnd() * 2);
    }
  };
  petals(outer, 0.46, [0.4, 1.4], [1.8, 3.2], 'plate', 0.75);
  // big sheets of the room-side plating torn loose and bent in, the way the blast came (only
  // well over head height: nothing enters the ledge's walkable air)
  for (let i = 3; i < N - 6;) {
    const k = 4 + Math.floor(rnd() * 3), base = inner.slice(i, i + k + 1).map((q) => P(...q, 0.012));
    if (rnd() < 0.45 && base.every((b) => b[1] > 6)) {
      const mid = inner[i + (k >> 1)], A = P(...C, 0), B = P(...mid, 0);
      put('plate', petal(base, A.map((v, kk) => v - B[kk]), O.map((v) => -v), Math.min(1.1 + rnd() * 1.1, Math.hypot(C[0] - mid[0], C[1] - mid[1]) * 0.7), 0.5 + rnd() * 0.9, rnd));
    }
    i += k + 2 + Math.floor(rnd() * 3);
  }
  petals(inner, 0.012, [0.1, 0.3], [1.4, 2.4], 'plate', 0.4);
  petals(foil, 0.2, [0.15, 0.6], [0.5, 2.2], 'foil', 0.55);
  // hot edges on the room face (widening away from the corner) and a band on the skin's cut
  const away = (h, y, wdt, w) => { const d = Math.hypot(h - C[0], y - C[1]); return P(C[0] + ((h - C[0]) / d) * (d + wdt), C[1] + ((y - C[1]) / d) * (d + wdt), w); };
  const hIn = heatRun(N + 1, heat, rnd), hOut = heatRun(N + 1, heat, rnd);
  put('glow', ribbon(inner.map(([h, y]) => P(h, y, -0.003)), inner.map(([h, y], i) => away(h, y, 0.05 + 0.14 * hIn[i], -0.003).map((v, k) => v - P(h, y, -0.003)[k])), hIn));
  const wOut = S.id === 'ceiling' ? SKIN - 0.01 : CAV + 0.02;
  put('glow', ribbon(outer.map(([h, y]) => away(h, y, -0.004, wOut)), outer.map(() => O.map((v) => v * 0.1)), hOut, true));
  // cables torn loose from the cavity: hanging into the room off the ceiling, down the walls
  for (let i = 0; i < 4; i++) {
    const [h, y] = foil[4 + Math.floor(rnd() * (N - 8))], col = WIRE_COLORS[Math.floor(rnd() * WIRE_COLORS.length)], r = 0.01 + rnd() * 0.012;
    if (S.id === 'ceiling') {
      const drop = 0.6 + rnd() * 1.4, sway = [rnd() - 0.5, rnd() - 0.5];
      put('wire', wire([P(h, y, 0.18), P(h + sway[0] * 0.3, y + sway[1] * 0.3, -drop * 0.4), P(h + sway[0] * 0.6, y + sway[1] * 0.6, -drop)], r, col));
    } else {
      const drop = Math.min(y - 4.8, 0.6 + rnd() * 1.6), dx = rnd() - 0.5;
      if (drop > 0.3) put('wire', wire([P(h, y, 0.18), P(h + dx * 0.3, y - drop * 0.5, -0.05), P(h + dx * 0.6, y - drop, -0.03)], r, col));
    }
  }
  return { S, outer, C };
}

// ExtrudeGeometry → [caps, sides] (its groups 0 and 1), so the glass edges can get their own look.
function splitGroups(g) {
  const out = g.groups.slice(0, 2).map(({ start, count }) => {
    const part = new THREE.BufferGeometry();
    for (const k of ['position', 'normal']) part.setAttribute(k, new THREE.BufferAttribute(g.attributes[k].array.slice(start * 3, (start + count) * 3), 3));
    return part;
  });
  g.dispose();
  return out;
}

// East window: torn surround, cracked and bent frame, glass in the frame and on the deck.
function windowBreak(z, level, put, glass) {
  const { S, rect, hole } = z, rnd = rng(seedOf(z.b.id)), N = 72;
  const P = (h, y, w) => at(S, h, y, w), O = outV(S);
  const c = [(hole[0] + hole[1]) / 2, (hole[2] + hole[3]) / 2];
  const prof = tearProfile(rnd, N);
  const toBlast = Math.sign(level.blast.position[2] - c[0]); // the side facing the blast tore back furthest
  const torn = (scale, jag) => radial(c, prof, rnd, (a, f, j) => Math.min(toEdge(hole, c, a) + Math.max(0.06, ((f - 0.5) * scale + j * jag) * (1 + 1.6 * Math.max(0, Math.cos(a) * toBlast) ** 2)), toEdge(rect, c, a) - 0.04));
  const inner = torn(2.4, 0.25), foil = torn(1.6, 0.45);
  put('plate', sslab(S, shapeOf(S, rect, [inner]), 0, PANEL));
  put('foil', sslab(S, shapeOf(S, rect, [foil]), 0.12, 0.26));
  // studs behind the torn skin, either side of the frame
  for (const h of [hole[0] - 0.3, hole[1] + 0.3]) put('frame', sbox(S, h - 0.04, h + 0.04, rect[2], rect[3], PANEL, CAV));
  for (const y of [hole[2] - 0.35, hole[3] + 0.4]) put('frame', sbox(S, rect[0], rect[1], y - 0.04, y + 0.04, PANEL, CAV));
  for (let i = 0; i < 5; i++) { // cables torn loose in the cavity round the frame
    const side = i % 2 ? hole[1] + 0.15 + rnd() * 0.3 : hole[0] - 0.15 - rnd() * 0.3, top = lerp(hole[2] + 1, rect[3] - 0.1, rnd());
    put('wire', wire([P(side, top, 0.2), P(side + (rnd() - 0.5) * 0.4, top - 0.8 - rnd(), 0.12), P(side + (rnd() - 0.5) * 0.6, Math.max(rect[2] + 0.1, top - 2 - rnd() * 2), 0.06)], 0.012 + rnd() * 0.012, WIRE_COLORS[Math.floor(rnd() * WIRE_COLORS.length)]));
  }
  // frame: four members through the wall, a lip on the room face; cracked and bent
  const FW = 0.16, [h0, h1, y0, y1] = hole;
  const member = (a0, a1, b0, b1, w0, w1, seg = [12, 12]) => {
    const A = at(S, a0, b0, w0), B = at(S, a1, b1, w1);
    const size = A.map((v, k) => Math.abs(B[k] - v)), mid = A.map((v, k) => (v + B[k]) / 2);
    const s3 = [1, 1, 1]; s3[S.H] = seg[0]; s3[S.Y] = seg[1];
    return new THREE.BoxGeometry(...size, ...s3).translate(...mid);
  };
  const hw = (v) => v.getComponent(S.H), yw = (v) => v.y, ww = (v) => (v.getComponent(S.n) - S.face) * S.out;
  const setW = (v, w) => v.setComponent(S.n, S.face + S.out * w);
  const deform = (v) => {
    const h = hw(v), y = yw(v), s = (h1 > h0 ? clamp((h - h0) / (h1 - h0), 0, 1) : 0);
    if (y > y1 - FW - 0.01) { setW(v, ww(v) + 0.2 * Math.sin(Math.PI * s ** 1.4)); v.y -= 0.16 * Math.sin(Math.PI * s ** 1.4) ** 2; } // header bowed out and sagging
    else if (h > h1 - FW - 0.01 && y > 3.95) { v.setComponent(S.H, h + 0.09 * (6.84 - y) / 2.9); setW(v, ww(v) + 0.12 * (6.84 - y) / 2.9); } // sheared jamb, kicked out
    else if (h > h1 - FW - 0.01) setW(v, ww(v) + 0.07 * ((y - y0) / 2.8) ** 2); // lower jamb bent out
    else if (h < h0 + FW + 0.01) setW(v, ww(v) + 0.05 * Math.sin(Math.PI * (y - y0) / (y1 - y0)));
    else if (y < y0 + FW + 0.01) { const k = Math.max(0, 1 - Math.abs(h - (h0 + 1.3)) / 1.1); setW(v, ww(v) + 0.05 * k); v.y -= 0.035 * k; } // sill kinked at a crack
  };
  const parts = [
    member(h0, h1, y1 - FW, y1, 0.02, 0.5), // header
    member(h0, h0 + 1.28, y0, y0 + FW, 0.02, 0.5), member(h0 + 1.33, h1, y0, y0 + FW, 0.02, 0.5), // sill, cracked
    member(h0, h0 + FW, y0 + FW, y1 - FW, 0.02, 0.5),
    member(h1 - FW, h1, y0 + FW, 3.88, 0.02, 0.5), member(h1 - FW, h1, 3.95, y1 - FW, 0.02, 0.5), // jamb, cracked
    // lip on the room face: 2 cm proud, a hand's width round the opening
    member(h0 - 0.12, h1 + 0.12, y1, y1 + 0.12, -0.02, 0.02), member(h0 - 0.12, h0 + 1.26, y0 - 0.12, y0, -0.02, 0.02), member(h0 + 1.35, h1 + 0.12, y0 - 0.12, y0, -0.02, 0.02),
    member(h0 - 0.12, h0, y0, y1, -0.02, 0.02), member(h1, h1 + 0.12, y0, 3.86, -0.02, 0.02), member(h1, h1 + 0.12, 3.97, y1, -0.02, 0.02),
  ];
  for (const g of parts) put('frame', warp(g, deform));
  // frame dressing: bolts on the lip (a few sheared off), a torn rubber gasket round the glass
  for (const [a0, a1, yy, alongY] of [[h0 - 0.06, h1 + 0.06, y1 + 0.06, false], [h0 - 0.06, h1 + 0.06, y0 - 0.06, false], [y0, y1, h0 - 0.06, true], [y0, y1, h1 + 0.06, true]]) {
    for (let t = a0 + 0.12; t < a1 - 0.08; t += 0.32 + rnd() * 0.06) {
      if (rnd() < 0.18) continue;
      const [h, y] = alongY ? [yy, t] : [t, yy], d = V(P(h, y, -0.024));
      deform(d); // ride the bent frame
      const bolt = new THREE.CylinderGeometry(0.018, 0.018, 0.008, 8); // 2.8 cm proud at most
      put('frame', (S.n === 0 ? bolt.rotateZ(Math.PI / 2) : bolt.rotateX(Math.PI / 2)).translate(d.x, d.y, d.z));
    }
  }
  const O0 = [h0 + FW, h1 - FW, y0 + FW, y1 - FW], gw = 0.272, GT = 0.016; // opening inside the frame, glass plane, thickness
  const gasket = (pts) => put('wire', wire(pts.map(([h, y, w]) => P(h, y, w)), 0.014, new THREE.Color(0x0b0b0c)));
  gasket([[O0[0] + 0.01, O0[3] - 1.9, gw], [O0[0] + 0.01, O0[3] - 0.01, gw], [O0[0] + 1.2, O0[3] - 0.01, gw]]);
  gasket([[O0[1] - 0.01, O0[2] + 0.01, gw], [O0[1] - 0.01, O0[2] + 1.6, gw], [O0[1] - 0.12, O0[2] + 2.1, gw - 0.08], [O0[1] - 0.3, O0[2] + 1.7, gw - 0.12]]); // torn loose
  gasket([[O0[0] + 0.4, O0[2] + 0.01, gw], [O0[0] + 1.6, O0[2] + 0.01, gw]]);
  // glass: what the frame still holds. Two big jagged sheets in the corners (one crazed from an
  // impact but whole), a couple of long slivers and a chip; long runs of empty frame between.
  const at2 = (h, y, w) => P(h, y, w);
  const shard = (pts, { web = null, cracks = [], tilt = 0, hinge = null } = {}) => {
    const shape = new THREE.Shape(pts.map(([h, y]) => new THREE.Vector2(...uvOf(S, h, y))));
    const g = sslab(S, shape, gw - GT / 2, gw + GT / 2);
    const lines = [], cols = [];
    const seg = (p, q, c) => { for (const w of [gw - GT / 2 - 0.0006, gw + GT / 2 + 0.0006]) { lines.push(at2(...p, w), at2(...q, w)); cols.push(c, c); } };
    pts.forEach((p, i) => seg(p, pts[(i + 1) % pts.length], 1)); // bright broken edge
    for (const [p, q] of cracks) seg(p, q, 0.55);
    if (web) { // spiderweb: rays from the impact out to the edge, rings between them
      const [c, rays] = [web, 9 + Math.floor(rnd() * 5)], ends = [];
      for (let i = 0; i < rays; i++) {
        const a = (i / rays) * TAU + (rnd() - 0.5) * 0.4;
        let r = 0.02;
        while (r < 3 && pointIn(pts, c[0] + Math.cos(a) * (r + 0.03), c[1] + Math.sin(a) * (r + 0.03))) r += 0.03;
        const pts2 = [c];
        for (let k = 1; k <= 3; k++) { const rr = (r * k) / 3; pts2.push([c[0] + Math.cos(a + (rnd() - 0.5) * 0.12) * rr, c[1] + Math.sin(a + (rnd() - 0.5) * 0.12) * rr]); }
        for (let k = 0; k < 3; k++) seg(pts2[k], pts2[k + 1], 0.75 - k * 0.12);
        ends.push([a, r]);
      }
      for (const R of [0.05, 0.12, 0.22, 0.36]) {
        for (let i = 0; i < rays; i++) {
          const [a, r] = ends[i], [b, r2] = ends[(i + 1) % rays], rr = R * (0.8 + 0.4 * rnd());
          if (rr < r && rr < r2 && rnd() < 0.8) seg([c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr], [c[0] + Math.cos(b) * rr * (0.85 + 0.3 * rnd()), c[1] + Math.sin(b) * rr * (0.85 + 0.3 * rnd())], 0.6);
        }
      }
    }
    if (tilt) { // pushed out about the frame edge it hangs from
      const [p, q] = hinge, A = V(at2(...p, gw)), axis = V(at2(...q, gw)).sub(A).normalize();
      const m = new THREE.Matrix4().makeTranslation(A.x, A.y, A.z).multiply(new THREE.Matrix4().makeRotationAxis(axis, tilt)).multiply(new THREE.Matrix4().makeTranslation(-A.x, -A.y, -A.z));
      g.applyMatrix4(m);
      for (let i = 0; i < lines.length; i++) lines[i] = V(lines[i]).applyMatrix4(m).toArray();
    }
    const [caps, edges] = splitGroups(g);
    glass.caps.push(caps); glass.edges.push(edges); glass.lines.push(...lines); glass.shade.push(...cols);
  };
  // jagged edge from a frame corner: polar outline, ellipse radii a, b with uneven bites
  const corner = (ch, cy, dh, dy, a, b, bites) => {
    const pts = [[ch - dh * 0.03, cy - dy * 0.03]], K = 9;
    for (let i = 0; i <= K; i++) {
      const th = (i / K) * (Math.PI / 2), e = 1 / Math.hypot(Math.cos(th) / a, Math.sin(th) / b);
      const r = i === 0 || i === K ? e : e * (0.55 + 0.5 * rnd()) * (bites.includes(i) ? 0.45 : 1);
      pts.push([ch + dh * (Math.cos(th) * r - (i === K ? 0.03 : 0)), cy + dy * (Math.sin(th) * r - (i === 0 ? 0.03 : 0))]);
    }
    return pts;
  };
  const tl = corner(O0[0], O0[3], 1, -1, 1.25, 1.9, [3, 7]);
  shard(tl, { web: [O0[0] + 0.42, O0[3] - 0.55] });
  const br = corner(O0[1], O0[2], -1, 1, 1.05, 0.8, [5]);
  shard(br, { cracks: [[br[2], [lerp(br[0][0], br[5][0], 0.5), lerp(br[0][1], br[5][1], 0.6)]]], tilt: 0.09 * S.out, hinge: [[O0[1], O0[2]], [O0[1] - 1, O0[2]]] });
  const sliver = (base, dir, w, len, bend) => { // long dagger off a frame edge
    const [bh, by] = base, n = [-dir[1], dir[0]];
    const p = (t, o) => [bh + dir[0] * t * len + n[0] * o, by + dir[1] * t * len + n[1] * o];
    return [p(-0.02, -w / 2), p(-0.02, w / 2), p(0.45, w * 0.35 + bend), p(1, bend * 1.6), p(0.6, -w * 0.4 + bend)];
  };
  const dn = (a) => [Math.sin(a), -Math.cos(a)];
  shard(sliver([O0[1] - 0.55, O0[3]], dn(-0.35), 0.13, 1.35, 0.05), { tilt: -0.12 * S.out, hinge: [[O0[1] - 0.6, O0[3]], [O0[1] - 0.5, O0[3]]] });
  shard(sliver([O0[0], O0[2] + 0.75], [Math.cos(0.5), Math.sin(0.5)], 0.09, 0.8, -0.04));
  shard(sliver([O0[1], O0[2] + 3.1], [-Math.cos(-0.3), Math.sin(-0.3)], 0.07, 0.45, 0.02));
  shard([[O0[0] + 1.75, O0[3] + 0.02], [O0[0] + 1.98, O0[3] + 0.02], [O0[0] + 1.9, O0[3] - 0.16]]); // chip left in the header
  // shards on the deck below, lying flat (8 mm): mostly grit, a few big pieces, two slivers
  const dr = rng(seedOf('window.floor'));
  for (let i = 0; i < 18; i++) {
    const big = i < 3, thin = i >= 3 && i < 5, r = big ? 0.12 + dr() * 0.12 : thin ? 0.2 + dr() * 0.15 : 0.015 + dr() ** 2 * 0.05;
    const cx = 10 - 0.12 - (big ? dr() * 0.8 : dr() ** 2 * 1.5), cz = lerp(hole[0] + 0.3, hole[1] - 0.3, i % 3 ? 0.25 + 0.2 * dr() : 0.6 + 0.35 * dr()), a0 = dr() * TAU;
    const n = thin ? 4 : 3 + Math.floor(dr() * 3);
    const pts = Array.from({ length: n }, (_, k) => {
      const a = a0 + (k / n) * TAU + (dr() - 0.5) * 0.7, rr = r * (0.35 + dr() * 0.65) * (thin ? (k % 2 ? 0.12 : 1) : 1);
      return new THREE.Vector2(cz + Math.sin(a) * rr, cx + Math.cos(a) * rr);
    });
    const [caps, edges] = splitGroups(slab(new THREE.Shape(pts), 1, 0.001, 0.008));
    glass.caps.push(caps); glass.edges.push(edges);
  }
  // hot edge low on the tear (fresh), cooler higher up
  const ringIn = [...inner, inner[0]], hh = heatRun(N + 1, 0.4, rnd);
  put('glow', ribbon(ringIn.map(([h, y]) => P(h, y, -0.003)), ringIn.map(([h, y], i) => {
    const d = Math.hypot(h - c[0], y - c[1]), wdt = 0.04 + 0.1 * hh[i];
    return [0, 0, 0].map((_, k) => P(c[0] + ((h - c[0]) / d) * (d + wdt), c[1] + ((y - c[1]) / d) * (d + wdt), 0)[k] - P(h, y, 0)[k]);
  }), hh));
  // short petals of inner skin folded into the cavity
  for (let i = 0; i < N; i += 3 + Math.floor(rnd() * 3)) {
    if (rnd() < 0.4) continue;
    const base = [0, 1, 2].map((j) => P(...inner[(i + j) % N], 0.012)), m = inner[(i + 1) % N];
    const inward = P(c[0] - m[0], c[1] - m[1], 0); inward[S.n] = 0;
    put('plate', petal(base, inward, O, 0.1 + rnd() * 0.22, 1.4 + rnd() * 1.2, rnd));
  }
}

// ---------- the floor pit: open crawlspace cross-sections at both deck edges ----------
function pitEdge(level, faceZ, dir, put) {
  const rnd = rng(seedOf(`pit${faceZ}`)), heat = 1;
  const q = (x, y, d) => [x, y, faceZ + dir * d];
  // the rim runs across the decks that end at this face (Breach: the leg's deck stops at the block)
  const rim = DECKS.filter((d) => Math.abs((dir > 0 ? d.min[2] : d.max[2]) - faceZ) < 1e-6 && d.max[1] < 1e-6);
  const X0 = Math.min(...rim.map((d) => d.min[0])), X1 = Math.max(...rim.map((d) => d.max[0]));
  const xs = Array.from({ length: Math.round((X1 - X0) / 0.25) + 1 }, (_, i) => X0 + i * 0.25);
  const ragged = (d0, amp, deep) => {
    const ph = [rnd() * TAU, rnd() * TAU], cr = Array.from({ length: 3 }, () => [lerp(X0 + 2, X1 - 2, rnd()), 0.3 + rnd() * 0.8, rnd() * deep]);
    return xs.map((x) => {
      let d = d0 + amp * (0.5 + 0.3 * Math.sin(x * 0.7 + ph[0]) + 0.2 * Math.sin(x * 2.3 + ph[1])) + amp * 0.35 * (rnd() - 0.5);
      for (const [cx, w, k] of cr) d += k * Math.max(0, 1 - Math.abs(x - cx) / w);
      return Math.max(0.02, d);
    });
  };
  // plate in the (x, d) plane between y0 and y1, its pit side torn along `front`
  const plate = (role, front, back, y0, y1) => {
    const pts = [...xs.map((x, i) => [x, front[i]]), [X1, back], [X0, back]];
    put(role, slab(new THREE.Shape(pts.map(([x, d]) => new THREE.Vector2(faceZ + dir * d, x))), 1, y0, y1 - y0));
  };
  const sub = ragged(0.05, 0.45, 0.6), blanket = ragged(0.12, 0.55, 0.5), skin = ragged(0.02, 0.6, 0.9);
  plate('frame', sub, CRAWL + 0.05, -0.68, -0.62);
  plate('foil', blanket, CRAWL + 0.05, -0.6, -0.16);
  plate('plate', skin, CRAWL + 0.05, -3, -2.93);
  // hazard edge on the deck top (paint, 3 mm) so the jump edge reads
  put('hazard', box([X0, 0, Math.min(faceZ, faceZ + dir * 0.22)], [X1, 0.003, Math.max(faceZ, faceZ + dir * 0.22)]));
  // joists under the top plate, cut at the edge, some bent down
  for (let x = X0 + 0.4 + rnd() * 0.3; x < X1 - 0.3; x += 0.8 + rnd() * 0.25) {
    const cut = 0.02 + rnd() * 0.3, g = [];
    g.push(box([x - 0.008, -0.62, 0], [x + 0.008, -TOP, 1]), box([x - 0.06, -TOP - 0.015, 0], [x + 0.06, -TOP, 1]), box([x - 0.06, -0.62, 0], [x + 0.06, -0.605, 1]));
    for (const p of g) {
      warp(p, (v) => { v.z = faceZ + dir * (v.z === 0 ? cut : CRAWL); });
      if (rnd() < 0.35) bend(p, q(x, -TOP, cut + 0.45), [dir, 0, 0], -(0.3 + rnd() * 0.4), (v) => (v.z - faceZ) * dir < cut + 0.45);
      put('frame', p);
    }
  }
  // crawlspace posts and pipe runs, broken near the blast
  for (let x = X0 + 1 + rnd(); x < X1 - 0.5; x += 1.6 + rnd() * 0.6) {
    if (rnd() < 0.25) continue;
    const p = box([x - 0.05, -2.93, faceZ + dir * 0.5 - 0.05], [x + 0.05, -0.68, faceZ + dir * 0.5 + 0.05]);
    if (Math.abs(x - level.blast.position[0]) < 4 && rnd() < 0.7) bend(p, q(x, -0.68, 0.5), [0, 0, 1], (rnd() - 0.5) * 0.5, () => true);
    put('frame', p);
  }
  for (const [y, d, r] of [[-1.3, 0.85, 0.07], [-2.15, 1.1, 0.11]]) {
    const gap = [level.blast.position[0] - 1.5 - rnd() * 1.5, level.blast.position[0] + 1 + rnd() * 1.5];
    for (const [x0, x1, end] of [[X0, gap[0], gap[0]], [gap[1], X1, gap[1]]]) {
      const g = new THREE.CylinderGeometry(r, r, x1 - x0, 14, 8).rotateZ(Math.PI / 2).translate((x0 + x1) / 2, y, faceZ + dir * d);
      const sgn = end === x1 ? 1 : -1;
      bend(g, q(end - sgn * 0.6, y, d), [0, 0, 1], -sgn * (0.3 + rnd() * 0.4), (v) => (v.x - (end - sgn * 0.6)) * sgn > 0);
      put('frame', g);
    }
  }
  // cables spilling out of the deck into the pit
  for (let i = 0; i < 12; i++) {
    const x = lerp(X0 + 0.5, X1 - 0.5, rnd()), d0 = 0.15 + rnd() * 0.8, drop = 0.8 + rnd() * 1.9, out = 0.1 + rnd() * 0.5, dx = (rnd() - 0.5) * 0.8;
    put('wire', wire([q(x, -0.7, d0), q(x + dx * 0.2, -0.9 - drop * 0.3, d0 * 0.2 - out * 0.3), q(x + dx * 0.6, -0.8 - drop * 0.7, -out * 1.1), q(x + dx, -0.7 - drop, -out * 0.7)],
      0.01 + rnd() * 0.015, WIRE_COLORS[Math.floor(rnd() * WIRE_COLORS.length)]));
  }
  // outer skin petals: down and away from the blast (under the deck); foil shreds hanging
  for (let i = 0; i < xs.length - 3;) {
    const k = 2 + Math.floor(rnd() * 3);
    if (rnd() < 0.75) put('plate', petal(xs.slice(i, i + k + 1).map((x, j) => q(x, -2.965, skin[i + j])), [0, 0, -dir], [0, -1, 0], 0.3 + rnd() * 1.0, 1.6 + rnd() * 1.4, rnd));
    if (rnd() < 0.3) put('foil', petal(xs.slice(i, i + k + 1).map((x, j) => q(x, -0.6, blanket[i + j])), [0, -1, 0], [0, 0, dir], 0.2 + rnd() * 0.5, (rnd() - 0.3) * 1.5, rnd));
    i += k + Math.floor(rnd() * 2);
  }
  // hot edges: top plate's cut, subfloor and outer skin tears
  const hs = heatRun(xs.length, heat, rnd);
  put('glow', ribbon(xs.map((x) => q(x, -TOP, -0.003)), xs.map(() => [0, TOP * 0.9, 0]), hs.map((h) => h * 0.7)));
  put('glow', ribbon(xs.map((x, i) => q(x, -0.69, sub[i] - 0.004)), xs.map(() => [0, 0.08, 0]), heatRun(xs.length, heat, rnd), true));
  put('glow', ribbon(xs.map((x, i) => q(x, -3.005, skin[i] - 0.004)), xs.map(() => [0, 0.085, 0]), heatRun(xs.length, heat, rnd), true));
  // cracks in the deck plate running back from the edge
  for (let i = 0; i < 6; i++) crackLine(put, rnd, [lerp(X0 + 1, X1 - 1, rnd()), faceZ + dir * 0.23], [rnd() - 0.5, dir], 0.5 + rnd() * 1.6, 0.014);
}

// deck tops at y 0 that cracks may run over (not the pit, the grate or past the walls)
const onDeck = (x, z) => x > HALL.min[0] + 0.1 && x < HALL.max[0] - 0.1 && DECKS.some((d) => Math.abs(d.max[1]) < 1e-6 && x > d.min[0] - 1e-6 && x < d.max[0] + 1e-6 && z > d.min[2] + 0.04 && z < d.max[2] - 0.04);

// A branching crack in a deck top (flat ribbon 4 mm up), from p heading along dir.
function crackLine(put, rnd, p, dir, len, w, depth = 0) {
  const pts = [p];
  let a = Math.atan2(dir[1], dir[0]);
  for (let s = 0; s < len; s += 0.12) {
    a += (rnd() - 0.5) * 0.9;
    const [x, z] = pts.at(-1), n = [x + Math.cos(a) * 0.12, z + Math.sin(a) * 0.12];
    if (!onDeck(...n)) break;
    pts.push(n);
  }
  if (pts.length < 3) return;
  const pos = [], idx = [];
  pts.forEach(([x, z], i) => {
    const [x1, z1] = pts[Math.min(i + 1, pts.length - 1)], [x0, z0] = pts[Math.max(i - 1, 0)], l = Math.hypot(x1 - x0, z1 - z0) || 1;
    const half = (w / 2) * (1 - i / pts.length) + 0.002, nx = (-(z1 - z0) / l) * half, nz = ((x1 - x0) / l) * half;
    pos.push(x + nx, 0.004, z + nz, x - nx, 0.004, z - nz);
    if (i) idx.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  put('crack', g);
  if (depth < 1) for (let i = 2; i < pts.length - 2; i += 4) if (rnd() < 0.3) crackLine(put, rnd, pts[i], [Math.cos(a + (rnd() - 0.5) * 2), Math.sin(a + (rnd() - 0.5) * 2)], len * 0.4, w * 0.6, depth + 1);
}

// ---------- panel grids ----------
function panelGrid(S, level, zones, put) {
  const rnd = rng(seedOf(S.id)), cover = coverOf(S, level), mine = zones.filter((z) => z.S === S);
  const forced = [...cover, ...mine.map((z) => z.rect)];
  const breaks = (lo, hi, step, edges) => {
    const f = [lo, hi, ...edges.filter((e) => e > lo + 0.05 && e < hi - 0.05)];
    const reg = [];
    for (let v = lo + step; v < hi - 0.3; v += step) if (f.every((e) => Math.abs(e - v) > 0.45)) reg.push(v);
    return [...new Set([...f, ...reg].map((v) => Math.round(v * 1000) / 1000))].sort((a, b) => a - b);
  };
  const isCeil = S.id === 'ceiling';
  const hb = breaks(S.h[0], S.h[1], isCeil ? 2 : 2.1, [...forced.flatMap((r) => [r[0], r[1]]), ...(S.H === 2 && !isCeil ? [-14, -10, -4] : [])]);
  for (let i = 0; i < hb.length - 1; i++) {
    const [h0, h1] = [hb[i], hb[i + 1]], hc = (h0 + h1) / 2, floor = S.floor(hc);
    const cols = forced.filter((r) => r[0] < h1 - 0.01 && r[1] > h0 + 0.01).flatMap((r) => [r[2], r[3]]);
    const kick = !isCeil && floor > -1;
    const yb = breaks(floor, S.top, isCeil ? 2 : 1.6, [...cols, ...(kick ? [floor + KICK] : [])].filter((y) => y > floor));
    for (let j = 0; j < yb.length - 1; j++) {
      const [y0, y1] = [yb[j], yb[j + 1]], yc = (y0 + y1) / 2;
      if (!cover.some((r) => inRect(r, hc, yc)) || mine.some((z) => inRect(z.rect, hc, yc))) continue;
      const g0 = h0 + SEAM / 2, g1 = h1 - SEAM / 2, e0 = y0 + (j ? SEAM / 2 : 0), e1 = y1 - SEAM / 2;
      if (kick && j === 0) { put('frame', sbox(S, g0, g1, y0 - 0.02, e1, -0.012, PANEL)); continue; }
      const dmg = damageAt(level, at(S, hc, yc, 0)) ** 2, roll = rnd(); // squared: away from the blast the lab stays tidy
      const high = isCeil || y0 > floor + 2.25; // panels may lean into the room only above head height
      if (roll < 0.22 * dmg) cavity(S, [g0, g1, e0, e1], rnd, put, high);
      else if (roll < 0.7 * dmg) dented(S, [g0, g1, e0, e1], rnd, put, dmg, high);
      else put('plate', sbox(S, g0, g1, e0, e1, 0, PANEL));
    }
  }
}

// A panel pushed in by the blast: dished into the cavity, one corner sprung.
function dented(S, [h0, h1, y0, y1], rnd, put, dmg, high) {
  const depth = (0.03 + rnd() * 0.12) * dmg, cs = rnd() < 0.5 ? 0 : 1, ct = rnd() < 0.5 ? 0 : 1, sprung = high ? 0.04 + rnd() * 0.12 : 0.02;
  const pop = S.id === 'ceiling' ? sprung : Math.min(sprung, 0.03); // walls stay flush enough to hang things on
  const ph = rnd() * TAU, facing = outV(S).map((v) => -v);
  put('plate', gridGeo(6, 6, (s, t) => {
    const dish = depth * Math.sin(Math.PI * s) * Math.sin(Math.PI * t) * (0.8 + 0.2 * Math.sin(s * 9 + t * 7 + ph));
    const corner = Math.max(0, 1 - Math.hypot(s - cs, t - ct) * 1.6) ** 2 * pop;
    return at(S, lerp(h0, h1, s), lerp(y0, y1, t), dish - corner);
  }, facing));
}

// A missing panel: quilted foil blanket, a stringer and cables in the open cavity, a torn remnant.
function cavity(S, [h0, h1, y0, y1], rnd, put, high) {
  const facing = outV(S).map((v) => -v), ph = rnd() * TAU;
  // the blanket is half torn away: it covers one side, its torn edge wanders, the rest is dark void
  const keep = 0.35 + 0.5 * rnd(), from = rnd() < 0.5, tear = Array.from({ length: 9 }, () => (rnd() - 0.5) * 0.25);
  put('foil', gridGeo(8, 8, (s, t) => {
    const e = clamp(keep + tear[Math.round(t * 8)], 0.15, 1), hs = from ? s * e : 1 - s * e;
    return at(S, lerp(h0 + 0.03, h1 - 0.03, hs), lerp(y0 + 0.03, y1 - 0.03, t),
      0.26 - 0.07 * Math.sin(Math.PI * s) * Math.sin(Math.PI * t) - 0.015 * Math.sin(s * 13 + ph) * Math.sin(t * 11));
  }, facing));
  const ym = lerp(y0, y1, 0.3 + rnd() * 0.4);
  put('frame', sbox(S, h0, h1, ym - 0.05, ym + 0.05, PANEL, 0.24));
  for (let i = 0; i < 1 + Math.floor(rnd() * 3); i++) {
    const a = lerp(h0 + 0.1, h1 - 0.1, rnd()), b = lerp(h0 + 0.1, h1 - 0.1, rnd()), w = 0.08 + rnd() * 0.1;
    put('wire', wire([at(S, a, y1, w), at(S, lerp(a, b, 0.5), lerp(y0, y1, 0.2 + rnd() * 0.3), w * 0.6), at(S, b, y0, w)], 0.012 + rnd() * 0.01, WIRE_COLORS[Math.floor(rnd() * WIRE_COLORS.length)]));
  }
  // remnant of the plate hanging from its top edge, folded back into the cavity
  if (rnd() < 0.7) {
    const s0 = rnd() * 0.5, s1 = s0 + 0.25 + rnd() * 0.25;
    const base = [0, 0.5, 1].map((k) => at(S, lerp(h0, h1, lerp(s0, s1, k)), y1, 0.012));
    const down = [0, 0, 0]; down[S.Y] = -1;
    put('plate', petal(base, down, outV(S), (y1 - y0) * (0.2 + rnd() * 0.4), high ? 0.3 + rnd() * 0.9 : 0.6 + rnd() * 0.6, rnd));
  }
}

// Ring frames (wall ribs from head height up, ceiling beams) and ceiling stringers, broken at tears.
function structure(level, holes, put, corner) {
  // through the blown-out corner the ring frame snaps where its plating is gone and bends out into space
  const span = (z) => { if (!corner || z < corner.min[2] || z > corner.max[2]) return 0; const t = (z - corner.min[2]) / (corner.max[2] - corner.min[2]); return Math.sqrt(1 - t * t); };
  for (const z of RINGS) {
    const k = span(z);
    for (const x of [westAt(z), HALL.max[0]]) {
      const s = x > 0 ? 1 : -1, y0 = zFloor(z) + 2.25;
      const web = box([s > 0 ? x - 0.18 : x, y0 + 0.5, z - 0.06], [s > 0 ? x : x + 0.18, 9.7, z + 0.06]);
      const flange = box([s > 0 ? x - 0.2 : x + 0.18, y0 + 0.5, z - 0.12], [s > 0 ? x - 0.18 : x + 0.2, 9.7, z + 0.12]);
      if (k && s > 0) { // east rib: bent out above the cut
        const yc = corner.max[1] - (corner.max[1] - corner.min[1]) * k + 0.35;
        for (const g of [web, flange]) bend(g, [x - 0.1, yc, z], [0, 0, 1], -0.75, (v) => v.y > yc);
      }
      put('frame', web); put('frame', flange);
      put('frame', slab(new THREE.Shape([[x, y0], [x, y0 + 0.5], [x - s * 0.2, y0 + 0.5]].map((p) => new THREE.Vector2(...p))), 2, z - 0.06, 0.12)); // bracket
      put('frame', box([s > 0 ? x - 0.02 : x, zFloor(z), z - 0.1], [s > 0 ? x : x + 0.02, y0 + 0.5, z + 0.1])); // flush strap below
    }
    const xc = k ? corner.max[0] - (corner.max[0] - corner.min[0]) * k + 0.35 : 10, x1 = k ? xc + 1.4 : 10, x0 = westAt(z); // ceiling beam: snapped, end bent up
    for (const g of [box([x0, 9.7, z - 0.07], [x1, 10, z + 0.07]), box([x0, 9.68, z - 0.13], [x1, 9.7, z + 0.13])]) put('frame', k ? bend(g, [xc, 9.85, z], [0, 0, 1], 0.6, (v) => v.x > xc) : g);
  }
  const rnd = rng(seedOf('stringers'));
  for (const x of STRINGERS) {
    let runs = [[-20, inCut(x, 0, 0.1) ? CUT.min[2] : 12]];
    for (const poly of holes) {
      let enter = null, exit = null;
      for (let z = -20; z <= 12; z += 0.04) if (pointIn(poly, z, x)) { enter ??= z; exit = z; }
      if (enter == null) continue;
      runs = runs.flatMap(([a, b]) => (enter > b || exit < a ? [[a, b]] : [[a, enter - 0.1 - rnd() * 0.3], [exit + 0.1 + rnd() * 0.3, b]].filter(([p, q]) => q - p > 0.3)));
    }
    for (const [z0, z1] of runs) {
      const g = box([x - 0.05, 9.78, z0], [x + 0.05, 10, z1]);
      for (const [end, sg] of [[z0, -1], [z1, 1]]) if (end > -19.9 && end < 11.9 && !(inCut(x, 0, 0.1) && end === CUT.min[2])) bend(g, [x, 10, end - sg * 0.4], [1, 0, 0], -sg * (0.5 + rnd() * 0.6), (v) => (v.z - (end - sg * 0.4)) * sg > 0);
      put('frame', g);
    }
  }
}

// Fallen plates, chunks and foil scraps on the decks: all under 6 cm, clear of the keep-outs.
export const KEEP_CLEAR = [ // [x, z, radius]: paint streams, dispenser tube, button, the corridor mouth, beam emitter, door
  [6, 8, 1.3], [0, -12.2, 1.3], [-1.2, 6.2, 1.1], [-1.4, 9.2, 1.0], [0, 11, 1.0], [-1.5, 4, 0.8], [0, -19.2, 1.4],
];
const clearRects = [[3.8, 8.2, 5.8, 10.2], [2.2, 5.0, 2.0, 2.95], [9.2, 10, 2.6, 5.4], [-2, 10, 3.45, 4.55]]; // grate, host W front, host A front, beam line
function debris(level, low, put) {
  const rnd = rng(seedOf('debris')), b = level.blast.position;
  const decks = [{ z: [-3.85, 11.6], y: 0, near: -4, w: 3 }, { z: [-13.85, -10.15], y: 0, near: null, w: 3 }, { z: [-19.6, -14.15], y: 2.2, near: -14, w: 1 }];
  const ok = (x, z, r) => Math.abs(x) < 9.6 - r && !inCut(x, z, r + 0.4) && KEEP_CLEAR.every(([cx, cz, cr]) => Math.hypot(x - cx, z - cz) > cr + r) && !clearRects.some((q) => x > q[0] - r && x < q[1] + r && z > q[2] - r && z < q[3] + r);
  const spot = (r) => {
    for (let k = 0; k < 40; k++) {
      const d = decks[rnd() < 0.55 ? 0 : rnd() < 0.8 ? 1 : 2];
      const z = d.near == null ? lerp(...d.z, rnd()) : d.near === -4 ? d.z[0] + r + rnd() ** 2.5 * 4 : d.z[1] - r - rnd() ** 1.5 * 2;
      const x = b[0] + (rnd() - 0.5) * 12 * rnd(); // thrown out of the pit, thinning with distance
      if (z - r >= d.z[0] && z + r <= d.z[1] && ok(x, z, r)) return [x, d.y, z];
    }
    return null;
  };
  for (let i = 0; i < (low ? 4 : 8); i++) { // ceiling plates, some folded
    const w = 0.4 + rnd() * 0.9, l = 0.3 + rnd() * 0.7, p = spot(Math.hypot(w, l) / 2), a = rnd() * TAU, fold = rnd() < 0.5 ? 0.03 * rnd() : 0;
    if (!p) continue;
    put('plate', gridGeo(4, 2, (s, t) => [(s - 0.5) * w, 0.012 + fold * Math.max(0, s - 0.6) / 0.4, (t - 0.5) * l], [0, 1, 0]).rotateY(a).translate(...p));
  }
  for (let i = 0; i < (low ? 12 : 30); i++) { // chunks and bolts
    const s = 0.02 + rnd() ** 2 * 0.1, p = spot(s);
    if (!p) continue;
    const hgt = Math.min(0.04, s * (0.3 + rnd() * 0.5));
    put('frame', new THREE.BoxGeometry(s, hgt, s * (0.4 + rnd())).rotateY(rnd() * TAU).translate(p[0], p[1] + hgt / 2, p[2]));
  }
  for (let i = 0; i < (low ? 2 : 4); i++) { // foil scraps
    const s = 0.12 + rnd() * 0.3, p = spot(s), ph = rnd() * TAU;
    if (!p) continue;
    put('foil', gridGeo(4, 4, (u, v) => [(u - 0.5) * s, 0.004 + 0.02 * (0.5 + 0.5 * Math.sin(u * 9 + ph) * Math.sin(v * 7)), (v - 0.5) * s * 0.7], [0, 1, 0]).rotateY(rnd() * TAU).translate(...p));
  }
  // scorched floor: cracks fanning out from under the blast on the decks either side
  for (let i = 0; i < 4; i++) crackLine(put, rnd, [lerp(-6, 8, rnd()), -13.6 + rnd() * 3], [rnd() - 0.5, rnd() - 0.5], 0.4 + rnd() * 0.8, 0.012);
}

// Deck solids: top plate (deck finish) over a body; at the pit the body stops CRAWL short.
// The top plates are the lab kit's floor (plates on a seam grid, edge trims), knocked about by
// the impact: plates sprung at their seams, cracked, a few gone near the pit.
const KIT_ROLE = { floor: 'deck', seam: 'seam', trim: 'frame', lamp: 'lamp', wire: 'wire', panel: 'plate' };
function decks(level, put) {
  const kput = (role, g) => put(KIT_ROLE[role] ?? role, g), damage = (q) => damageAt(level, q) ** 1.5;
  for (const s of DECKS) {
    const top = s.max[1];
    floorFace({ solid: s, a: 1, sign: 1, plane: top, rect: [s.min[2], s.max[2], s.min[0], s.max[0]], kind: 'floor', space: { id: 'hall', min: [s.min[0], top, s.min[2]] } }, kput, { damage, drain: false, plate: 1.25 });
    put('frame', box([s.min[0], top - TOP, s.min[2]], [s.max[0], top - 0.035, s.max[2]]));
    const min = [...s.min], max = [s.max[0], top - TOP, s.max[2]];
    if (s.min[2] === -4) min[2] += CRAWL;
    if (s.max[2] === -10) max[2] -= CRAWL;
    if (s.max[2] === -14) max[2] -= CAV; // ledge front carries panels
    put('frame', box(min, max));
  }
}

// Wall and ceiling solids, pulled back by the cavity so the panels sit on a dark service void.
function backing(level, put, ceilingHoles, corners = []) {
  const plain = new Set();
  for (const S of SURFACES) {
    if (S.id === 'ledge') continue;
    const corner = corners.find((c) => c.S === S);
    for (const s of level.solids) {
      if (!isRoomSolid(s) || s.surface === 'deck' || !(S.out > 0 ? s.min[S.n] === S.face : s.max[S.n] === S.face)) continue;
      const r = [s.min[S.H], s.max[S.H], s.min[S.Y], s.max[S.Y]];
      const cut = corner && inRect(r, ...corner.C, 0.01); // this solid holds the blown-out corner
      if (S.id === 'ceiling') { // the outer skin, with the tears through it
        const holes = ceilingHoles.filter((poly) => poly.every(([h, v]) => inRect(r, h, v))); // the tears through this solid
        put('plate', sslab(S, cut ? notchShape(S, r, corner.outer, corner.C, holes) : shapeOf(S, r, holes), SKIN, 0.5));
        continue;
      }
      if (cut) { put('seam', sslab(S, notchShape(S, r, corner.outer, corner.C), CAV, 0.5)); continue; }
      if (plain.has(s)) continue;
      plain.add(s);
      // pulled back on every face it shows to the hall (the block's corner solids show two), or the
      // dented panels' dishes dip into its face
      const min = [...s.min], max = [...s.max];
      for (const Q of SURFACES) {
        if (Q.id === 'ledge' || Q.id === 'ceiling' || !(Q.out > 0 ? s.min[Q.n] === Q.face : s.max[Q.n] === Q.face)) continue;
        if (Q.out > 0) min[Q.n] += CAV; else max[Q.n] -= CAV;
      }
      put('seam', box(min, max));
    }
  }
  // close the cavity round the door opening
  const d = level.door, dz = d.position[2] + d.depth / 2, w = d.width / 2, [dx, dy] = d.position;
  put('seam', box([dx - w - 0.02, dy, dz - CAV], [dx - w, dy + d.height, dz]));
  put('seam', box([dx + w, dy, dz - CAV], [dx + w + 0.02, dy + d.height, dz]));
  put('seam', box([dx - w, dy + d.height, dz - CAV], [dx + w, dy + d.height + 0.02, dz]));
}

/** Room solids drawn by the hull (blockout skips these): room walls, ceiling, decks without hosts. */
export const hullSolid = (s, level) => isRoomSolid(s) && !level.hosts.some((h) => h.solid === s.id);

/**
 * hullParts(level, { low }) → { parts: [role, geometry][], glass: { caps, edges, lines, shade } }.
 * Pure geometry, so tests can check it against the keep-out volumes without a renderer.
 */
export function hullParts(level, { low = false } = {}) {
  const parts = [], glass = { caps: [], edges: [], lines: [], shade: [] };
  const put = (role, g) => parts.push([role, g]);
  useHall(level);
  const zones = breachZones(level);
  const outers = zones.filter((z) => z.kind === 'ceiling').map((z) => ceilingTear(z, level, put));
  const corners = zones.filter((z) => z.kind === 'corner').map((z) => cornerTear(z, level, put));
  for (const z of zones.filter((q) => q.kind === 'window')) windowBreak(z, level, put, glass);
  for (const b of level.breaches ?? []) if (b.kind === 'floor') { pitEdge(level, b.max[2], 1, put); pitEdge(level, b.min[2], -1, put); pitWalls(b, put); }
  for (const S of SURFACES) panelGrid(S, level, zones, put);
  structure(level, [...outers, ...corners.filter((c) => c.S.id === 'ceiling').map((c) => [...c.outer, c.C])], put, level.breaches?.filter((b) => b.kind === 'corner').map(roomFaces)[0]);
  decks(level, put);
  backing(level, put, outers, corners);
  debris(level, low, put);
  lab(level, zones, put);
  controlRoom(level, put, glass);
  return { parts, glass };
}

// ---------- the lab: what the room was before the impact ----------
// Chamfered coves where the long walls meet the ceiling, a trim line along the walls above head
// height and light panels between the ceiling beams. All render only and out of reach; each stops
// short of the tears, the window and the arm. The main lights are mostly dead now: a few panels
// glow dim, one over the pit stutters ('flicker', animated in createHull), the trim runs on
// emergency power.
const LAMP = new THREE.Color(1.35, 1.45, 1.55), TRIM = new THREE.Color(0.55, 1.6, 1.45);
const lit = (g, c) => paint(g, () => c);
export const FLICKER_PANELS = [[5, -6.5], [0, 2.5], [-5, -15.5], [5, 8.5]]; // (x, z) of the stuttering ceiling panels: over the pit, the leg, the north leg
function lab(level, zones, put) {
  const corner = level.breaches?.find((b) => b.kind === 'corner'), cz = corner ? roomFaces(corner).max[2] + 0.8 : HALL.min[2];
  const ceil = zones.filter((z) => z.S.id === 'ceiling').map((z) => z.rect); // (z, x) rects of the ceiling tears
  const rnd = rng(seedOf('lamps')), [z0, z1] = [HALL.min[2], HALL.max[2]], yTop = HALL.max[1];
  const S = Object.fromEntries(SURFACES.map((q) => [q.id, q]));
  // [surface, spans along it]: the long walls (east from the corner to the window, and from past the
  // arm's mount on) and, round the lab block, its east and north faces; the north face's cove
  // stops short of the ceiling tear over the pit.
  const west = CUT ? [[z0, CUT.min[2]]] : [[z0, z1]];
  const tearX = ceil.filter((r) => CUT && r[1] > CUT.min[2] - 1.2).map((r) => [r[2] - 0.3, r[3] + 0.3]);
  const blockN = CUT ? [[CUT.min[0], CUT.max[0]]].flatMap(([a, b]) => tearX.reduce((runs, [p, q]) => runs.flatMap(([u, v]) => (q < u || p > v ? [[u, v]] : [[u, p], [q, v]])), [[a, b]])) : [];
  const walls = (eastSpans) => [[S.west, west], [S.east, eastSpans], ...(CUT ? [[S['block.e'], [[CUT.min[2], CUT.max[2]]]], [S['block.n'], blockN]] : [])];
  // cove: a 45° plate from 1.1 m under the ceiling on the wall to 0.9 m in, a dim seam along its
  // foot. Where the west wall meets the block's north face the two coves meet on a mitre.
  const mitre = (Sf, h) => (CUT && ((Sf.id === 'west' && Math.abs(h - CUT.min[2]) < 1e-6) || (Sf.id === 'block.n' && Math.abs(h - CUT.min[0]) < 1e-6)) ? (Sf.id === 'west' ? -0.9 : 0.9) : 0);
  for (const [Sf, spans] of walls([[cz, -14.3], [-6.4, z1]])) {
    for (const [a0, b] of spans) {
      const a = Sf.id === 'block.e' ? Math.max(a0, CUT.min[2] + 0.4) : a0; // the block's corner: clear of the tear over the pit
      if (b - a < 0.2) continue;
      const q = [at(Sf, a, yTop - 1.1, 0), at(Sf, a + mitre(Sf, a), yTop - 0.2, -0.9), at(Sf, b + mitre(Sf, b), yTop - 0.2, -0.9), at(Sf, b, yTop - 1.1, 0)];
      const g = new THREE.BufferGeometry().setFromPoints(q.map((p) => V(p)));
      const n = V(q[1]).sub(V(q[0])).cross(V(q[2]).sub(V(q[0]))), want = V(outV(Sf)).multiplyScalar(-1).add(V([0, -1, 0]));
      g.setIndex(n.dot(want) > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
      g.computeVertexNormals();
      put('plate', g);
      put('lamp', lit(sbox(Sf, a, b, yTop - 1.14, yTop - 1.08, 0, 0.03), LAMP.clone().multiplyScalar(0.25)));
    }
  }
  // trim line at 3.2 m: emergency teal in a dark channel (under 3 cm proud: it runs past the
  // ledge), broken by the window
  for (const [Sf, spans] of walls([[z0, -14.3], [-8.7, z1]])) {
    for (const [a, b] of Sf.id === 'block.n' && CUT ? [[CUT.min[0], CUT.max[0]]] : spans) {
      put('frame', sbox(Sf, a, b, 3.14, 3.26, 0, 0.022));
      put('lamp', lit(sbox(Sf, a, b, 3.185, 3.215, 0, 0.026), TRIM.clone().multiplyScalar(0.3)));
    }
  }
  // ceiling light panels: three rows between the stringers, skipping the beams, the tears and the
  // block. The mains are still on: most burn, some dim, a few dead near the blast, and a run of them
  // stutters with the failing supply ('flicker', animated in createHull).
  for (const x of [-5, 0, 5]) {
    for (let z = z0 + 1.5; z < z1 - 1; z += 3) {
      if (RINGS.some((r) => Math.abs(r - z) < 0.9)) continue;
      if (ceil.some((r) => z > r[0] - 0.9 && z < r[1] + 0.9 && x > r[2] - 1.3 && x < r[3] + 1.3)) continue;
      if (inCut(x, z, 1.4) || (corner && x > corner.min[0] - 1.3 && z < corner.max[2] + 0.9)) continue;
      put('frame', box([x - 1.3, yTop - 0.07, z - 0.7], [x + 1.3, yTop, z + 0.7]));
      const diffuser = box([x - 1.2, yTop - 0.08, z - 0.6], [x + 1.2, yTop - 0.07, z + 0.6]);
      if (FLICKER_PANELS.some(([fx, fz]) => fx === x && Math.abs(z - fz) < 1.5)) { put('flicker', lit(diffuser, LAMP)); continue; }
      const dmg = damageAt(level, [x, yTop, z]), roll = rnd();
      put('lamp', lit(diffuser, LAMP.clone().multiplyScalar(roll < dmg * 0.5 ? 0.02 : roll < 0.3 ? 0.35 : 0.8))); // dead by the blast, dim, burning
    }
  }
}

// ---------- TEST CONTROL: the glass room hung in the north-east corner, torn open ----------
// The operators' room overlooked the hall from over the ledge. The impact peeled the hull off
// behind it (the corner breach), blew its glass front out and left its floor slab sagging at the
// free corner: frames bowed and empty or holding crazed panes, slivers hanging from the head,
// the control desk tipped, chairs gone over, cables and a torn deck plate dangling from the slab
// edge (never below 4.45 m: the ledge's walkable air stops at 4.4), glass all over the ledge.
export const CTRL = { sag: 0.4, hinge: 0.3, crack: [7.47, 6.6], roof: 9.42, alarm: [2.62, 9.0, -17.4], torn: [3.3, 3.0] }; // torn: the slab's missing corner (x, z radii); crack: x where it meets the south and north edges; hinge: east piece's drop per metre
function controlRoom(level, put, glass) {
  const floor = level.solids.find((s) => s.id === 'ctrl.floor');
  if (!floor) return;
  const rnd = rng(seedOf('ctrl')), [x0, y0, z0] = floor.min, [x1, y1, z1] = floor.max;
  // The impact came in at the north-east corner. The slab cracked right through on a jagged
  // north-south line; the east part (on the rip) hinges down, the west part sags off its free
  // corner. Everything above 4.4 m stays out of the ledge's walkable air (clamped at 4.46).
  const crackJ = Array.from({ length: 9 }, (_, i) => { const t = i / 8; return [lerp(CTRL.crack[1], CTRL.crack[0], t) + (i % 8 ? (rnd() - 0.5) * 0.35 : 0), lerp(z0, z1, t)]; });
  const crackX = (z) => { const t = clamp((z - z0) / (z1 - z0), 0, 1) * 8, i = Math.min(7, Math.floor(t)); return lerp(crackJ[i][0], crackJ[i + 1][0], t - i); };
  const sagAt = (x, z) => CTRL.sag * clamp((x1 - x) / (x1 - x0), 0, 1.1) ** 1.5 * clamp((z - z0) / (z1 - z0), 0, 1.1) ** 1.5 + Math.max(0, x - crackX(z)) * CTRL.hinge;
  const crumple = (x, z) => { // the impact's dent from the north-east, a fold across, and the free south-west corner dropped
    const e = clamp((x - x0) / (x1 - x0), 0, 1), n = clamp((z1 - z) / (z1 - z0), 0, 1);
    return 0.55 * (e * n) ** 1.4 + 0.08 * Math.sin(x * 2.3 + z * 1.1) * Math.sin(z * 3.1) + 0.16 * Math.max(0, 1 - Math.abs(x - 0.6 * z - 15.3) / 0.6)
      + 0.45 * Math.max(0, 1 - Math.hypot(x - x0, z - z1) / 2.6) ** 2;
  };
  // the roof's crumple carries down the glass front's head and mullion tops
  const drop = (v) => {
    const y = v.y;
    v.y -= sagAt(v.x, v.z) * (y < y1 + 0.05 ? 1 : 1 - 0.35 * clamp((y - y1) / 3.8, 0, 1)) + (y > y1 + 0.1 && y < CTRL.roof - 0.05 ? crumple(v.x, v.z) * clamp((y - y1) / (CTRL.roof - y1), 0, 1) ** 2 : 0);
    if (y > 4.4 && v.y < 4.46 && v.z > -20 && v.z < -14) v.y = Math.max(v.y, Math.min(y, 4.46));
  };
  const W = (g) => warp(g, drop);
  // the slab: its north-east corner (over the rip) torn away along a ragged edge; deck plate on top,
  // a dark soffit and steel ribs under it, hot metal along the tear and the crack
  const [RX, RZ] = CTRL.torn, N = 30, tear = [];
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * (Math.PI / 2), f = 1 + 0.16 * Math.sin(a * 9 + 1.3) + 0.1 * Math.sin(a * 23) + (i % N ? (rnd() - 0.5) * 0.22 : 0);
    tear.push([x1 - RX * f * Math.cos(a), z0 + RZ * f * Math.sin(a)]);
  }
  const GAP = 0.09; // the east piece pulled towards the rip: the crack stands open
  const shift = (g) => g.translate(GAP, 0, 0);
  const dense = (poly) => poly.flatMap((p, i) => { const q = poly[(i + 1) % poly.length], k = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.3)); return Array.from({ length: k }, (_, j) => [lerp(p[0], q[0], j / k), lerp(p[1], q[1], j / k)]); });
  // free edges bitten ragged (south and west), so the slab never reads as a clean box
  const bite = () => (rnd() < 0.35 ? 0.08 + rnd() * 0.3 : rnd() * 0.05);
  const southW = Array.from({ length: 14 }, (_, i) => [lerp(crackJ.at(-1)[0], x0, (i + 1) / 15), z1 - bite()]);
  const westE = Array.from({ length: 12 }, (_, i) => [x0 + bite(), lerp(z1, z0, (i + 1) / 13)]);
  const southE = Array.from({ length: 6 }, (_, i) => [lerp(x1, crackJ.at(-1)[0], (i + 1) / 7), z1 - bite()]);
  for (const [outline, east] of [[[[x0, z0], ...crackJ, ...southW, [x0, z1 - bite()], ...westE], false], [[...tear, [x1, z1 - bite()], ...southE, ...[...crackJ].reverse()], true]]) {
    const shape = new THREE.Shape(dense(outline).map(([x, z]) => new THREE.Vector2(z, x)));
    const top = slab(shape, 1, y1 - 0.03, 0.03), body = slab(shape, 1, y0, y1 - y0 - 0.03);
    put('deck', W(east ? shift(top) : top)); put('frame', W(east ? shift(body) : body));
  }
  for (let x = x0 + 0.6; x < x1 - 0.3; x += 1.2) { // ribs under it, cut at the tear and bent down
    const zc = tear.reduce((m, [tx, tz]) => (Math.abs(tx - x) < 0.25 ? Math.max(m, tz) : m), z0);
    const g = new THREE.BoxGeometry(0.08, 0.14, z1 - zc, 1, 1, 12).translate(x, y0 - 0.07, (zc + z1) / 2);
    if (zc > z0) bend(g, [x, y0, zc + 0.5], [1, 0, 0], 0.5 + rnd() * 0.4, (v) => v.z < zc + 0.5);
    put('frame', W(x > crackX((zc + z1) / 2) ? shift(g) : g));
  }
  const hot = heatRun(N + 1, 0.9, rnd);
  put('glow', W(shift(ribbon(tear.map(([x, z]) => [x, y1 + 0.002, z]), tear.map(([x, z]) => { const d = Math.hypot(x - x1, z - z0) || 1; return [((x - x1) / d) * 0.12, 0, ((z - z0) / d) * 0.12]; }), hot))));
  for (const [side, dx] of [[-1, 0], [1, GAP]]) { // hot lips either side of the crack
    const h2 = heatRun(crackJ.length, 0.7, rnd);
    put('glow', W(ribbon(crackJ.map(([x, z]) => [x + dx, y1 + 0.003, z]), crackJ.map(() => [side * 0.1, 0, 0]), h2)));
  }
  for (let i = 0; i < 10; i++) { // rebar and conduit still bridging the crack, pulled taut or sagging
    const z = lerp(z0 + 0.2, z1 - 0.2, (i + rnd()) / 10), x = crackX(z), y = lerp(y0 + 0.05, y1 - 0.05, rnd());
    put('wire', W(wire([[x - 0.15, y, z], [x + GAP / 2, y - 0.03 - rnd() * 0.12, z + (rnd() - 0.5) * 0.1], [x + GAP + 0.15, y, z + (rnd() - 0.5) * 0.1]], 0.008 + rnd() * 0.008, WIRE_COLORS[i % 2 ? 4 : 2])));
  }
  for (let i = 1; i < N - 2; i += 3 + Math.floor(rnd() * 2)) { // deck plate and soffit petals curling down into the rip
    const base = tear.slice(i, i + 4).map(([x, z]) => [x, y1 - 0.015, z]), mid = tear[i + 2] ?? tear[i];
    if (rnd() < 0.75) put('deck', W(shift(petal(base, [x1 - mid[0], 0, z0 - mid[1]], [0, -1, 0], 0.25 + rnd() * 0.6, 1.2 + rnd() * 1.4, rnd))));
    else put('wire', W(shift(wire([[mid[0], y0, mid[1]], [mid[0] + (rnd() - 0.5) * 0.3, y0 - 0.4, mid[1] + 0.1], [mid[0] + (rnd() - 0.5) * 0.4, y0 - 0.7, mid[1] + 0.25]], 0.012, WIRE_COLORS[Math.floor(rnd() * WIRE_COLORS.length)]))));
  }
  for (let x = x0 + 0.3; x < CTRL.crack[0] - 0.3;) { // the slab's south edge shredded: plate torn and hanging
    const w = 0.3 + rnd() * 0.5;
    if (rnd() < 0.6) put('deck', W(petal([[x, y0 + 0.05, z1 - 0.12], [x + w / 2, y0 + 0.05, z1 - 0.12], [x + w, y0 + 0.05, z1 - 0.12]], [0, -1, 0], [0, 0, 1], 0.25 + rnd() * 0.45, 0.3 + rnd() * 0.8, rnd)));
    x += w + rnd() * 0.6;
  }
  // the roof: crumpled in (a dent from the impact side, folds across it), torn open over the rip
  // in a bigger ragged bite, a beam snapped and hanging, one roof panel hanging by a corner
  const ry = CTRL.roof, rTear = tear.map(([x, z]) => [x1 - (x1 - x) * 1.45, z0 + (z - z0) * 1.5]);
  const roofPoly = [[x0, z0], ...rTear, [x1, z1], [x0, z1]], cell = 0.2, rpos = [];
  for (let x = x0; x < x1 - 1e-6; x += cell) for (let z = z0; z < z1 - 1e-6; z += cell) {
    if (!pointIn(roofPoly, x + cell / 2, z + cell / 2)) continue;
    const q = [[x, z], [x + cell, z], [x + cell, z + cell], [x, z + cell]].map(([a, c]) => [a, ry - crumple(a, c), c]);
    rpos.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]); // faces down
  }
  const roof = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(rpos, 3));
  roof.computeVertexNormals();
  put('plate', W(roof));
  const rHot = heatRun(rTear.length, 0.6, rnd);
  put('glow', W(ribbon(rTear.map(([x, z]) => [x, ry - crumple(x, z) - 0.01, z]), rTear.map(([x, z]) => { const d = Math.hypot(x - x1, z - z0) || 1; return [((x - x1) / d) * 0.1, 0, ((z - z0) / d) * 0.1]; }), rHot)));
  for (let i = 2; i < rTear.length - 3; i += 4 + Math.floor(rnd() * 3)) { // roof skin curling down into the room
    const base = rTear.slice(i, i + 4).map(([x, z]) => [x, ry - crumple(x, z), z]), mid = rTear[i + 2];
    put('plate', W(petal(base, [x1 - mid[0], 0, z0 - mid[1]], [0, -1, 0], 0.4 + rnd() * 0.9, 0.6 + rnd() * 1.2, rnd)));
  }
  for (const [k, z] of [[0, lerp(z0, z1, 0.3)], [1, lerp(z0, z1, 0.68)]]) { // roof beams; the second snapped at the crack
    const xa = x0, xb = Math.max(...rTear.filter(([, tz]) => Math.abs(tz - z) < 0.4).map(([tx]) => tx), x0 + 2);
    const g = new THREE.BoxGeometry(xb - xa, 0.16, 0.1, 24, 1, 1).translate((xa + xb) / 2, ry - 0.08, z);
    warp(g, (v) => { v.y -= crumple(v.x, v.z); });
    if (k) bend(g, [crackX(z), ry - 0.2, z], [0, 0, 1], -0.75, (v) => v.x > crackX(z));
    put('frame', W(g));
  }
  { // a roof panel hanging by one corner outside the south glass
    const px = lerp(x0, x1, 0.27), g = box([px, ry - 0.02, z1 - 0.95], [px + 1.1, ry, z1]);
    g.applyMatrix4(new THREE.Matrix4().makeTranslation(px, ry, z1).multiply(new THREE.Matrix4().makeRotationX(1.25)).multiply(new THREE.Matrix4().makeRotationZ(-0.7)).multiply(new THREE.Matrix4().makeTranslation(-px, -ry, -z1)));
    put('plate', W(g.translate(0, -crumple(px, z1), 0.04)));
    put('wire', wire([[px + 0.05, ry - 0.05, z1 + 0.03], [px - 0.02, ry - 0.3, z1 + 0.08], [px - 0.1, ry - 0.55, z1 + 0.06]], 0.008, WIRE_COLORS[2]));
  }
  { // a cable bundle torn out of the roof, dropping through the crack and trailing over the slab edge
    const cx = crackX(lerp(z0, z1, 0.55)) + GAP / 2, cz = lerp(z0, z1, 0.55);
    for (let i = 0; i < 7; i++) {
      const o = [(rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.12], col = WIRE_COLORS[i % WIRE_COLORS.length];
      put('wire', wire([[cx + o[0], ry - 0.2, cz + o[1]], [cx + o[0] * 1.5 + 0.1, lerp(ry, y1, 0.5), cz + o[1] * 1.5], [cx + o[0] * 2, y1 + 0.1, cz + o[1] * 2 + 0.2],
        [cx + o[0] * 3, y0 - 0.1, cz + 0.4 + o[1] * 3], [cx + 0.1 + o[0] * 4, 4.6 + i * 0.03, cz + 0.6 + o[1] * 4]], 0.013 + rnd() * 0.01, col));
    }
  }
  // the glass front: frames and what is left of the panes, riding the sag
  for (const id of ['glass.ctrl.w', 'glass.ctrl.s']) {
    const s = level.solids.find((q) => q.id === id);
    if (!s) continue;
    const tmp = { caps: [], edges: [], lines: [], shade: [] };
    glassPartition(s, (role, g) => put(role === 'trim' ? 'frame' : role, W(g)), tmp, { level, fall: 0 });
    for (const g of [...tmp.caps, ...tmp.edges]) warp(g, drop);
    const v = new THREE.Vector3();
    tmp.lines = tmp.lines.map((q) => { v.fromArray(q); drop(v); return v.toArray(); });
    glass.caps.push(...tmp.caps); glass.edges.push(...tmp.edges); glass.lines.push(...tmp.lines); glass.shade.push(...tmp.shade);
  }
  { // east of the crack the front is gone: the sill and head rails end torn and bent, a mullion
    // hangs from the head stub, glass teeth on the sill
    const xs = CTRL.crack[0], z = z1 - 0.05, ax = [0, 0, 1];
    const sill = box([xs, y1, z - 0.05], [xs + 1.3, y1 + 0.09, z + 0.05]); bend(sill, [xs + 0.2, y1, z], ax, -0.45, (v) => v.x > xs + 0.2);
    const head = box([xs, ry - 0.06, z - 0.05], [xs + 0.9, ry, z + 0.05]); bend(head, [xs + 0.15, ry, z], [0.3, 0, 1], 0.7, (v) => v.x > xs + 0.15);
    const mull = box([xs + 0.5, ry - 2.1, z - 0.03], [xs + 0.56, ry - 0.05, z + 0.03]); bend(mull, [xs + 0.53, ry - 0.05, z], [0.2, 0, 1], -0.5, () => true);
    for (const g of [sill, head, mull]) put('frame', W(shift(g)));
  }
  // the room's surround: plating ripped off the walls and ceiling along its edges, bent towards the
  // hall the way the blast went (all over 5.8 m: clear of the ledge's and landing's air)
  const sheet = (base, inward, out, len, curl) => put('plate', petal(base, inward, out, len, curl, rnd));
  for (const [ya, yb] of [[5.9, 7.6], [7.4, 9.7]]) sheet(Array.from({ length: 4 }, (_, k) => [x0 - 0.03, lerp(ya, yb, k / 3), z0 + 0.03]), [-1, 0, 0], [0, 0, 1], 1.1 + rnd() * 0.8, 1.0 + rnd() * 0.8);
  sheet(Array.from({ length: 4 }, (_, k) => [x1 - 0.03, lerp(7.6, 9.8, k / 3), z1 + 0.06]), [0, 0, 1], [-1, 0, 0], 1.2 + rnd() * 0.6, 0.8 + rnd() * 0.8);
  for (const [xa, xb] of [[x0 + 0.4, x0 + 2.2], [x0 + 3.0, x0 + 5.4]]) sheet(Array.from({ length: 5 }, (_, k) => [lerp(xa, xb, k / 4), 9.97, z1 + 0.1]), [0, 0, 1], [0, -1, 0], 1.0 + rnd() * 0.8, 0.9 + rnd() * 0.9);
  // inside: the control desk along the south glass and down the west one, thrown about
  const { bench, chair, monitor, colored: col } = fittings;
  const place = (list, x, z, yaw, tilt = 0, y = 0) => {
    for (const [c, g] of list) {
      g.rotateY(yaw);
      if (tilt) g.rotateZ(tilt);
      g.translate(x, y1 + y, z);
      put('furn', W(col(g, c)));
    }
  };
  const xm = lerp(x0, x1, 0.62);
  place(bench(4.2, { shelf: false }), xm, z1 - 0.75, Math.PI, 0.04);
  place(bench(3.0, { shelf: false }), x0 + 0.75, -17.9, -Math.PI / 2, -0.06);
  for (const [x, z, yaw, on] of [[xm - 1.3, z1 - 0.9, Math.PI, true], [xm + 0.6, z1 - 0.82, Math.PI - 0.2, false], [x0 + 0.9, -17.2, -Math.PI / 2 + 0.3, true]]) {
    const m = monitor(on);
    place(m.g, x, z, yaw, 0, 0.9);
    if (m.screen) { m.screen.rotateY(yaw).translate(x, y1 + 0.9, z); put('screen', W(col(m.screen, new THREE.Color(0.9, 0.12, 0.08)))); }
  }
  place(monitor(false).g.map(([c, g]) => [c, g.rotateX(1.35)]), x1 - 0.8, z1 - 0.7, 0.4, 0, 0.02); // knocked flat
  place(chair(true), xm - 0.6, -17.2, 0.7);
  place(chair(false), x1 - 1.3, -17.8, 2.3);
  place(chair(true), x0 + 0.6, z1 - 0.45, -0.6); // rolled to the broken corner, on its side
  // knee braces from the walls under the slab (above the ledge's walkable air); the one nearest
  // the free corner snapped and hangs
  const brace = (a, b, r = 0.05) => { const d = V(b).sub(V(a)); return new THREE.CylinderGeometry(r, r, d.length(), 8).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate(...V(a).add(V(b)).multiplyScalar(0.5).toArray()); };
  put('frame', W(brace([x1 - 0.02, 4.5, -15.6], [x1 - 1.3, y0 - 0.01, -15.6])));
  for (const x of [x0 + 1.4, x0 + 3.2]) {
    const g = brace([x, 4.5, z0 + 0.02], [x, y0 - 0.01, z0 + 1.3]);
    put('frame', x > x0 + 2 ? bend(g, [x, 4.5, z0 + 0.02], [1, 0, 0], -0.55, () => true) : W(g)); // one snapped
  }
  // a deck plate torn up from the slab edge, hanging off the corner, and cables from the soffit
  const hp = gridGeo(6, 4, (s, t) => [x0 + 0.3 + s * 1.1, y1, z1 - 0.05 - t * 0.7], [0, 1, 0]);
  bend(hp, [x0 + 0.3, y1, z1 - 0.05], [1, 0, 0], 1.1, () => true);
  put('deck', W(hp));
  for (let i = 0; i < 9; i++) {
    const onWest = i % 2, t = lerp(0.25, 0.95, rnd()), x = onWest ? x0 + 0.08 : lerp(x0, x1, t), z = onWest ? lerp(z0, z1, t) : z1 - 0.08;
    const top = y0 - sagAt(x, z) + 0, bottom = Math.max(4.47, top - 0.25 - rnd() * 0.5), dx = (rnd() - 0.5) * 0.3;
    put('wire', wire([[x, top + 0.02, z], [x + dx * 0.4, lerp(top, bottom, 0.6), z + (rnd() - 0.5) * 0.2], [x + dx, bottom, z + (rnd() - 0.5) * 0.3]], 0.01 + rnd() * 0.01, WIRE_COLORS[Math.floor(rnd() * WIRE_COLORS.length)]));
  }
  // the alarm beacon on the north wall, its lens animated (role 'alarm')
  const [ax, ay, az] = CTRL.alarm;
  put('frame', W(box([ax - 0.02, ay - 0.14, az - 0.2], [ax + 0.2, ay + 0.14, az + 0.2])));
  put('alarm', W(new THREE.SphereGeometry(0.12, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateZ(-Math.PI / 2).translate(ax + 0.2, ay, az)));
  // glass all over the ledge under the front (flat, under 1 cm), and on the slab
  const ledge = level.solids.find((s) => s.id === 'deck.ledge');
  for (let i = 0; i < 70; i++) {
    const r = i < 6 ? 0.08 + rnd() * 0.12 : 0.015 + rnd() ** 2 * 0.05, k = i < 6 ? 4 : 3 + Math.floor(rnd() * 3), a0 = rnd() * TAU;
    const nearWest = rnd() < 0.45, x = nearWest ? x0 - rnd() ** 1.6 * 1.8 + 0.4 : lerp(x0, x1 - 0.3, rnd()), z = nearWest ? lerp(z0 + 0.3, z1, rnd()) : clamp(z1 + rnd() ** 1.6 * 1.4 - 0.3, z0, (ledge?.max[2] ?? -14) - 0.1);
    const pts = Array.from({ length: k }, (_, j) => { const a = a0 + (j / k) * TAU + (rnd() - 0.5) * 0.7, rr = r * (0.35 + rnd() * 0.65); return new THREE.Vector2(z + Math.sin(a) * rr, x + Math.cos(a) * rr); });
    const [caps, edges] = splitGroups(slab(new THREE.Shape(pts), 1, (ledge?.max[1] ?? 2.2) + 0.001, 0.006));
    glass.caps.push(caps); glass.edges.push(edges);
  }
}

// Pit side walls: the hull's lower edge torn, petals curling out and down.
function pitWalls(b, put) {
  const rnd = rng(seedOf('pitwalls'));
  for (const x of [b.min[0], b.max[0]]) {
    const s = Math.sign(x);
    for (let z = b.min[2]; z < b.max[2] - 0.3;) {
      const w = 0.3 + rnd() * 0.6, base = [0, 0.5, 1].map((k) => [x + s * 0.1, b.min[1] + 0.02, z + w * k]);
      if (rnd() < 0.8) put('plate', petal(base, [0, -1, 0], [s, 0, 0], 0.3 + rnd() * 0.9, 0.8 + rnd() * 1.6, rnd));
      z += w + rnd() * 0.2;
    }
  }
}

// ---------- materials: soot and heat staining that radiates from the blast ----------
const SOOT_COMMON = `uniform vec4 uBlast; uniform vec4 uHoles[HOLES]; uniform sampler2D uBurn; uniform float uSootK;
varying vec3 vSootPos; varying vec3 vSootN;
float sootH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float sootN(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(sootH(i), sootH(i + vec3(1, 0, 0)), f.x), mix(sootH(i + vec3(0, 1, 0)), sootH(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(sootH(i + vec3(0, 0, 1)), sootH(i + vec3(1, 0, 1)), f.x), mix(sootH(i + vec3(0, 1, 1)), sootH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`;
const SOOT_MAP = `#include <map_fragment>
  vec3 sp = vSootPos;
  bool sflat = abs(vSootN.y) > 0.6;
  vec2 suv = sflat ? sp.xz : vec2(sp.x + sp.z, sp.y); // streaks run up the walls
  vec3 sq = sflat ? sp : sp * vec3(1.0, 0.3, 1.0); // soot plumes stretch upwards on walls
  float sn = sootN(sq * 0.6 + sootN(sq * 1.7) * 1.6) * 0.65 + sootN(sq * 3.3) * 0.35; // warped, blotchy
  vec3 burnt = texture2D(uBurn, suv * vec2(0.21, 0.09)).rgb;
  float s = 1.0 - distance(sp, uBlast.xyz) / uBlast.w;
  for (int i = 0; i < HOLES; i++) s = max(s, 1.0 - distance(sp, uHoles[i].xyz) / uHoles[i].w);
  vec3 rel = sp - uBlast.xyz; // radial blast rays across the floor
  s += vSootN.y > 0.6 ? 0.45 * (sootN(vec3(atan(rel.z, rel.x) * 11.0, length(rel.xz) * 0.15, 0.0)) - 0.5) : 0.0;
  float near = clamp(s * 2.5 + 0.1, 0.0, 1.0); // noise only near the blast and holes: the rest of the lab stays clean
  s = smoothstep(0.15, 0.95, s * uSootK + ((sn - 0.5) * (sflat ? 0.3 : 0.9) + (0.35 - burnt.r) * 0.4) * near);
  vec3 stain = mix(vec3(dot(burnt, vec3(0.33))), burnt, 0.45) * 1.7; // heat-dulled, faintly rusty
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * stain, smoothstep(0.08, 0.45, s));
  float temper = smoothstep(0.22, 0.42, s) * (1.0 - smoothstep(0.45, 0.65, s));
  diffuseColor.rgb *= mix(vec3(1.0), vec3(1.08, 0.97, 0.85), temper);
  float sootAmt = smoothstep(0.38, 0.92, s);
  diffuseColor.rgb *= 1.0 - 0.88 * sootAmt;`;

function addSoot(m, u, holes) {
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSootPos; varying vec3 vSootN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSootPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vSootN = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n#define HOLES ${holes}\n${SOOT_COMMON}`)
      .replace('#include <map_fragment>', SOOT_MAP)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.97, sootAmt);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - 0.85 * sootAmt;');
  };
  m.customProgramCacheKey = () => `hull-soot-${holes}`;
  return m;
}

/**
 * createHull(level, { materials, loadTexture, low, handoff }) → { root, update(dt), dispose(), handoff }.
 * handoff: roles (e.g. 'furn', 'screen', 'wire', 'lamp', 'glass') not meshed here but returned as
 * { parts, glass } for the lab kit to merge into its own meshes (fewer draw calls).
 * materials: the chamber's (deck, machine and seam maps are shared, not reloaded).
 */
export function createHull(level, { materials: mats, loadTexture = defaultLoader(), low = false, calm = low, handoff = [] } = {}) {
  const root = new THREE.Group();
  root.name = 'hull';
  const textures = [];
  const tex = (url, srgb) => {
    const t = loadTexture(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    textures.push(t);
    return t;
  };
  const maps = (spec) => Object.fromEntries(Object.entries(spec).map(([slot, url]) => [slot, tex(url, slot === 'map')]));
  const breaches = level.breaches ?? [];
  const holes = breaches.map((b) => {
    const c = b.min.map((v, k) => (v + b.max[k]) / 2), size = Math.hypot(b.max[0] - b.min[0], b.max[2] - b.min[2], b.max[1] - b.min[1]);
    return new THREE.Vector4(...c, b.kind === 'floor' ? 0.1 : Math.max(2.2, size * 0.5)); // the floor is covered by the blast itself
  });
  const u = {
    uBlast: { value: new THREE.Vector4(...level.blast.position, level.blast.radius * 0.8) },
    uHoles: { value: holes.length ? holes : [new THREE.Vector4(0, -100, 0, 0.1)] },
    uBurn: { value: tex(HULL_TEXTURES.burn, true) },
    uSootK: { value: 1.1 },
  };
  const H = u.uHoles.value.length;
  const plateMaps = maps(HULL_TEXTURES.plate);
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const M = {
    // painted gunmetal plating: clearly darker and bluer than the white host finish
    // lab enamel: pale cool grey, so the white hosts still lead but the room reads clean
    plate: addSoot(std({ name: 'hull.plate', ...plateMaps, color: 0xc2cad2, roughness: 0.85, metalness: 0.45 }), u, H),
    frame: addSoot(std({ name: 'hull.frame', map: mats.machine.map, normalMap: mats.machine.normalMap, roughnessMap: mats.machine.roughnessMap, metalnessMap: mats.machine.metalnessMap, color: 0x5d636c, roughness: 0.85, metalness: 0.8 }), u, H),
    deck: addSoot(std({ name: 'hull.deck', map: mats.deck.map, normalMap: mats.deck.normalMap, roughnessMap: mats.deck.roughnessMap, metalnessMap: mats.deck.metalnessMap, aoMap: mats.deck.aoMap, color: 0xd0d4d8, roughness: 1, metalness: 1 }), u, H),
    foil: addSoot(std({ name: 'hull.foil', ...maps(HULL_TEXTURES.foil), color: 0x6f5c3c, roughness: 0.8, metalness: 0.85 }), u, H),
    hazard: addSoot(std({ name: 'hull.hazard', ...maps(HULL_TEXTURES.hazard), roughness: 0.8, metalness: 0.3 }), u, H),
    wire: std({ name: 'hull.wire', vertexColors: true, roughness: 0.55, metalness: 0.1 }),
    crack: new THREE.MeshBasicMaterial({ name: 'hull.crack', color: 0x020202, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    glow: new THREE.MeshBasicMaterial({ name: 'hull.glow', vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    lamp: new THREE.MeshBasicMaterial({ name: 'hull.lamp', vertexColors: true, toneMapped: false }), // light panels, trim
    flicker: new THREE.MeshBasicMaterial({ name: 'hull.flicker', vertexColors: true, toneMapped: false }), // the failing panel
    alarm: new THREE.MeshBasicMaterial({ name: 'hull.alarm', color: 0xff2a14, toneMapped: false }), // TEST CONTROL's beacon
    screen: new THREE.MeshBasicMaterial({ name: 'hull.screen', vertexColors: true, toneMapped: false }),
    furn: std({ name: 'hull.furn', vertexColors: true, roughness: 0.55, metalness: 0.15 }),
    seam: mats.seam,
  };
  M.foil.normalScale.setScalar(2.5);

  const all = hullParts(level, { low }), give = new Set(handoff);
  const parts = all.parts.filter(([r]) => !give.has(r)), glass = give.has('glass') ? { caps: [] } : all.glass;
  const out = { parts: all.parts.filter(([r]) => give.has(r)), glass: give.has('glass') ? all.glass : null };
  const geos = [];
  const merge = (list, tile) => {
    const flat = list.map((g) => {
      const f = g.index ? g.toNonIndexed() : g;
      if (f !== g) g.dispose();
      for (const k of Object.keys(f.attributes)) if (!['position', 'normal', 'color'].includes(k)) f.deleteAttribute(k);
      if (!f.attributes.normal) f.computeVertexNormals();
      return f;
    });
    const out = boxUV(mergeGeometries(flat), tile);
    flat.forEach((g) => g.dispose());
    geos.push(out);
    return out;
  };
  for (const [role, list] of Map.groupBy(parts, ([r]) => r)) {
    const mesh = new THREE.Mesh(merge(list.map(([, g]) => g), HULL_TILE[role] ?? 1), M[role]);
    mesh.name = `hull.${role}`;
    mesh.castShadow = !['glow', 'crack', 'wire', 'foil', 'hazard', 'lamp', 'flicker', 'alarm', 'screen', 'deck', 'furn'].includes(role);
    mesh.receiveShadow = role !== 'glow';
    root.add(mesh);
  }
  if (glass.caps.length) {
    // faint tinted faces with fresnel; the broken edges show the glass thickness, denser and greener
    const faceMat = createGlassMaterial({ lab: true }), edgeMat = createGlassMaterial({ edge: true });
    faceMat.opacity = 0.08;
    const faces = new THREE.Mesh(merge(glass.caps, 1), faceMat), edges = new THREE.Mesh(merge(glass.edges, 1), edgeMat);
    faces.name = 'hull.glass';
    edges.name = 'hull.glassEdges';
    const lg = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(glass.lines.flat(), 3));
    lg.setAttribute('color', new THREE.Float32BufferAttribute(glass.shade.flatMap((c) => [c * 0.92, c * 0.98, c]), 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ name: 'hull.glassLines', vertexColors: true, transparent: true, opacity: 0.85 }));
    lines.name = 'hull.glassLines';
    for (const [o, k] of [[faces, 0], [edges, 1], [lines, 2]]) { o.renderOrder = GLASS_RENDER_ORDER + k; o.castShadow = false; }
    geos.push(lg);
    root.add(faces, edges, lines);
  }
  // fire under the floor: orange light from the pit onto the torn edges (no shadows)
  const pit = new THREE.PointLight(0xff6a24, 0, 13, 2);
  pit.name = 'light.pitFire';
  pit.position.set(level.blast.position[0], -1.8, level.blast.position[2]);
  root.add(pit);
  // TEST CONTROL's alarm: a red pulse in the torn room (smooth, under 1 Hz; calm: a slow glow)
  const alarm = new THREE.PointLight(0xff2a14, 0, 11, 2);
  alarm.name = 'light.ctrlAlarm';
  alarm.position.set(CTRL.alarm[0] + 1.6, CTRL.alarm[1] - 1.2, CTRL.alarm[2]);
  if (level.solids.some((s) => s.id === 'ctrl.floor')) root.add(alarm);

  let t = 0;
  return {
    root,
    handoff: out,
    update(dt = 0) {
      t += dt;
      const f = 0.82 + 0.1 * Math.sin(t * 2.1) * Math.sin(t * 0.73 + 1) + 0.08 * Math.sin(t * 11.3) * Math.sin(t * 3.7);
      M.glow.color.setScalar(f);
      pit.intensity = 90 * f;
      // failing panels: steady, then a short stutter of smooth dips (<= 3 a second)
      M.flicker.color.setScalar(0.04 + 0.86 * flickerLevel(t, 1, calm));
      // alarm: a smooth red pulse at 0.8 Hz, never fully dark
      const a = calm ? 0.55 : 0.5 - 0.5 * Math.cos(t * TAU * 0.8);
      M.alarm.color.setRGB(0.25 + 1.1 * a, 0.03 + 0.1 * a, 0.02);
      alarm.intensity = 4 + 26 * a;
    },
    dispose() {
      for (const g of geos) g.dispose();
      for (const t2 of textures) t2.dispose();
      root.traverse((o) => { for (const m of [o.material ?? []].flat()) if (m !== mats.seam) m.dispose(); });
    },
  };
}
