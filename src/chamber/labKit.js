import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { defaultLoader } from './materials.js';
import { createGlassMaterial, GLASS_RENDER_ORDER } from './glass.js';
import { PAD_SOCKET } from './props.js';

// Lab kit: the ship's research-deck architecture, built from a level's own box solids, so any
// chamber can be a run of corridors, lab rooms and halls instead of one box. Render only: the
// solids stay the collision, and relief stays within a few cm of a solid face where anyone walks.
//
// Level data it reads (all optional):
//   spaces: [{ id, min, max, hull?, sealed?, guide? }]  air volumes. Every wall/deck/ceiling face
//     that bounds a space is dressed: inset wall panels on a recessed seam grid with a kick plate
//     and ribs, plated floors with edge trims (and a drain channel in corridors), coffered
//     ceilings with beams and light troughs. hull: true leaves the space's own faces to another
//     renderer (Breach's hull.js) but still dresses kit solids inside it. sealed: nobody walks in
//     (heavier damage allowed). guide: amber guide strips along the floor edges.
//   solids: { kit: true } are the kit's (other renderers skip them); { custom: true } are left to
//     the chamber. Glass solids with kit: true become framed glass walls (glassPartition),
//     solid.glass = { state: 'intact' | 'cracked' | 'shattered', bays, seed, cracks (cracked:
//     panes struck), blown / snap / bow (shattered: share of panes gone, snapped mullions, bow) }.
//   solids with door: { face: [x, y, z] } (custom: true) are drawn as a sealed bulkhead door on
//     that face (sealedDoor): frame, two leaves, a red status lamp; label it with a sign.
//   solids with dress: true (e.g. a freestanding host panel) get kit panelling on all faces but
//     their host faces and underside (dressSolid): plinth, corner posts, a pipe chase on top.
//   moss: [{ at, r: [ra, rb], up?, seed?, lift? }]  moss patches (floor 'y' or a wall axis).
//   rooms: [{ id, kind, min, max, front, seed }]  furnished labs (furnish): kind is one of
//     'optics' | 'coatings' | 'hydro' | 'office'; front points from the room to its glass.
//
// API:
//   kitFaces(level) → [{ solid, a, sign, plane, rect, kind: 'wall'|'floor'|'ceiling', space }]
//   wallFace / floorFace / ceilingFace(face, put, ctx)   one dressed face (ctx below)
//   glassPartition(solid, put, glass, opts)                frame + panes into a glass bucket
//   furnish(room, put, ctx)                                fittings; ctx.plants collects foliage
//   sealedDoor(solid, put)                                 a shut bulkhead door on solid.door.face
//   kitParts(level, opts) → { parts: [role, geometry][], glass, plants, moss, flicker }
//   createLabKit(level, { materials, low, loadTexture, loadModel, damage, lamp, calm })
//     → { root, ready, update(dt), dispose() }
//   ctx / opts: damage(p) → 0..1 (impact damage at a point: misaligned panels, lifted plates,
//     cracked coffers, sagging ceilings, a fallen fitting); lamp(p) → 0..1 (light trough
//     brightness: 1 lit, ~0.05 dead) and flicker(p) → bool (that trough stutters).
// Roles: panel, seam, trim, floor, ceiling, lamp, flicker, furn (vertex-coloured fittings),
//   screen, moss. Glass is { caps, edges, lines, shade } (glassMeshes builds its three draws).

// splitRect and boxUV mirror index.js's (same behaviour); kept here so the kit has no import cycle
// with index.js, which imports the kit (a cycle breaks modules that read the kit at load time).
const RECT_EPS = 1e-6;
function splitRect(a, b) {
  const i = [Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.min(a[3], b[3])];
  if (i[0] >= i[1] - RECT_EPS || i[2] >= i[3] - RECT_EPS) return { inside: null, outside: [a] };
  const out = [[a[0], a[1], a[2], i[2]], [a[0], a[1], i[3], a[3]], [a[0], i[0], i[2], i[3]], [i[1], a[1], i[2], i[3]]]
    .filter((r) => r[1] - r[0] > RECT_EPS && r[3] - r[2] > RECT_EPS);
  return { inside: i, outside: out };
}
function boxUV(geometry, tile) {
  const p = geometry.attributes.position, n = geometry.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const a = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))], k = a[0] > a[1] && a[0] > a[2] ? 0 : a[1] > a[2] ? 1 : 2;
    const c = [p.getX(i), p.getY(i), p.getZ(i)];
    uv[i * 2] = c[(k + 1) % 3] / tile;
    uv[i * 2 + 1] = c[(k + 2) % 3] / tile;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

export const SHIP = { name: 'RSV HALDANE', deck: 'DECK 2', section: 'RESEARCH' }; // the vessel's identity, for signage
export const KIT_TILE = { panel: 2.5, ceiling: 2.5, floor: 1, trim: 2, moss: 0.9 };
export const KIT_ASSETS = {
  fern: 'assets/relay/breach/lab/fern_02.glb',
  moss: { map: 'assets/relay/breach/lab/moss002_baseColor.jpg', normalMap: 'assets/relay/breach/lab/moss002_normal.jpg' },
};
const TAU = Math.PI * 2, EPS = 1e-4;
export const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const V = (a) => new THREE.Vector3(...a);
export const box = (min, max) => new THREE.BoxGeometry(...min.map((v, k) => Math.max(1e-4, max[k] - v))).translate(...min.map((v, k) => (v + max[k]) / 2));
const rbox = (min, max, r) => {
  if (!(r > 0)) return box(min, max);
  const s = min.map((v, k) => Math.max(1e-4, max[k] - v));
  return new RoundedBoxGeometry(...s, 1, Math.min(r, ...s.map((x) => x / 2.01))).translate(...min.map((v, k) => (v + max[k]) / 2));
};
const colored = (g, c) => {
  const col = new THREE.Color(c), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.toArray(a, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
};
// (S+1) x (T+1) vertex grid from fn(s, t) → [x, y, z]; facing picks the front side.
function grid(S, Tn, fn, facing) {
  const pos = [], idx = [];
  for (let j = 0; j <= Tn; j++) for (let i = 0; i <= S; i++) pos.push(...fn(i / S, j / Tn));
  for (let j = 0; j < Tn; j++) for (let i = 0; i < S; i++) { const a = j * (S + 1) + i; idx.push(a, a + 1, a + S + 2, a, a + S + 2, a + S + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (facing) {
    const n = g.attributes.normal, mid = Math.floor(n.count / 2);
    if (n.getX(mid) * facing[0] + n.getY(mid) * facing[1] + n.getZ(mid) * facing[2] < 0) {
      for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
      g.setIndex(idx); g.computeVertexNormals();
    }
  }
  return g;
}

// ---------- faces: which solid faces bound which air ----------
const DRESSED = new Set(['wall', 'deck', 'ceiling']);
export function kitFaces(level) {
  const spaces = level.spaces ?? [], out = [];
  const hostSolids = new Set((level.hosts ?? []).map((h) => h.solid));
  for (const s of level.solids) {
    if (!DRESSED.has(s.surface) || s.custom || hostSolids.has(s.id) || s.id.startsWith('vestibule')) continue;
    for (let a = 0; a < 3; a++) for (const sign of [-1, 1]) {
      const plane = sign > 0 ? s.max[a] : s.min[a], u = (a + 1) % 3, v = (a + 2) % 3, done = [];
      for (const sp of spaces) {
        if (sp.hull && !s.kit) continue;
        if (plane < sp.min[a] - EPS || plane > sp.max[a] + EPS) continue;
        if (sign > 0 ? sp.max[a] <= plane + EPS : sp.min[a] >= plane - EPS) continue; // faces away from it
        let rects = [[Math.max(s.min[u], sp.min[u]), Math.min(s.max[u], sp.max[u]), Math.max(s.min[v], sp.min[v]), Math.min(s.max[v], sp.max[v])]];
        if (rects[0][1] - rects[0][0] < 0.02 || rects[0][3] - rects[0][2] < 0.02) continue;
        // covered by another solid standing on it (not glass: the frame closes that), or dressed already
        const probe = plane + sign * 0.01;
        const covers = level.solids.filter((o) => o !== s && o.surface !== 'glass' && o.surface !== 'grate' && probe > o.min[a] && probe < o.max[a]).map((o) => [o.min[u], o.max[u], o.min[v], o.max[v]]);
        // the cell pad's socket: its own collar and plate fill it (u = z, v = x on floors)
        if (a === 1 && sign > 0 && level.pad && Math.abs(plane - level.pad.position[1]) < EPS) {
          const [px, , pz] = level.pad.position, h = PAD_SOCKET / 2;
          covers.push([pz - h, pz + h, px - h, px + h]);
        }
        for (const c of [...covers, ...done]) rects = rects.flatMap((r) => splitRect(r, c).outside);
        for (const rect of rects.filter((r) => r[1] - r[0] > 0.02 && r[3] - r[2] > 0.02)) {
          done.push(rect);
          out.push({ solid: s, a, sign, plane, rect, space: sp, kind: a === 1 ? (sign > 0 ? 'floor' : 'ceiling') : 'wall' });
        }
      }
    }
  }
  return out;
}

// Face frame: P(h, y, w) with h, y the face's in-plane axes (y is up on walls, z on floors and
// ceilings) and w the offset out of the solid into the room.
function frame(f) {
  const { a, sign, plane, rect } = f, u = (a + 1) % 3, v = (a + 2) % 3;
  const H = a === 1 ? 0 : u === 1 ? v : u, Y = a === 1 ? 2 : 1;
  const r = { [u]: [rect[0], rect[1]], [v]: [rect[2], rect[3]] };
  const P = (h, y, w) => { const q = [0, 0, 0]; q[a] = plane + sign * w; q[H] = h; q[Y] = y; return q; };
  const B = (h0, h1, y0, y1, w0, w1) => { const A = P(h0, y0, w0), C = P(h1, y1, w1); return box(A.map((c, k) => Math.min(c, C[k])), A.map((c, k) => Math.max(c, C[k]))); };
  const R = (h0, h1, y0, y1, w0, w1, rad) => { const A = P(h0, y0, w0), C = P(h1, y1, w1); return rbox(A.map((c, k) => Math.min(c, C[k])), A.map((c, k) => Math.max(c, C[k])), rad); };
  const out = [0, 0, 0]; out[a] = sign;
  return { P, B, R, H, Y, h: r[H], y: r[Y], out, a, sign };
}
// Bend vertices of g picked by pick(v) about the axis through pivot.
function bend(g, pivot, axis, angle, pick = () => true) {
  const m = new THREE.Matrix4().makeTranslation(...pivot).multiply(new THREE.Matrix4().makeRotationAxis(V(axis).normalize(), angle)).multiply(new THREE.Matrix4().makeTranslation(...pivot.map((c) => -c)));
  const p = g.attributes.position, q = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { q.fromBufferAttribute(p, i); if (pick(q)) { q.applyMatrix4(m); p.setXYZ(i, q.x, q.y, q.z); } }
  g.computeVertexNormals();
  return g;
}
const fits = (lo, hi, size) => { const n = Math.max(1, Math.round((hi - lo) / size)); return Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n); };
const seedOf = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 2147483646, 7) + 1;

// ---------- walls: inset panels on a recessed seam grid, kick plate, ribs, hatches ----------
const SEAM = 0.012, PANEL_D = 0.03;
// Faces under 35 cm across (reveals, sill strips) are a plain slab.
function narrow(f, put, role) {
  const F = frame(f), [h0, h1] = F.h, [y0, y1] = F.y;
  if (Math.min(h1 - h0, y1 - y0) >= 0.35) return false;
  put(role, F.B(h0, h1, y0, y1, -0.02, 0));
  return true;
}
// Arena wall tiles only expose one bevel. Keep a closed back for shadow
// casting, but avoid the 108 triangles of a fully rounded six-sided box.
function arenaTile(F,l,r,b,t,front) {
  const vertices=[], indices=[];
  for (const [inset,z] of [[0,front-PANEL_D],[0,front-.006],[.006,front]]) {
    for(const [x,y] of [[l+inset,b+inset],[r-inset,b+inset],[r-inset,t-inset],[l+inset,t-inset]])
      vertices.push(...F.P(x,y,z));
  }
  indices.push(0,2,1,0,3,2,8,9,10,8,10,11);
  for(const base of [0,4])for(let i=0;i<4;i++){
    const a=base+i,c=base+(i+1)%4;
    indices.push(a,c,c+4,a,c+4,a+4);
  }
  if((F.a===0? -1:1)*F.sign<0)indices.reverse();
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  g.setIndex(indices);
  const flat=g.toNonIndexed();
  g.dispose();
  flat.computeVertexNormals();
  return flat;
}
export function wallFace(f, put, ctx = {}) {
  if (narrow(f, put, 'trim')) return;
  const F = frame(f), { P, B, R, H, out } = F, [h0, h1] = F.h, [y0, y1] = F.y, rnd = rng(seedOf(`${f.solid.id}${f.a}${f.sign}${h0}${y0}`));
  const floor = f.space.min[1], onFloor = Math.abs(y0 - floor) < 1e-3, walk = !f.space.sealed;
  const dmg = (h, y) => clamp(ctx.damage?.(P(h, y, 0)) ?? 0, 0, 1);
  put('seam', B(h0, h1, y0, y1, -PANEL_D - 0.012, -PANEL_D)); // dark backing the seams open onto
  const kick = onFloor ? 0.15 : 0;
  if (kick) put('trim', B(h0, h1, y0, y0 + kick, -0.02, 0.008));
  const cols = fits(h0, h1, 1.25);
  // Leave the first bay clear of the round exit casting. Put its low
  // service hatch one bay farther along, below the illuminated sign.
  const byExit = f.solid.id === 'wall.north.e' && f.a === 2 && f.sign === 1 && f.space.id === 'deck';
  // Row lines run on the room's grid (from the floor up), clipped to this face: a wall that starts
  // above the floor (over a window) must not grow panels below its own bottom edge.
  const rows = [y0 + kick];
  for (const y of [...(y1 - y0 > 1.6 && onFloor ? [floor + 1.0] : []), ...(y1 - floor > 3 ? fits(floor + 1.0, y1, 1.5).slice(1, -1) : [])])
    if (y > rows[rows.length - 1] + 0.2 && y < y1 - 0.2) rows.push(y);
  rows.push(y1);
  for (let i = 0; i < cols.length - 1; i++) {
    for (let j = 0; j < rows.length - 1; j++) {
      const a0 = cols[i] + SEAM / 2, a1 = cols[i + 1] - SEAM / 2, b0 = rows[j] + SEAM / 2, b1 = rows[j + 1] - SEAM / 2;
      if (a1 - a0 < 0.05 || b1 - b0 < 0.05) continue;
      const d = dmg((a0 + a1) / 2, (b0 + b1) / 2), roll = rnd(), high = b0 > floor + 2.35;
      const shove = (rnd() - 0.5) * 0.04 * d, front = Math.min(walk && !high ? 0.012 : 0.04, Math.max(-0.02, shove));
      // knocked off its fixings and hanging from its top edge (over head height, or in a sealed lab)
      if (d > 0.45 && roll < 0.08 * d && (high || !walk)) {
        const g = R(a0, a1, b0, b1, -PANEL_D, 0, 0.006), top = P((a0 + a1) / 2, b1, 0), ax = [0, 0, 0]; ax[H] = 1;
        put('panel', bend(g, top, ax, (0.25 + rnd() * 0.35) * (f.sign * (f.a === 0 ? -1 : 1))));
        put('wire', colored(new THREE.CylinderGeometry(0.006, 0.006, 0.5, 5).translate(...P(lerp(a0, a1, 0.3), b1 - 0.2, -0.02)), 0x1c1d20));
        continue;
      }
      if (roll < 0.1 && j === rows.length - 2 && b1 - b0 > 0.6) { // louvred vent
        put('trim', B(a0, a1, b0, b1, -PANEL_D, -0.008));
        for (let y = b0 + 0.08; y < b1 - 0.06; y += 0.07) put('panel', B(a0 + 0.06, a1 - 0.06, y, y + 0.035, -0.02, -0.002));
        continue;
      }
      const g = ctx.arena ? arenaTile(F,a0,a1,b0,b1,front-(roll>.85?.012:0)) : R(a0, a1, b0, b1, -PANEL_D + (roll > 0.85 ? -0.012 : 0), front - (roll > 0.85 ? 0.012 : 0), 0.006);
      if (d > 0.15) { // knocked out of true: a twist about the panel's own middle
        const ax = [0, 0, 0]; ax[rnd() < 0.5 ? H : 1] = 1;
        bend(g, P((a0 + a1) / 2, (b0 + b1) / 2, 0), ax, (rnd() - 0.5) * 0.03 * d);
      }
      put('panel', g);
      const hatch = byExit && j === 0 && i < 2 ? i === 1 : roll > 0.9;
      if (hatch && b1 - b0 > 0.5 && a1 - a0 > 0.6) { // service hatch: inset frame and a pull
        const m = 0.1;
        put('trim', B(a0 + m, a1 - m, b0 + m, b0 + m + 0.012, front, front + 0.004)); put('trim', B(a0 + m, a1 - m, b1 - m - 0.012, b1 - m, front, front + 0.004));
        put('trim', B(a0 + m, a0 + m + 0.012, b0 + m, b1 - m, front, front + 0.004)); put('trim', B(a1 - m - 0.012, a1 - m, b0 + m, b1 - m, front, front + 0.004));
        put('trim', B((a0 + a1) / 2 - 0.08, (a0 + a1) / 2 + 0.08, b1 - m - 0.08, b1 - m - 0.05, front, front + 0.018));
      }
    }
    // a rib every third seam on long walls, under 3 cm proud
    if (i && i % 3 === 0 && h1 - h0 > 4.5) put('trim', B(cols[i] - 0.05, cols[i] + 0.05, y0 + kick, y1, -0.01, 0.024));
  }
  // a cove light line along the top of tall walls (dim; lamp() decides)
  if (y1 - floor > 3 && ctx.lamp) {
    const l = ctx.lamp(P((h0 + h1) / 2, y1 - 0.2, 0));
    put('lamp', colored(B(byExit ? cols[1] : h0, h1, y1 - 0.22, y1 - 0.2, 0, 0.01), new THREE.Color(1.1, 1.2, 1.25).multiplyScalar(l)));
  }
}

// ---------- floors: plates on a seam grid, edge trims, a drain channel down corridors ----------
export function floorFace(f, put, ctx = {}) {
  if (narrow(f, put, 'trim')) return;
  const F = frame(f), { P, B, R } = F, [x0, x1] = F.h, [z0, z1] = F.y, rnd = rng(seedOf(`${f.solid.id}floor${x0}${z0}`)), walk = !f.space.sealed;
  const size = ctx.plate ?? 1.0;
  put('seam', B(x0, x1, z0, z1, -0.035, -0.022));
  // corridor drain: along the long axis, a hand from one wall
  const along = x1 - x0 < z1 - z0, long = Math.max(x1 - x0, z1 - z0), wide = Math.min(x1 - x0, z1 - z0);
  const drain = ctx.drain !== false && long > 2.5 * wide && wide > 2 && wide < 6 ? (along ? x1 - 0.42 : z1 - 0.42) : null;
  const xs = fits(x0, x1, size), zs = fits(z0, z1, size);
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
    let a0 = xs[i] + 0.005, a1 = xs[i + 1] - 0.005, b0 = zs[j] + 0.005, b1 = zs[j + 1] - 0.005;
    if (drain != null) { // plates stop at the channel
      if (along) { if (a1 > drain - 0.1 && a0 < drain + 0.1) { if ((a0 + a1) / 2 < drain) a1 = drain - 0.1; else a0 = drain + 0.1; } }
      else if (b1 > drain - 0.1 && b0 < drain + 0.1) { if ((b0 + b1) / 2 < drain) b1 = drain - 0.1; else b0 = drain + 0.1; }
      if (a1 - a0 < 0.05 || b1 - b0 < 0.05) continue;
    }
    const d = clamp(ctx.damage?.(P((a0 + a1) / 2, (b0 + b1) / 2, 0)) ?? 0, 0, 1), roll = rnd();
    if (d > 0.55 && roll < 0.1 * d && (a1 - a0) * (b1 - b0) > 0.3) { // plate gone: sub-floor and a pipe under it
      put('seam', B(a0, a1, b0, b1, -0.09, -0.08));
      put('trim', B(a0, a1, lerp(b0, b1, 0.4), lerp(b0, b1, 0.4) + 0.08, -0.08, -0.03));
      continue;
    }
    // lifted at a seam: one corner sprung up (under 2.5 cm where people walk)
    if (d > 0.2 && roll < 0.35 * d) {
      const lift = (walk ? 0.022 : 0.06) * (0.4 + 0.6 * rnd()) * d, cs = rnd() < 0.5 ? 0 : 1, ct = rnd() < 0.5 ? 0 : 1;
      put('floor', grid(4, 4, (s, t) => P(lerp(a0, a1, s), lerp(b0, b1, t), lift * Math.max(0, 1 - Math.hypot(s - cs, t - ct)) ** 2), F.out));
      put('seam', B(a0, a1, b0, b1, -0.02, -0.001));
      continue;
    }
    put('floor', R(a0, a1, b0, b1, -0.02, 0, 0)); // plain boxes: a 4 mm round reads as nothing underfoot
    if (d > 0.3 && roll > 1 - 0.4 * d) crack(put, rnd, P, a0, a1, b0, b1, F.out);
  }
  // raised edge trims round the face (6 mm), amber guide strips in them if the space wants
  for (const [a0, a1, b0, b1] of [[x0, x1, z0, z0 + 0.05], [x0, x1, z1 - 0.05, z1], [x0, x0 + 0.05, z0, z1], [x1 - 0.05, x1, z0, z1]]) put('trim', B(a0, a1, b0, b1, -0.01, 0.006));
  // amber guide strips set in the long edges, dashed (space.guide = their brightness)
  const guide = f.space.guide;
  if (guide && long > 2.5 * wide) {
    const [l0, l1] = along ? [z0, z1] : [x0, x1];
    for (const e of along ? [x0 + 0.025, x1 - 0.025] : [z0 + 0.025, z1 - 0.025]) for (let t = l0 + 0.3; t < l1 - 0.5; t += 0.6) {
      const g = along ? B(e - 0.012, e + 0.012, t, t + 0.3, 0.006, 0.0072) : B(t, t + 0.3, e - 0.012, e + 0.012, 0.006, 0.0072);
      put('lamp', colored(g, new THREE.Color(1.0, 0.45, 0.1).multiplyScalar(guide)));
    }
  }
  if (drain != null) {
    const [c0, c1] = [drain - 0.09, drain + 0.09];
    const [ax0, ax1, az0, az1] = along ? [c0, c1, z0, z1] : [x0, x1, c0, c1];
    put('seam', B(ax0, ax1, az0, az1, -0.08, -0.07));
    for (let t = along ? z0 + 0.06 : x0 + 0.06; t < (along ? z1 : x1) - 0.04; t += 0.05) put('trim', along ? B(c0, c1, t, t + 0.018, -0.012, -0.002) : B(t, t + 0.018, c0, c1, -0.012, -0.002));
  }
}
// A hairline crack across a plate (dark ribbon 1 mm proud).
function crack(put, rnd, P, a0, a1, b0, b1, out) {
  let p = [lerp(a0, a1, rnd()), b0], ang = Math.PI / 2 + (rnd() - 0.5) * 0.8;
  const pts = [p];
  while (pts.length < 14) {
    ang += (rnd() - 0.5) * 0.7;
    p = [p[0] + Math.cos(ang) * 0.09, p[1] + Math.sin(ang) * 0.09];
    if (p[0] < a0 || p[0] > a1 || p[1] < b0 || p[1] > b1) break;
    pts.push(p);
  }
  if (pts.length < 3) return;
  const g = grid(pts.length - 1, 1, (s, t) => { const i = Math.round(s * (pts.length - 1)); return P(pts[i][0] + (t - 0.5) * 0.006, pts[i][1], 0.0012); }, out);
  put('seam', g);
}

// ---------- ceilings: coffers between beams, light troughs, a duct, sag and a fallen fitting ----------
export function ceilingFace(f, put, ctx = {}) {
  if (narrow(f, put, 'trim')) return;
  const F = frame(f), { P, B, R } = F, [x0, x1] = F.h, [z0, z1] = F.y, rnd = rng(seedOf(`${f.solid.id}ceil${x0}${z0}`));
  const along = x1 - x0 < z1 - z0;
  const xs = fits(x0, x1, along ? (x1 - x0) / Math.max(1, Math.round((x1 - x0) / 2)) : 1.6), zs = fits(z0, z1, along ? 1.6 : (z1 - z0) / Math.max(1, Math.round((z1 - z0) / 2)));
  put('seam', B(x0, x1, z0, z1, -0.14, -0.12));
  const dmgAt = (x, z) => clamp(ctx.damage?.(P(x, z, 0)) ?? 0, 0, 1);
  // sag: the section nearest the impact drops between its beams (render only, above head height)
  const sag = (x, z) => { const d = dmgAt(x, z); return d > 0.35 ? (d - 0.35) * 0.35 : 0; };
  const warp = (g) => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const q = [p.getX(i), p.getY(i), p.getZ(i)]; p.setY(i, q[1] - sag(q[0], q[2])); } g.computeVertexNormals(); return g; };
  let fallen = !ctx.fallen;
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
    const a0 = xs[i] + 0.06, a1 = xs[i + 1] - 0.06, b0 = zs[j] + 0.06, b1 = zs[j + 1] - 0.06, cx = (a0 + a1) / 2, cz = (b0 + b1) / 2;
    const trough = (along ? (j % 2 === 1) : (i % 2 === 1)) && a1 - a0 > 0.6 && b1 - b0 > 0.6;
    const d = dmgAt(cx, cz);
    if (trough) { // recessed light trough: deep box, white diffuser, its brightness from lamp()
      put('seam', B(a0, a1, b0, b1, -0.12, -0.1));
      const m = 0.18, l = ctx.lamp ? ctx.lamp(P(cx, cz, 0)) : 1, flick = ctx.flicker?.(P(cx, cz, 0));
      const lens = B(a0 + m, a1 - m, b0 + m, b1 - m, -0.1, -0.095);
      if (!fallen && d > 0.25 && rnd() < 0.5) { // the fitting dropped out and hangs off one end on its cables
        fallen = true;
        const g = mergeGeometries([B(a0 + m - 0.04, a1 - m + 0.04, b0 + m - 0.04, b1 - m + 0.04, -0.1, -0.03), lens.clone()].map((x) => x.toNonIndexed()));
        const pivot = P(a0 + m, b0 + m, -0.06), ax = along ? [1, 0, 0] : [0, 0, 1];
        bend(g, pivot, ax, (along ? -1 : 1) * 0.75);
        put('trim', g);
        put('wire', colored(new THREE.CylinderGeometry(0.005, 0.005, 0.9, 5).translate(...P(a1 - m, b1 - m, 0.35)), 0x111214));
        continue;
      }
      put(flick ? 'flicker' : 'lamp', colored(lens, new THREE.Color(1.0, 1.04, 1.08).multiplyScalar(l)));
      for (const [p0, p1, q0, q1] of [[a0, a1, b0, b0 + m], [a0, a1, b1 - m, b1], [a0, a0 + m, b0 + m, b1 - m], [a1 - m, a1, b0 + m, b1 - m]]) put('ceiling', warp(B(p0, p1, q0, q1, -0.1, -0.08)));
      continue;
    }
    // coffer: a recessed panel, alternate ones a step deeper so the lid isn't one plane
    const deep = (i + j) % 2 ? 0.04 : 0;
    const g = warp(grid(3, 3, (s, t) => P(lerp(a0, a1, s), lerp(b0, b1, t), -0.06 - deep), F.out));
    put('ceiling', g);
    if (d > 0.3 && rnd() < d) crack(put, rnd, (x, z, w) => { const q = P(x, z, -0.058 - deep); q[1] -= sag(x, z); return q; }, a0, a1, b0, b1, F.out);
  }
  // beams on every grid line: 14 cm deep, bent down where the section sags
  for (const x of xs) put('trim', warp(new THREE.BoxGeometry(0.1, 0.14, z1 - z0, 1, 1, 12).translate(...P(x, (z0 + z1) / 2, 0.07 - 0.14 / 2 + 0.07)).translate(0, 0, 0)));
  for (const z of zs) put('trim', warp(new THREE.BoxGeometry(x1 - x0, 0.14, 0.1, 12, 1, 1).translate(...P((x0 + x1) / 2, z, 0.07))));
  // a duct along long ceilings, tucked against one side
  if (Math.max(x1 - x0, z1 - z0) > 6 && Math.min(x1 - x0, z1 - z0) > 3) {
    const o = 0.55, [d0, d1] = along ? [x0 + o - 0.25, x0 + o + 0.25] : [z0 + o - 0.25, z0 + o + 0.25];
    put('trim', along ? B(d0, d1, z0, z1, 0.14, 0.42) : B(x0, x1, d0, d1, 0.14, 0.42));
    for (let t = (along ? z0 : x0) + 0.8; t < (along ? z1 : x1) - 0.4; t += 1.6) put('seam', along ? B(d0 - 0.02, d1 + 0.02, t, t + 0.04, 0.13, 0.43) : B(t, t + 0.04, d0 - 0.02, d1 + 0.02, 0.13, 0.43));
  }
}

// ---------- glass walls ----------
// Spiderweb cracks round c inside poly → line segments.
const pointIn = (poly, h, y) => { let r = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (yi > y !== yj > y && h < ((xj - xi) * (y - yi)) / (yj - yi) + xi) r = !r; } return r; };
function web(c, poly, rnd, seg, dense = 1) {
  // every impact its own: ray count, ray reach (some stop short, some wander), ring count and
  // spacing (a random geometric run), ring completeness, branching
  const rays = Math.round((5 + rnd() * 11) * dense), ends = [], wob = 0.05 + rnd() * 0.25, a0 = rnd() * TAU;
  for (let i = 0; i < rays; i++) {
    const a = a0 + (i / rays) * TAU + (rnd() - 0.5) * (TAU / rays) * 0.8;
    let r = 0.02;
    while (r < 4 && pointIn(poly, c[0] + Math.cos(a) * (r + 0.03), c[1] + Math.sin(a) * (r + 0.03))) r += 0.03;
    r *= rnd() < 0.35 ? 0.25 + rnd() * 0.5 : 1; // a short ray
    const steps = 2 + Math.floor(rnd() * 4);
    let p = c, ang = a;
    for (let k = 1; k <= steps; k++) {
      ang += (rnd() - 0.5) * wob;
      const rr = (r * k) / steps, q = [c[0] + Math.cos(ang) * rr, c[1] + Math.sin(ang) * rr];
      seg(p, q, 0.4 - (k / steps) * 0.18); p = q;
      if (rnd() < 0.18 * dense) { const ba = ang + (rnd() < 0.5 ? 1 : -1) * (0.3 + rnd() * 0.5), bl = r * (0.1 + rnd() * 0.25); seg(q, [q[0] + Math.cos(ba) * bl, q[1] + Math.sin(ba) * bl], 0.2); }
    }
    ends.push([a, r]);
  }
  const rings = Math.floor(rnd() * 4) + (dense > 1 ? 2 : 1), r0 = 0.02 + rnd() * 0.06, k = 1.5 + rnd() * 1.2, full = 0.4 + rnd() * 0.55;
  for (let j = 0; j < rings; j++) for (let i = 0; i < rays; i++) {
    const [a, r] = ends[i], [b2, r2] = ends[(i + 1) % rays], rr = r0 * k ** j * (0.75 + 0.5 * rnd());
    if (rr < r && rr < r2 && rnd() < full) seg([c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr], [c[0] + Math.cos(b2) * rr * (0.8 + 0.4 * rnd()), c[1] + Math.sin(b2) * rr * (0.8 + 0.4 * rnd())], 0.26);
  }
}
// One long fracture from an edge across the pane, forking: a pane that took a bending load.
function fracture(poly, rnd, seg) {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]), [a, b, c0, c1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const start = rnd() < 0.5 ? [lerp(a, b, rnd()), rnd() < 0.5 ? c0 : c1] : [rnd() < 0.5 ? a : b, lerp(c0, c1, rnd())];
  const go = (p, ang, len, depth) => {
    let q = p;
    for (let i = 0; i < 8 && len > 0; i++) {
      ang += (rnd() - 0.5) * 0.5; const l = len / (8 - i) * (0.6 + rnd() * 0.8), n = [q[0] + Math.cos(ang) * l, q[1] + Math.sin(ang) * l];
      if (!pointIn(poly, ...n)) break;
      seg(q, n, 0.42 - depth * 0.12); len -= l;
      if (depth < 2 && rnd() < 0.3) go(n, ang + (rnd() < 0.5 ? 1 : -1) * (0.4 + rnd() * 0.6), len * 0.5, depth + 1);
      q = n;
    }
  };
  go(start, Math.atan2((c0 + c1) / 2 - start[1], (a + b) / 2 - start[0]) + (rnd() - 0.5) * 1.2, Math.hypot(b - a, c1 - c0) * (0.7 + rnd() * 0.5), 0);
}
// Tempered glass gone to dice: short jittered cells all over (or a patch of it).
function craze(poly, rnd, seg, patch = 1) {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]), [a, b, c0, c1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const cell = 0.07 + rnd() * 0.08, cx = lerp(a, b, rnd()), cy = lerp(c0, c1, rnd()), R = Math.hypot(b - a, c1 - c0) * patch;
  const J = () => (rnd() - 0.5) * cell * 0.7;
  for (let x = a; x < b; x += cell) for (let y = c0; y < c1; y += cell) {
    if (Math.hypot(x - cx, y - cy) > R * (0.6 + 0.4 * rnd()) || rnd() < 0.25) continue;
    const p = [x + J(), y + J()], q = rnd() < 0.5 ? [x + cell + J(), y + J()] : [x + J(), y + cell + J()];
    if (pointIn(poly, ...p) && pointIn(poly, ...q)) seg(p, q, 0.16 + rnd() * 0.12);
  }
}
// A chip knocked out of an edge: a little crescent and a few short legs.
function chip(poly, rnd, seg) {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]), [a, b, c0, c1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const side = Math.floor(rnd() * 4), t = 0.15 + rnd() * 0.7, c = [[lerp(a, b, t), c0 + 0.01], [lerp(a, b, t), c1 - 0.01], [a + 0.01, lerp(c0, c1, t)], [b - 0.01, lerp(c0, c1, t)]][side];
  const inward = [Math.PI / 2, -Math.PI / 2, 0, Math.PI][side], r = 0.03 + rnd() * 0.05;
  let p = [c[0] + Math.cos(inward - 1.3) * r, c[1] + Math.sin(inward - 1.3) * r];
  for (let i = 1; i <= 5; i++) { const ang = inward - 1.3 + (2.6 * i) / 5, q = [c[0] + Math.cos(ang) * r, c[1] + Math.sin(ang) * r]; seg(p, q, 0.4); p = q; }
  for (let i = 0; i < 2 + Math.floor(rnd() * 3); i++) { const ang = inward + (rnd() - 0.5) * 1.6, l = r + 0.05 + rnd() * 0.25; seg([c[0] + Math.cos(ang) * r, c[1] + Math.sin(ang) * r], [c[0] + Math.cos(ang) * l, c[1] + Math.sin(ang) * l], 0.3); }
}
// ExtrudeGeometry → [caps, sides]
function splitGroups(g) {
  const out = g.groups.slice(0, 2).map(({ start, count }) => {
    const part = new THREE.BufferGeometry();
    for (const k of ['position', 'normal']) part.setAttribute(k, new THREE.BufferAttribute(g.attributes[k].array.slice(start * 3, (start + count) * 3), 3));
    return part;
  });
  g.dispose();
  return out;
}

/**
 * glassPartition(solid, put, glass, { level, floor }) frames a glass solid: a sill rail, a head,
 * mullions at its bays and a pane per bay, as the solid's state says. The frame runs through the
 * wall the glass sits in (the neighbouring solids' depth). glass = { caps, edges, lines, shade }.
 * shattered: panes gone, crazed, half-fallen or hanging as slivers, shards along the rail and on
 * both floors (flat, under 1 cm). Returns { n, h, plane, bays } for callers' dressing.
 */
export function glassPartition(s, put, glass, { level, fall = 0.8 } = {}) {
  const ext = s.max.map((v, k) => v - s.min[k]);
  const n = ext[0] < ext[2] ? 0 : 2, h = 2 - n, spec = s.glass ?? {}, rnd = rng(spec.seed ?? seedOf(s.id));
  // frame depth: the wall the glass sits in (solids touching its ends), else the glass itself
  const near = (x, y) => Math.abs(x - y) < 1e-3, over = (o, k) => o.min[k] < s.max[k] - 1e-3 && o.max[k] > s.min[k] + 1e-3;
  const touch = (level?.solids ?? []).filter((o) => o !== s && o.surface !== 'glass' && o.max[n] - o.min[n] < 0.6 && o.min[n] <= s.max[n] && o.max[n] >= s.min[n] &&
    (((near(o.max[h], s.min[h]) || near(o.min[h], s.max[h])) && over(o, 1)) || (near(o.min[1], s.max[1]) && over(o, h))));
  const d0 = Math.min(s.min[n], ...touch.map((o) => o.min[n])), d1 = Math.max(s.max[n], ...touch.map((o) => o.max[n]));
  const gw = (s.min[n] + s.max[n]) / 2, GT = 0.012;
  const P = (hh, y, w) => { const q = [0, 0, 0]; q[n] = w; q[h] = hh; q[1] = y; return q; };
  const B = (h0, h1, y0, y1, w0, w1) => box(P(Math.min(h0, h1), y0, Math.min(w0, w1)), P(Math.max(h0, h1), y1, Math.max(w0, w1)));
  const [h0, h1] = [s.min[h], s.max[h]], [y0, y1] = [s.min[1], s.max[1]];
  const FW = 0.06, SILL = 0.09, bays = spec.bays ?? Math.max(1, Math.round((h1 - h0) / 1.5)), state = spec.state ?? 'intact';
  const edges = Array.from({ length: bays + 1 }, (_, i) => lerp(h0, h1, i / bays));
  // cracked: spec.cracks panes (default 1) took a hit
  const struck = new Set(Array.from({ length: spec.cracks ?? 1 }, () => Math.floor(rnd() * bays)));
  const shattered = state === 'shattered';
  // frame: sill, head, end posts and mullions, through the wall depth; a glazing bead either side
  // sill and head in segments along their length, so a caller's warp (a sag) bends them
  const Bh = (y0_, y1_) => { const A = P(h0, y0_, d0), C = P(h1, y1_, d1), segs = [1, 1, 1]; segs[h] = Math.max(1, Math.round((h1 - h0) / 0.3));
    const g = new THREE.BoxGeometry(...[0, 1, 2].map((k) => Math.max(1e-4, Math.abs(C[k] - A[k]))), ...segs); return g.translate(...A.map((c, k) => (c + C[k]) / 2)); };
  put('trim', Bh(y0, y0 + SILL));
  put('trim', Bh(y1 - FW, y1));
  // spec.snap: mullions snapped mid-height, the halves bent away from each other
  const snapped = new Set(shattered ? Array.from({ length: spec.snap ?? 0 }, () => 1 + Math.floor(rnd() * Math.max(1, bays - 1))) : []);
  const hAx = n === 0 ? [1, 0, 0] : [0, 0, 1];
  edges.forEach((e, i) => {
    const a = i === 0 ? e : e - FW / 2, b = i === bays ? e : e + FW / 2, ha = i === 0 ? e : a, hb = i === 0 ? e + FW : i === bays ? e - FW : b;
    if (snapped.has(i) && i > 0 && i < bays) {
      const ys = lerp(y0 + SILL, y1 - FW, 0.35 + rnd() * 0.3), lo = B(ha, hb, y0 + SILL, ys - 0.04, gw - FW / 2, gw + FW / 2), hi = B(ha, hb, ys + 0.04, y1 - FW, gw - FW / 2, gw + FW / 2);
      const s1 = rnd() < 0.5 ? 1 : -1;
      put('trim', bend(lo, P(e, y0 + SILL, gw), hAx, s1 * (0.3 + rnd() * 0.3))); put('trim', bend(hi, P(e, y1 - FW, gw), hAx, -s1 * (0.35 + rnd() * 0.4)));
      return;
    }
    const g = B(ha, hb, y0 + SILL, y1 - FW, d0, d1);
    if (shattered && (i > 0 && i < bays ? rnd() < 0.6 : spec.bow)) bend(g, P(e, y0 + SILL, gw), hAx, (rnd() - 0.5) * (spec.bow ?? 0.12)); // bowed by the blast
    put('trim', g);
  });
  for (const w of [gw - GT / 2 - 0.012, gw + GT / 2 + 0.012]) {
    put('seam', B(h0, h1, y0 + SILL, y0 + SILL + 0.015, w - 0.006, w + 0.006));
    put('seam', B(h0, h1, y1 - FW - 0.015, y1 - FW, w - 0.006, w + 0.006));
  }
  // panes
  const lines = glass.lines, shade = glass.shade;
  const pane = (pts, { webAt = null, dense = 1, cracks = [], tilt = 0, hinge = null, marks = [] } = {}) => {
    const shape = new THREE.Shape(pts.map(([a, b]) => (n === 0 ? new THREE.Vector2(b, a) : new THREE.Vector2(a, b))));
    // built in (h, y), extruded along the glass normal and mapped by P (double-sided material)
    const g = new THREE.ExtrudeGeometry(shape, { depth: GT, bevelEnabled: false, curveSegments: 1 });
    const pos = g.attributes.position, nor = g.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      const [sa, sb, sz] = [pos.getX(i), pos.getY(i), pos.getZ(i)], [na, nb, nz] = [nor.getX(i), nor.getY(i), nor.getZ(i)];
      const [hh, yy, hn, yn] = n === 0 ? [sb, sa, nb, na] : [sa, sb, na, nb];
      pos.setXYZ(i, ...P(hh, yy, gw - GT / 2 + sz)); nor.setXYZ(i, ...P(hn, yn, nz));
    }
    const segs = [];
    const seg = (p, q, c) => segs.push([p, q, c]);
    if (shattered) pts.forEach((p, i) => seg(p, pts[(i + 1) % pts.length], 0.45)); // bright broken edges
    for (const [p, q] of cracks) seg(p, q, 0.55);
    if (webAt) web(webAt, pts, rnd, seg, dense);
    for (const mk of marks) mk === 'fracture' ? fracture(pts, rnd, seg) : mk === 'craze' ? craze(pts, rnd, seg, 1) : mk === 'crazePatch' ? craze(pts, rnd, seg, 0.25 + rnd() * 0.2) : chip(pts, rnd, seg);
    const m = tilt ? (() => { const [p, q] = hinge, A = V(P(...p, gw)), ax = V(P(...q, gw)).sub(A).normalize(); return new THREE.Matrix4().makeTranslation(A.x, A.y, A.z).multiply(new THREE.Matrix4().makeRotationAxis(ax, tilt)).multiply(new THREE.Matrix4().makeTranslation(-A.x, -A.y, -A.z)); })() : null;
    if (m) g.applyMatrix4(m);
    for (const [p, q, c] of segs) for (const w of [gw - GT / 2 - 0.0008, gw + GT / 2 + 0.0008]) {
      const A = V(P(...p, w)), C = V(P(...q, w));
      if (m) { A.applyMatrix4(m); C.applyMatrix4(m); }
      lines.push(A.toArray(), C.toArray()); shade.push(c, c);
    }
    const [caps, sides] = splitGroups(g);
    glass.caps.push(caps); glass.edges.push(sides);
  };
  const flat = ([hc, wc], y, r, thin) => { // a shard lying flat at height y, centred (hc, wc)
    const k = thin ? 4 : 3 + Math.floor(rnd() * 3), a0 = rnd() * TAU;
    const pts = Array.from({ length: k }, (_, i) => { const a = a0 + (i / k) * TAU + (rnd() - 0.5) * 0.7, rr = r * (0.35 + rnd() * 0.65) * (thin && i % 2 ? 0.15 : 1); return new THREE.Vector2(hc + Math.cos(a) * rr, wc + Math.sin(a) * rr); });
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: 0.006, bevelEnabled: false, curveSegments: 1 });
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setXYZ(i, ...P(pos.getX(i), y + 0.001 + pos.getZ(i), pos.getY(i)));
    g.computeVertexNormals();
    const [caps, sides] = splitGroups(g);
    glass.caps.push(caps); glass.edges.push(sides);
  };
  for (let i = 0; i < bays; i++) {
    const a = edges[i] + (i === 0 ? FW : FW / 2), b = edges[i + 1] - (i === bays - 1 ? FW : FW / 2), c0 = y0 + SILL, c1 = y1 - FW;
    if (state === 'intact' || (state === 'cracked' && !struck.has(i))) { pane([[a, c0], [b, c0], [b, c1], [a, c1]]); continue; }
    const whole = [[a, c0], [b, c0], [b, c1], [a, c1]], at = () => [lerp(a, b, 0.15 + rnd() * 0.7), lerp(c0, c1, 0.15 + rnd() * 0.7)];
    if (state === 'cracked') { // struck, still whole: an impact web, a long fracture, a chip or a crazed patch
      const r = rnd();
      pane(whole, r < 0.4 ? { webAt: at(), marks: rnd() < 0.3 ? ['chip'] : [] } : r < 0.65 ? { marks: ['fracture', ...(rnd() < 0.5 ? ['fracture'] : [])] } : r < 0.82 ? { marks: ['crazePatch', 'fracture'] } : { marks: ['chip', 'chip'] });
      continue;
    }
    // shattered, each pane its own way: crazed to dice in its frame, split by one fracture with a
    // half gone, top half hanging tipped out, slivers off the head, a bottom stub, or an empty frame
    // with teeth left in the gasket all round
    const kind = rnd() < (spec.blown ?? 0) ? (rnd() < 0.6 ? 5 : 4) : Math.floor(rnd() * 6), mid = (a + b) / 2; // spec.blown: share of panes gone
    if (kind === 0) pane(whole, { marks: ['craze'], webAt: rnd() < 0.5 ? at() : null, dense: 1.2 });
    else if (kind === 1) { // diagonal split: one side stays (cracked), the other is gone
      const ya = lerp(c0, c1, 0.1 + rnd() * 0.4), yb = lerp(c0, c1, 0.5 + rnd() * 0.45), jag = Array.from({ length: 6 }, (_, k) => [lerp(a, b, k / 5), lerp(ya, yb, k / 5) + (rnd() - 0.5) * 0.12]);
      pane(rnd() < 0.5 ? [[a, c0], [b, c0], ...jag.reverse()] : [...jag, [b, c1], [a, c1]], { marks: ['fracture'] });
    } else if (kind === 2) { // top half hangs on, jagged lower edge, tipped out
      const nj = 5 + Math.floor(rnd() * 5), jag = Array.from({ length: nj }, (_, k) => [lerp(b, a, k / (nj - 1)), lerp(c0, c1, 0.3 + rnd() * 0.45)]);
      pane([[a, c1], ...jag.reverse(), [b, c1]].reverse(), { tilt: (rnd() - 0.5) * 0.4, hinge: [[a, c1], [b, c1]], marks: rnd() < 0.5 ? ['crazePatch'] : [] });
    } else if (kind === 3) { // slivers off the head and a stub on the sill
      for (let k = 0, nk = 1 + Math.floor(rnd() * 3); k < nk; k++) { const x = lerp(a, b, (k + 0.2 + rnd() * 0.6) / nk), w = 0.05 + rnd() * 0.14; pane([[x - w, c1], [x + w, c1], [x + (rnd() - 0.5) * w, c1 - 0.3 - rnd() * 1.2]]); }
      pane([[a, c0], [b, c0], [lerp(a, b, 0.5 + rnd() * 0.4), c0 + 0.08 + rnd() * 0.3], [lerp(a, b, 0.1 + rnd() * 0.3), c0 + 0.03 + rnd() * 0.1]]);
    } else if (kind === 4) pane([[a, c0], [b, c0], [b, c0 + 0.05 + rnd() * 0.2], [lerp(a, b, 0.3 + rnd() * 0.4), c0 + 0.2 + rnd() * 0.5], [a, c0 + 0.04 + rnd() * 0.12]]); // just the bottom edge left
    else { // empty frame: small teeth in the gasket along every side
      const tooth = (p, q, inward) => { const t = rnd(), l = 0.06 + rnd() * 0.12, x = lerp(p[0], q[0], t), y = lerp(p[1], q[1], t), w = 0.03 + rnd() * 0.06; const d = [p[0] - q[0], p[1] - q[1]], L = Math.hypot(...d) || 1, u = [d[0] / L, d[1] / L];
        pane([[x - u[0] * w, y - u[1] * w], [x + u[0] * w, y + u[1] * w], [x + inward[0] * l + u[0] * (rnd() - 0.5) * w, y + inward[1] * l + u[1] * (rnd() - 0.5) * w]]); };
      for (let k = 0; k < 2 + Math.floor(rnd() * 3); k++) tooth([a, c0], [b, c0], [0, 1]);
      for (let k = 0; k < 1 + Math.floor(rnd() * 3); k++) tooth([b, c1], [a, c1], [0, -1]);
      for (let k = 0; k < 1 + Math.floor(rnd() * 2); k++) tooth([a, c1], [a, c0], [1, 0]);
      for (let k = 0; k < 1 + Math.floor(rnd() * 2); k++) tooth([b, c0], [b, c1], [-1, 0]);
    }
    // what fell: shards on the rail and on the floors both sides
    for (let k = 0; k < 6; k++) flat([lerp(a, b, rnd()), gw + (rnd() - 0.5) * 0.06], c0, 0.03 + rnd() * 0.05, rnd() < 0.3);
    for (const side of [-1, 1]) for (let k = 0; k < 7 * fall; k++) { // and on the floor both sides (spec.floor: other heights)
      const dist = rnd() ** 1.5 * 1.6 + 0.12, r = k < 2 ? 0.08 + rnd() * 0.1 : 0.015 + rnd() ** 2 * 0.05;
      flat([lerp(a, b, rnd()), (side > 0 ? d1 : d0) + side * dist], (spec.floor ?? [y0, y0])[side > 0 ? 1 : 0], r, k === 2);
    }
  }
  return { n, h, gw, bays, edges, d: [d0, d1] };
}

// The three draws for a glass bucket: faint lab-glass faces, denser broken edges, crack lines.
export function glassMeshes(glass, { faceOpacity = 0.09 } = {}) {
  if (!glass.caps.length) return [];
  const merge = (list) => { const g = mergeGeometries(list.map((x) => (x.index ? x.toNonIndexed() : x))); list.forEach((x) => x.dispose()); return g; };
  const faceMat = createGlassMaterial({ lab: true }), edgeMat = createGlassMaterial({ edge: true });
  faceMat.opacity = faceOpacity;
  const faces = new THREE.Mesh(merge(glass.caps), faceMat), edges = new THREE.Mesh(merge(glass.edges), edgeMat);
  faces.name = 'kit.glass'; edges.name = 'kit.glassEdges';
  const out = [faces, edges];
  if (glass.lines.length) {
    const lg = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(glass.lines.flat(), 3));
    lg.setAttribute('color', new THREE.Float32BufferAttribute(glass.shade.flatMap((c) => [c * 0.9, c * 0.97, c]), 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ name: 'kit.glassLines', vertexColors: true, transparent: true, opacity: 0.5 }));
    lines.name = 'kit.glassLines';
    out.push(lines);
  }
  out.forEach((o, k) => { o.renderOrder = GLASS_RENDER_ORDER + k; o.castShadow = false; });
  return out;
}

// ---------- furniture ----------
// All fittings share one vertex-coloured material ('furn'); metal frames go to 'trim'.
const C = { body: 0xc3c8cc, top: 0x2c3034, dark: 0x1a1d20, chair: 0x2a2f36, seat: 0x3a4652, paper: 0xd9d6cc, steel: 0x8a9096, black: 0x0c0d0e, tray: 0x1e2422, soil: 0x2c2118, mug: 0xb8432c };
// Room frame: local (x across the room's back wall, z out from it towards the glass), floor y.
function roomFrame(room) {
  const f = room.front, ax = f[0] ? 0 : 2, s = Math.sign(f[ax] || 1);
  const back = s > 0 ? room.min[ax] : room.max[ax], other = 2 - ax, y0 = room.min[1];
  const W = [room.min[other], room.max[other]], depth = room.max[ax] - room.min[ax];
  // local (x, y, z) → world: x along the back wall (other axis), z out from it
  const at = (x, y, z) => { const q = [0, 0, 0]; q[ax] = back + s * z; q[other] = x; q[1] = y0 + y; return q; };
  const yaw = ax === 0 ? (s > 0 ? Math.PI / 2 : -Math.PI / 2) : (s > 0 ? 0 : Math.PI); // local +z → world front
  const place = (g, x, z, rot = 0, y = 0) => g.rotateY(rot).rotateY(yaw).translate(...at(x, y, z));
  return { at, place, W, depth, height: room.max[1] - room.min[1], yaw };
}
const fb = (w, h, d, x = 0, y = 0, z = 0, r = 0.008) => (r ? rbox([x - w / 2, y, z - d / 2], [x + w / 2, y + h, z + d / 2], r) : box([x - w / 2, y, z - d / 2], [x + w / 2, y + h, z + d / 2]));
const cyl = (r0, r1, h, n = 10) => new THREE.CylinderGeometry(r0, r1, h, n);
// A bench run against the back wall: cabinets, a dark worktop, an upstand and a shelf over it.
function bench(len, { shelf = true } = {}) {
  const g = [];
  g.push([C.dark, fb(len, 0.1, 0.62, 0, 0, 0.36, 0)]);
  for (let x = -len / 2 + 0.3; x < len / 2 - 0.2; x += 0.6) {
    g.push([C.body, fb(0.58, 0.76, 0.62, x, 0.1, 0.38)]);
    g.push([C.steel, fb(0.16, 0.015, 0.02, x, 0.74, 0.7, 0)]);
  }
  g.push([C.top, fb(len, 0.04, 0.75, 0, 0.86, 0.38, 0.004)]);
  g.push([C.body, fb(len, 0.12, 0.02, 0, 0.9, 0.02, 0)]);
  if (shelf) {
    g.push([C.top, fb(len, 0.025, 0.3, 0, 1.62, 0.15, 0)]);
    for (const x of [-len / 2 + 0.05, len / 2 - 0.05]) g.push([C.steel, fb(0.03, 0.8, 0.03, x, 0.9, 0.02, 0)]);
  }
  return g;
}
// Office chair: five-star base, gas column, seat, back.
function chair(tipped = false) {
  const g = [];
  for (let k = 0; k < 5; k++) g.push([C.dark, fb(0.04, 0.035, 0.32, 0, 0.05, 0.16, 0).rotateY((k / 5) * TAU)]);
  g.push([C.steel, cyl(0.025, 0.025, 0.35).translate(0, 0.25, 0)]);
  g.push([C.seat, fb(0.46, 0.07, 0.46, 0, 0.43, 0, 0.03)]);
  g.push([C.seat, fb(0.44, 0.5, 0.06, 0, 0.58, -0.22, 0.03).rotateX(-0.1)]);
  g.push([C.dark, fb(0.04, 0.2, 0.04, 0, 0.45, -0.24, 0)]);
  if (tipped) for (const [, x] of g) x.translate(0, -0.25, 0).rotateX(Math.PI / 2 - 0.15).translate(0, 0.25, 0);
  return g;
}
function monitor(on) {
  const g = [[C.dark, fb(0.2, 0.012, 0.16, 0, 0, 0, 0)], [C.dark, fb(0.04, 0.32, 0.03, 0, 0, -0.02, 0)], [C.black, fb(0.62, 0.38, 0.035, 0, 0.22, 0.01, 0.01)]];
  return { g, screen: on ? fb(0.58, 0.34, 0.002, 0, 0.24, 0.03, 0) : null };
}
// Tall rack: posts and shelves, with bins and bottles in vertex colours.
export const fittings = { bench: (...a) => bench(...a), chair: (...a) => chair(...a), monitor: (...a) => monitor(...a), rack: (...a) => rack(...a), fb, C, colored };
function rack(w, h, rnd, tint) {
  const g = [];
  for (const x of [-w / 2, w / 2]) for (const z of [0.05, 0.45]) g.push([C.steel, fb(0.03, h, 0.03, x, 0, z, 0)]);
  for (let y = 0.15; y < h; y += 0.5) {
    g.push([C.steel, fb(w, 0.02, 0.45, 0, y, 0.25, 0)]);
    for (let x = -w / 2 + 0.12; x < w / 2 - 0.1; x += 0.14 + rnd() * 0.12) {
      if (rnd() < 0.3) continue;
      const tall = 0.08 + rnd() * 0.2, c = tint && rnd() < 0.6 ? tint[Math.floor(rnd() * tint.length)] : [C.body, C.paper, 0x4a6a8a, C.steel][Math.floor(rnd() * 4)];
      g.push([c, rnd() < 0.5 ? cyl(0.035, 0.035, tall).translate(x, y + 0.02 + tall / 2, 0.25 + (rnd() - 0.5) * 0.2) : fb(0.1, tall, 0.16, x, y + 0.02, 0.25)]);
    }
  }
  return g;
}

/**
 * furnish(room, put, ctx) fills a lab with its fittings, left as they were when the deck was
 * evacuated: chairs pushed back or over, a screen still on, papers on the floor. Keeps a clear
 * strip along the glass (nothing within 0.7 m). ctx.plants collects [x, y, z, rotY, scale, kind]
 * for foliage, ctx.moss collects moss patch geometries.
 */
export function furnish(room, put, ctx = {}) {
  const rnd = rng(room.seed ?? seedOf(room.id)), R = roomFrame(room), [w0, w1] = R.W, len = w1 - w0;
  const add = (list, x, z, rot = 0, y = 0) => { for (const [c, g] of list) put('furn', colored(R.place(g, x, z, rot, y), c)); };
  const screen = (g, x, z, rot, y, c) => put('screen', colored(R.place(g, x, z, rot, y), c));
  const clearZ = R.depth - 0.7; // keep this far out from the back wall at most
  const papers = (n) => { for (let i = 0; i < n; i++) add([[C.paper, fb(0.21, 0.002, 0.297, 0, 0.001 + i * 0.0005, 0, 0)]], lerp(w0 + 0.5, w1 - 0.5, rnd()), lerp(0.9, clearZ, rnd()), rnd() * TAU); };
  if (room.kind === 'optics' || room.kind === 'office') {
    add(bench(len - 1.2), (w0 + w1) / 2, 0);
    for (let x = w0 + 1.2; x < w1 - 1; x += 1.9) {
      const m = monitor(rnd() < 0.35);
      add(m.g, x, 0.3, (rnd() - 0.5) * 0.3, 0.9);
      if (m.screen) screen(m.screen, x, 0.3, 0, 0.9, new THREE.Color(0.12, 0.42, 0.5).multiplyScalar(1.3));
      const tipped = rnd() < 0.25;
      add(chair(tipped), x + (rnd() - 0.5) * 0.6, 1.2 + rnd() * 0.6, rnd() * TAU); // pushed back, turned away
    }
    if (room.kind === 'optics') { // optical table mid-room: black top, posts, a laser head and mirrors
      const tx = (w0 + w1) / 2, tz = Math.min(clearZ - 0.6, 2.4);
      add([[C.black, fb(2.4, 0.08, 1.1, 0, 0.82, 0, 0.01)], ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [C.steel, fb(0.12, 0.82, 0.12, a * 1.05, 0, b * 0.42, 0)])], tx, tz);
      add([[C.body, fb(0.5, 0.16, 0.16, -0.7, 0.9, 0, 0.01)], [0x7a2a1a, fb(0.02, 0.04, 0.04, -0.44, 0.96, 0, 0)]], tx, tz);
      for (let k = 0; k < 6; k++) add([[C.steel, cyl(0.012, 0.012, 0.16, 6).translate(0, 0.98, 0)], [C.dark, fb(0.06, 0.06, 0.01, 0, 1.06, 0, 0)]], tx + lerp(-0.3, 1, rnd()), tz + (rnd() - 0.5) * 0.8, rnd() * TAU);
    }
    add(rack(1.2, 2.2, rnd), w0 + 0.7, 0, 0);
    papers(5);
  } else if (room.kind === 'coatings') {
    // fume hoods on the back wall, sample racks, a cart left in the middle
    const tint = [0xff7a1a, 0x2a7cff, 0xe0e4e8];
    for (const x of [w0 + 1.4, w0 + 3.2]) {
      add([[C.body, fb(1.5, 0.9, 0.75, 0, 0, 0.38)], [C.top, fb(1.5, 0.04, 0.78, 0, 0.9, 0.39, 0.004)], [C.body, fb(1.5, 1.0, 0.18, 0, 1.4, 0.09)], [C.body, fb(0.06, 1.46, 0.75, -0.72, 0.94, 0.38, 0)], [C.body, fb(0.06, 1.46, 0.75, 0.72, 0.94, 0.38, 0)], [C.dark, fb(1.4, 0.05, 0.05, 0, 1.12, 0.74, 0)]], x, 0);
      add(rack(1.2, 0.6, rnd, tint).map(([c, g]) => [c, g.translate(0, 0.94, 0)]), x, 0.1);
      screen(fb(1.36, 0.02, 0.6, 0, 1.36, 0.4, 0), x, 0, 0, 0, new THREE.Color(0.5, 0.47, 0.4).multiplyScalar(rnd() < 0.5 ? 0.6 : 0.08)); // hood light, one left on
    }
    add(bench(Math.min(2.6, len - 5)), w1 - 1.5, 0);
    add(rack(1.4, 2.0, rnd, tint), w1 - 0.8, 0, 0);
    const cx = (w0 + w1) / 2 + 0.4, cz = Math.min(clearZ - 0.5, 2.6);
    add([[C.steel, fb(0.9, 0.03, 0.55, 0, 0.3, 0, 0)], [C.steel, fb(0.9, 0.03, 0.55, 0, 0.85, 0, 0)], ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [C.steel, fb(0.025, 0.85, 0.025, a * 0.43, 0.02, b * 0.26, 0)])], cx, cz, 0.4);
    add(rack(0.8, 0.3, rnd, tint).map(([c, g]) => [c, g.translate(0, 0.86, -0.25)]), cx, cz, 0.4);
    add(chair(true), cx - 1.4, cz + 0.2, 1.1);
    add([[C.mug, cyl(0.04, 0.04, 0.1, 10).translate(0, 0.05, 0)]], w1 - 1.9, 0.45, 0, 0.9);
    papers(4);
  } else if (room.kind === 'hydro') {
    // grow racks along the back wall: three tiers of trays under lamp bars, ferns and moss in them
    const tiers = [0.35, 1.05, 1.75];
    for (let x = w0 + 1; x < w1 - 0.8; x += 2.1) {
      const g = [];
      for (const xx of [-0.95, 0.95]) for (const z of [0.08, 0.72]) g.push([C.steel, fb(0.035, 2.35, 0.035, xx, 0, z, 0)]);
      for (const y of tiers) {
        g.push([C.tray, fb(1.9, 0.09, 0.66, 0, y, 0.4, 0.01)], [C.soil, fb(1.82, 0.01, 0.58, 0, y + 0.085, 0.4, 0)]);
        screen(fb(1.8, 0.015, 0.05, 0, y + 0.58, 0.4, 0), x, 0, 0, 0, new THREE.Color(0.95, 0.32, 0.85).multiplyScalar(0.9 + 0.3 * rnd())); // grow light bar
        g.push([C.dark, fb(1.84, 0.03, 0.08, 0, y + 0.595, 0.4, 0)]);
        for (let k = 0; k < 3; k++) if (rnd() < 0.85) ctx.plants?.push([...R.at(x + lerp(-0.7, 0.7, (k + 0.5 * rnd()) / 2.5), y + 0.09, 0.4), rnd() * TAU, 0.7 + rnd() * 0.3, Math.floor(rnd() * 4)]);
        if (ctx.moss) ctx.moss.push(patch(R.at(x, y + 0.096, 0.4), room.front[0] ? [0.27, 0.85] : [0.85, 0.27], rnd, 'y'));
      }
      add(g, x, 0);
    }
    // a tray knocked to the floor, its fern and soil spilled
    const sx = lerp(w0 + 1.5, w1 - 1.5, 0.35), sz = Math.min(clearZ - 0.3, 1.6);
    add([[C.tray, fb(1.9, 0.09, 0.66, 0, 0, 0, 0.01).rotateZ(0.08).translate(0, 0.07, 0)]], sx, sz, 0.5);
    add([[C.soil, fb(0.7, 0.012, 0.5, 0.9, 0, 0.1, 0)]], sx, sz, 0.5);
    ctx.plants?.push([...R.at(sx + 0.9, 0.01, sz + 0.3), 1.0, 0.9, 1]);
    add(chair(true), w1 - 1.2, 1.4, 2.2);
    add(bench(1.6, { shelf: false }), w1 - 1.3, 0);
    papers(3);
  }
}
// Irregular moss patch round c (world), radii r, on the plane normal to `up` axis ('y' floor or
// 'x'/'z' walls), with a rim that fades darker. Returns a geometry with colours.
export function patch(c, r, rnd, up = 'y', lift = 0.004) {
  const k = 22, ph = [rnd() * TAU, rnd() * TAU], pts = [];
  for (let i = 0; i < k; i++) {
    const a = (i / k) * TAU, f = 0.7 + 0.18 * Math.sin(3 * a + ph[0]) + 0.12 * Math.sin(5 * a + ph[1]) + (rnd() - 0.5) * 0.18;
    pts.push([Math.cos(a) * r[0] * f, Math.sin(a) * r[1] * f]);
  }
  const pos = [0, 0, 0], col = [1, 1, 1], idx = [];
  pts.forEach(([a, b], i) => { pos.push(a, b, 0); col.push(0.45, 0.45, 0.45); idx.push(0, i + 1, ((i + 1) % k) + 1); });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  if (up === 'y') g.rotateX(-Math.PI / 2); else if (up === 'x') g.rotateY(Math.PI / 2); else if (up === '-x') g.rotateY(-Math.PI / 2); else if (up === '-z') g.rotateY(Math.PI);
  const n = up.includes('x') ? [Math.sign(up === '-x' ? -1 : 1) * lift, 0, 0] : up === 'y' ? [0, lift, 0] : [0, 0, up === '-z' ? -lift : lift];
  g.translate(c[0] + n[0], c[1] + n[1], c[2] + n[2]);
  g.computeVertexNormals();
  return g;
}

// A shut bulkhead door over a solid's face (solid.door.face: the outward normal). Frame 3 cm proud,
// leaves 1.5 cm, so it stays inside the walkable-air relief limit.
export function sealedDoor(s, put) {
  const f = s.door.face, n = f.findIndex((v) => v), sg = Math.sign(f[n]), u = n === 0 ? 2 : 0, plane = sg > 0 ? s.max[n] : s.min[n];
  const B = (u0, u1, v0, v1, d0, d1) => { const a = [0, 0, 0], b = [0, 0, 0]; a[u] = u0; b[u] = u1; a[1] = v0; b[1] = v1; a[n] = plane + sg * d0; b[n] = plane + sg * d1; return box(a.map((c, k) => Math.min(c, b[k])), a.map((c, k) => Math.max(c, b[k]))); };
  const [u0, u1] = [s.min[u], s.max[u]], [v0, v1] = [s.min[1], s.max[1]], fw = 0.12, mid = (u0 + u1) / 2;
  put('trim', B(u0, u0 + fw, v0, v1, -0.01, 0.03)); put('trim', B(u1 - fw, u1, v0, v1, -0.01, 0.03));
  put('trim', B(u0, u1, v1 - fw, v1, -0.01, 0.03)); put('trim', B(u0, u1, v0, v0 + 0.06, -0.01, 0.02));
  for (const [a, b] of [[u0 + fw, mid - 0.012], [mid + 0.012, u1 - fw]]) {
    put('panel', B(a, b, v0 + 0.06, v1 - fw, -0.01, 0.015));
    for (const y of [0.55, 1.25, 1.95]) if (v0 + y < v1 - fw - 0.1) put('trim', B(a + 0.08, b - 0.08, v0 + y, v0 + y + 0.06, 0.015, 0.027));
  }
  put('seam', B(mid - 0.012, mid + 0.012, v0 + 0.06, v1 - fw, -0.01, 0.008));
  put('lamp', colored(B(u1 - fw + 0.03, u1 - 0.03, v1 - fw - 0.16, v1 - fw - 0.04, 0.03, 0.045), new THREE.Color(0.9, 0.06, 0.03))); // DOOR LOCKED
}

// A freestanding partition (a host's back and sides, say): kit panels on every face but its host
// faces and its underside, a top cap with a pipe run along the back (above head height) and a
// low plinth. Relief stays under 3 cm below 2.2 m, so it never reads as collision.
export function dressSolid(s, put, ctx = {}, hosts = []) {
  const hostFaces = hosts.filter((h) => h.solid === s.id).map((h) => h.normal.join());
  const space = { id: `dress.${s.id}`, min: s.min, max: s.max, sealed: false };
  for (const a of [0, 2]) for (const sign of [-1, 1]) {
    const n = [0, 0, 0]; n[a] = sign;
    if (hostFaces.includes(n.join())) continue;
    const u = (a + 1) % 3, v = (a + 2) % 3;
    const f = { solid: s, a, sign, plane: sign > 0 ? s.max[a] : s.min[a], rect: [s.min[u], s.max[u], s.min[v], s.max[v]], space, kind: 'wall' };
    wallFace(f, put, ctx);
    const F = frame(f), [h0, h1] = F.h;
    put('trim', F.B(h0, h1, s.min[1], s.min[1] + 0.05, -0.01, 0.045)); // plinth
    if (h1 - h0 > 1) { // the back: corner posts and a pipe chase along the top
      put('trim', F.B(h0, h0 + 0.08, s.min[1], s.max[1], -0.01, 0.024)); put('trim', F.B(h1 - 0.08, h1, s.min[1], s.max[1], -0.01, 0.024));
      const top = s.max[1];
      for (const [y, r] of [[top - 0.12, 0.045], [top - 0.26, 0.03]]) {
        const g = new THREE.CylinderGeometry(r, r, h1 - h0 - 0.1, 12).rotateZ(Math.PI / 2);
        if (F.H === 2) g.rotateY(Math.PI / 2);
        put('trim', g.translate(...F.P((h0 + h1) / 2, y, 0.06)));
        for (let t = h0 + 0.3; t < h1 - 0.2; t += 0.9) put('seam', F.B(t, t + 0.03, y - r - 0.02, y + r + 0.02, 0, 0.06 + r + 0.01)); // clamps
      }
      put('trim', F.B((h0 + h1) / 2 + 0.2, (h0 + h1) / 2 + 0.55, top - 0.62, top - 0.34, 0, 0.07)); // junction box (above 2.2 m)
      put('lamp', colored(F.B((h0 + h1) / 2 + 0.24, (h0 + h1) / 2 + 0.28, top - 0.4, top - 0.37, 0.07, 0.075), new THREE.Color(0.05, 0.5, 0.12)));
    }
  }
  const [x0, , z0] = s.min, [x1, y1, z1] = s.max;
  put('trim', box([x0 - 0.02, y1, z0 - 0.02], [x1 + 0.02, y1 + 0.05, z1 + 0.02])); // top cap
}

// ---------- assembly ----------
/** Pure geometry for a level (tests check it against keep-outs without a renderer). */
export function kitParts(level, { damage, lamp, flicker, low = false } = {}) {
  const parts = [], glass = { caps: [], edges: [], lines: [], shade: [] }, plants = [], moss = [];
  const put = (role, g) => parts.push([role, g]);
  const ctx = { damage, lamp, flicker, plants, moss: [] };
  for (const f of kitFaces(level)) {
    const c = { ...ctx, arena: level.boss && f.space.id==='arena', fallen: f.space.sealed || false };
    if (f.kind === 'wall') wallFace(f, put, c);
    else if (f.kind === 'floor') floorFace(f, put, c);
    else ceilingFace(f, put, c);
  }
  for (const s of level.solids) if (s.surface === 'glass' && s.kit && !s.custom) glassPartition(s, put, glass, { level, fall: low ? 0.4 : 0.8 });
  for (const s of level.solids) if (s.door) sealedDoor(s, put);
  for (const s of level.solids) if (s.dress) dressSolid(s, put, ctx, level.hosts ?? []);
  for (const room of level.rooms ?? []) furnish(room, put, ctx);
  moss.push(...ctx.moss);
  // level.moss: [{ at, r: [ra, rb], up: 'y' | 'x' | '-x' | 'z' | '-z', seed }] patches creeping out of the labs
  for (const m of level.moss ?? []) moss.push(patch(m.at, m.r, rng(m.seed ?? 9), m.up ?? 'y', m.lift ?? 0.004));
  return { parts, glass, plants, moss };
}

// Smooth, photosensitivity-safe stutter for a failing light, 0..1: long steady stretches, then a
// short burst of dips (never more than ~3 a second, ramps not cuts). calm: a slow breathe only.
export function flickerLevel(t, seed = 0, calm = false) {
  if (calm) return 0.75 + 0.1 * Math.sin(t * 0.7 + seed);
  const cycle = 6.5 + (seed % 3), k = Math.floor((t + seed * 1.7) / cycle), ph = (t + seed * 1.7) - k * cycle;
  const h = Math.abs(Math.sin(k * 12.9898 + seed * 78.233) * 43758.5453) % 1;
  if (ph > 1.6 + h) return 0.92 + 0.08 * Math.sin(t * 1.3 + seed); // steady
  const dip = 0.5 - 0.5 * Math.cos(Math.min(1, ph / (1.6 + h)) * TAU * 2.5); // 2.5 dips over ~1.6-2.6 s
  return 0.92 - 0.75 * dip * (0.6 + 0.4 * h);
}

/**
 * createLabKit(level, opts) builds the kit's meshes from level data and adds nothing to the scene
 * (callers add `root`). opts.materials: the chamber's (createMaterials) for shared maps; loadModel
 * (url → Promise<gltf>) and loadTexture for the foliage and moss (skipped when null, e.g. Node).
 */
export function createLabKit(level, { materials: mats, low = false, loadTexture = defaultLoader(), loadModel, damage, lamp, flicker, calm = false, extra } = {}) {
  const root = new THREE.Group();
  root.name = 'labKit';
  const { parts, glass, plants, moss } = kitParts(level, { damage, lamp, flicker, low });
  // extra: { parts, glass } built elsewhere (createHull's handoff) merged into the same meshes
  parts.push(...(extra?.parts ?? []));
  if (extra?.glass) for (const k of Object.keys(glass)) glass[k].push(...(extra.glass[k] ?? []));
  const owned = [];
  const std = (o) => { const m = new THREE.MeshStandardMaterial(o); owned.push(m); return m; };
  const M = {
    panel: std({ name: 'kit.panel', map: mats?.wall?.map, normalMap: mats?.wall?.normalMap, roughnessMap: mats?.wall?.roughnessMap, color: 0xc4cbd2, roughness: 0.8, metalness: 0.05 }),
    ceiling: std({ name: 'kit.ceiling', map: mats?.wall?.map, normalMap: mats?.wall?.normalMap, color: 0x9ea6ae, roughness: 0.85, metalness: 0.05 }),
    floor: std({ name: 'kit.floor', map: mats?.trench?.map, normalMap: mats?.trench?.normalMap, roughnessMap: mats?.trench?.roughnessMap, color: 0x7d858c, roughness: 0.5, metalness: 0.1 }),
    trim: std({ name: 'kit.trim', map: mats?.machine?.map, normalMap: mats?.machine?.normalMap, roughnessMap: mats?.machine?.roughnessMap, metalnessMap: mats?.machine?.metalnessMap, color: 0x5a6068, roughness: 0.8, metalness: 0.8 }),
    seam: mats?.seam ?? std({ name: 'kit.seam', color: 0x0d0f12, roughness: 0.9, metalness: 0.3 }),
    furn: std({ name: 'kit.furn', vertexColors: true, roughness: 0.55, metalness: 0.15 }),
    wire: std({ name: 'kit.wire', vertexColors: true, roughness: 0.6, metalness: 0.1 }),
    lamp: new THREE.MeshBasicMaterial({ name: 'kit.lamp', vertexColors: true, toneMapped: false }),
    flicker: new THREE.MeshBasicMaterial({ name: 'kit.flicker', vertexColors: true, toneMapped: false }),
    screen: new THREE.MeshBasicMaterial({ name: 'kit.screen', vertexColors: true, toneMapped: false }),
  };
  owned.push(M.lamp, M.flicker, M.screen);
  if (M.seam !== mats?.seam) owned.push(M.seam);
  const geos = [];
  // one mesh per material: ceilings share the panel finish, screens the lamps' unlit colours
  const ALIAS = { ceiling: 'panel', screen: 'lamp' };
  for (const [role, list] of Map.groupBy(parts, ([r]) => ALIAS[r] ?? r)) {
    const flat = list.map(([, g]) => {
      const f = g.index ? g.toNonIndexed() : g;
      if (f !== g) g.dispose();
      for (const k of Object.keys(f.attributes)) if (!['position', 'normal', 'color'].includes(k)) f.deleteAttribute(k);
      if (!f.attributes.normal) f.computeVertexNormals();
      return f;
    });
    const geo = boxUV(mergeGeometries(flat), KIT_TILE[role] ?? 1);
    flat.forEach((g) => g.dispose());
    geos.push(geo);
    const mesh = new THREE.Mesh(geo, M[role]);
    mesh.name = `kit.${role}`;
    mesh.castShadow = ['panel', 'trim'].includes(role); // what closes the rooms to the sun; floors and furniture sit in its shade
    mesh.receiveShadow = !mesh.material.isMeshBasicMaterial;
    root.add(mesh);
  }
  const glassObjs = glassMeshes(glass);
  for (const o of glassObjs) { geos.push(o.geometry); owned.push(o.material); root.add(o); }

  // moss and foliage (hydroponics): textures and the fern kit load in the browser only
  const textures = [];
  let mossMat = null;
  if (moss.length) {
    const tex = (url, srgb) => { const t = loadTexture(url); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; textures.push(t); return t; };
    mossMat = std({ name: 'kit.moss', map: tex(KIT_ASSETS.moss.map, true), normalMap: tex(KIT_ASSETS.moss.normalMap), color: 0x9fb08a, vertexColors: true, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const geo = boxUV(mergeGeometries(moss.map((g) => g.toNonIndexed())), KIT_TILE.moss);
    moss.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(geo, mossMat);
    mesh.name = 'kit.moss';
    mesh.receiveShadow = true;
    geos.push(geo);
    root.add(mesh);
  }
  const loader = loadModel === undefined ? (typeof document === 'undefined' ? null : (url) => new GLTFLoader().loadAsync(url)) : loadModel;
  const ferns = [];
  const ready = plants.length && loader ? loader(KIT_ASSETS.fern).then((gltf) => {
    const meshes = [];
    gltf.scene.traverse((o) => { if (o.isMesh && o.geometry.index?.count < 3000) meshes.push(o); }); // the two lighter clumps
    meshes.forEach((src, k) => {
      const list = plants.filter((p) => p[5] % meshes.length === k);
      if (!list.length) return;
      const inst = new THREE.InstancedMesh(src.geometry, src.material, list.length), m = new THREE.Matrix4(), q = new THREE.Quaternion();
      list.forEach(([x, y, z, rot, s], i) => inst.setMatrixAt(i, m.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot), new THREE.Vector3(s, s, s))));
      inst.name = 'kit.fern';
      inst.castShadow = false; inst.receiveShadow = true;
      if (src.material.map) src.material.map.colorSpace = THREE.SRGBColorSpace;
      src.material.color?.multiplyScalar(0.85);
      root.add(inst);
      ferns.push(inst);
    });
  }).catch((e) => console.warn('lab kit: foliage failed to load', e)) : Promise.resolve();

  let t = 0;
  return {
    root, ready, materials: M,
    update(dt = 0) {
      t += dt;
      M.flicker.color.setScalar(flickerLevel(t, 3, calm));
    },
    dispose() {
      root.removeFromParent();
      for (const g of geos) g.dispose();
      for (const m of owned) m.dispose();
      for (const x of textures) x.dispose();
      for (const f of ferns) { f.dispose(); f.geometry.dispose(); [f.material].flat().forEach((m) => { m.map?.dispose(); m.dispose(); }); }
    },
  };
}
