import { fitLifts, turnLift } from './transit.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createMaterials } from './materials.js';
import { boxUV } from './index.js';
import { createGlassMaterial, GLASS_RENDER_ORDER } from './glass.js';
import { CAB, LIFT, liftPose } from '../sim/lift.js';

// Lift cabs and their shafts. Original design: a square freight cab with a heavy plated frame,
// solid kick panels under a teal rail line, clear safety glass above, a machinery crown
// with twin cable drums, bi-parting glass leaves that run in a pocket inside the front wall,
// and a control column with three lamps and a six-segment travel bar. It rides rack-style
// guide rails on the front and back walls of a dark lined shaft banded with guide lights.
// Every pose comes from snapshot.lifts; the simulation (src/sim/lift.js) owns the motion.

const TEAL = [0.12, 0.95, 0.85], AMBER = [1.7, 0.75, 0.18], WHITE = [1.5, 1.7, 1.75], OFF = [0.03, 0.05, 0.06];
const PANEL = [1.25, 1.45, 1.5]; // ceiling diffuser
const SEGMENTS = 6, STRIP_STEP = 1.1;
export const SHAFT_LINING = 0.005; // lining face this far inside the footprint

// Cab-local points (canonical frame: doors face -z, origin = floor top centre).
// Guide shoes ride the rails at x ±RAIL on the front and back faces, low and high.
export const RAIL = 0.72;
export function shoePoints(def) {
  const hz = def.size[1] / 2 - 0.015, out = [];
  for (const z of [-hz, hz]) for (const x of [-RAIL, RAIL]) for (const y of [0.12, CAB.height + 0.1]) out.push([x, y, z]);
  return out;
}
// Pneumatic vents: four at the base corners outside the walls, two at the door head.
export function ventPoints(def) {
  const hx = def.size[0] / 2 - 0.01, hz = def.size[1] / 2 - 0.01, d = CAB.door / 2;
  return [[-hx, 0.16, -hz], [hx, 0.16, -hz], [-hx, 0.16, hz], [hx, 0.16, hz], [-d, CAB.doorHeight, -hz], [d, CAB.doorHeight, -hz]];
}
// Cab-local → world for a lift at a vertical offset (doors on +z turn the cab half round).
export function cabPoint(def, offset, p, out) { // indexes, not destructuring: no iterator per call
  const s = def.door < 0 ? 1 : -1;
  return out.set(def.floor[0] + s * p[0], def.floor[1] + offset + p[1], def.floor[2] + s * p[2]);
}

// Shaft layout under a lift. A tight lined throat runs from the rest floor down `throat` metres
// (level.lifts[id].throat: the deck it passes through); below it the shaft opens into a wide
// well, WELL metres clear of the cab on every side, down to the pit. bands = guide-light strips
// as [y, x0, z0, x1, z1] along a wall face (throat walls above the neck, well walls below).
// level.lifts[id].well overrides the clearance where other rooms crowd the shaft.
export const WELL = 0.7;
export function shaftLayout(def) {
  const [cx, fy, cz] = def.floor, hx = def.size[0] / 2 - SHAFT_LINING, hz = def.size[1] / 2 - SHAFT_LINING;
  const bottom = fy - LIFT.depth - CAB.plinth - 0.3, top = fy - 0.004, neck = fy - (def.throat ?? 1);
  const wx = hx + (def.well ?? WELL), wz = hz + (def.well ?? WELL), bands = [];
  for (let y = bottom + 0.6; y < top - 0.2; y += STRIP_STEP) {
    const throat = y > neck, ex = throat ? hx : wx, ez = throat ? hz : wz, f = throat ? 0.55 : wx - 0.2;
    bands.push([y, cx - ex, cz - ez, cx - ex, cz + ez], [y, cx + ex, cz - ez, cx + ex, cz + ez]);
    bands.push([y, cx - f, cz - ez, cx + f, cz - ez], [y, cx - f, cz + ez, cx + f, cz + ez]);
  }
  return { cx, cz, hx, hz, wx, wz, bottom, top, neck, bands };
}

const pulse = (t, length = 0.9) => (t < 0 || t > length ? 0 : Math.min(1, t / 0.04) * (1 - t / length) ** 2);

/**
 * createLifts(level, {low, materials, loadTexture}) → {group, cabs, update(snapshot, frame), dispose()}
 * materials: the chamber's createMaterials() set (shared, never disposed here).
 */
export function createLifts(level, opts = {}) {
  const low = !!opts.low;
  const ownMats = opts.materials ? null : createMaterials(opts.loadTexture);
  const mats = opts.materials ?? ownMats;
  const geometries = [], materials = [];
  const own = (x, list) => (list.push(x), x);
  const glass = own(createGlassMaterial({ lab: true }), materials);
  // Each pane is a closed box. From either side the nearer face alone gives
  // a reflection, avoiding stacked tint as the doors slide behind the jambs.
  glass.side = THREE.FrontSide;
  glass.color.setHex(0x424b4d);
  glass.opacity = 0.055;
  glass.userData.glass.fresnelAlpha.value = 0.42;
  glass.userData.glass.specBoost.value = 0.28;
  const glow = own(new THREE.MeshBasicMaterial({ name: 'liftLights', vertexColors: true }), materials);
  // dark shaft lining: the wall finish's maps (shared, not owned) at a much lower albedo
  const liningMat = own(mats.wall.clone(), materials);
  liningMat.name = 'liftLining';
  liningMat.color.setHex(0x14181b);
  // light painted steel for the frame: reads apart from the dark chamber trim and the kick panels
  const steel = own(new THREE.MeshStandardMaterial({ name: 'liftSteel', color: 0xc3c9cd, metalness: 0.3, roughness: 0.4 }), materials);
  const chrome = own(new THREE.MeshStandardMaterial({ name: 'liftChrome', color: 0xc9d0d6, metalness: 1, roughness: 0.22 }), materials);
  const group = new THREE.Group();
  group.name = 'lifts';

  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  // box from min/max corners
  const span = (x0, y0, z0, x1, y1, z1) => box(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  const merged = (parts, tile) => {
    const geo = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    return own(tile ? boxUV(geo, tile) : geo, geometries);
  };
  const mesh = (geo, mat, name, parent, shadows = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.castShadow = m.receiveShadow = shadows;
    parent.add(m);
    return m;
  };
  // emissive parts with per-part colours; ranges[name] = [first vertex, count] for recolouring
  function lights(parts, name, parent) {
    const geo = merged(parts.map((p) => p.geo));
    const color = new Float32Array(geo.attributes.position.count * 3);
    const ranges = {};
    let v = 0;
    for (const p of parts) {
      const n = p.count;
      for (let i = 0; i < n; i++) color.set(p.color, (v + i) * 3);
      if (p.key) ranges[p.key] = [v, n];
      v += n;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(color, 3).setUsage(THREE.DynamicDrawUsage));
    const m = mesh(geo, glow, name, parent, false);
    return { mesh: m, color, ranges, attr: geo.attributes.color };
  }
  const lit = (geo, color, key) => ({ geo, color, key, count: geo.attributes.position.count });

  // ---------------- cab ----------------
  function buildCab(def) {
    const hx = def.size[0] / 2, hz = def.size[1] / 2, i = CAB.inset, W = CAB.wall, H = CAB.height, d = CAB.door / 2;
    const x0 = -hx + i, x1 = hx - i, zf = -hz + i, zfi = zf + CAB.front, zb = hz - i - (def.rearClearance ?? 0), zbi = zb - W;
    // low dark kick panels, a tall glass band, a dark fascia from door height to the roof
    const KICK = 0.5, SILL = 0.06, FASCIA = CAB.doorHeight, POST = 0.08, CTRL = 1.5;
    const cab = new THREE.Group();
    cab.name = def.id;
    cab.position.fromArray(def.floor);
    if (def.door > 0) cab.rotation.y = Math.PI;
    group.add(cab);

    const frame = [], panels = [], panes = [], glowParts = [];
    // floor: plinth inset from the shaft lining, diamond plate walking surface
    const p = 0.007;
    panels.push(span(-hx + p, -CAB.plinth, -hz + p, hx - p, -0.012, hz - p));
    const deck = merged([span(-hx + p, -0.012, -hz + p, hx - p, 0, hz - p)], 0.5);
    mesh(deck, mats.deck, `${def.id}.floor`, cab);
    // corner posts, full height
    for (const [x, z] of [[x0, zf], [x1 - POST, zf], [x0, zb - POST], [x1 - POST, zb - POST]]) frame.push(span(x, 0, z, x + POST, H, z + POST));
    // a wall along axis 'x' (thin in x: a = x range, b = z range) or 'z'
    const along = (axis, a0, a1, b0, b1, y0, y1) => (axis === 'x' ? span(a0, y0, b0, a1, y1, b1) : span(b0, y0, a0, b1, y1, a1));
    const wall = (axis, a0, a1, b0, b1, inner) => {
      const m = (a0 + a1) / 2, mid = (b0 + b1) / 2;
      panels.push(along(axis, a0, a1, b0, b1, 0, KICK), along(axis, a0, a1, b0, b1, FASCIA, H));
      frame.push(along(axis, a0, a1, b0, b1, KICK, KICK + SILL));
      panes.push(along(axis, m - 0.015, m + 0.015, b0, b1, KICK + SILL, FASCIA));
      if (b1 - b0 > 1) frame.push(along(axis, a0, a1, mid - 0.025, mid + 0.025, KICK + SILL, FASCIA));
      // handrail on stand-offs, inside
      const r = inner + Math.sign(inner - m) * 0.06;
      frame.push(along(axis, r - 0.018, r + 0.018, b0 + 0.08, b1 - 0.08, 0.93, 0.966));
      for (const b of [b0 + 0.14, b1 - 0.14]) frame.push(along(axis, Math.min(inner, r), Math.max(inner, r), b - 0.012, b + 0.012, 0.935, 0.96));
      // teal lines: kick top and fascia underline, inside and out
      for (const f of [a0, a1]) {
        glowParts.push(lit(along(axis, f - 0.003, f + 0.003, b0, b1, KICK - 0.03, KICK - 0.008), TEAL));
        glowParts.push(lit(along(axis, f - 0.003, f + 0.003, b0, b1, FASCIA + 0.008, FASCIA + 0.03), TEAL));
      }
    };
    wall('x', x0, x0 + W, zf + POST, zb - POST, x0 + W);
    wall('x', x1 - W, x1, zf + POST, zb - POST, x1 - W);
    wall('z', zbi, zb, x0 + POST, x1 - POST, zbi);
    // front: jambs with glass toward the inside of the leaf pocket; the right one a control column
    const jamb = (b0, b1, kick) => {
      panels.push(span(b0, 0, zfi - 0.035, b1, kick, zfi), span(b0, 0, zf, b1, kick, zf + 0.035), span(b0, FASCIA, zf, b1, H, zfi));
      frame.push(span(b0, kick, zf, b1, kick + SILL, zfi));
      panes.push(span(b0, kick + SILL, zfi - 0.03, b1, FASCIA, zfi - 0.005));
      for (const f of [zf, zfi]) glowParts.push(lit(span(b0, FASCIA + 0.008, f - 0.003, b1, FASCIA + 0.03, f + 0.003), TEAL));
    };
    jamb(x0 + POST, -d, KICK);
    jamb(d, x1 - POST, CTRL);
    panels.push(span(-d, FASCIA, zf, d, H, zfi)); // header
    for (const f of [zf, zfi]) glowParts.push(lit(span(-d, FASCIA + 0.008, f - 0.003, d, FASCIA + 0.03, f + 0.003), TEAL));
    // roof slab with a light rim, crown: motor housing, twin cable drums on pedestals
    frame.push(span(x0 - 0.0, H, zf, x1, H + 0.12, zb));
    const crown = [span(-0.45, H + 0.12, -0.3, 0.45, H + 0.34, 0.3), span(-0.3, H + 0.34, -0.2, 0.3, H + 0.38, 0.2)];
    for (const s of [-1, 1]) {
      crown.push(new THREE.CylinderGeometry(0.12, 0.12, 0.22, low ? 12 : 24).rotateZ(Math.PI / 2).translate(s * 0.62, H + 0.27, 0));
      crown.push(span(s * 0.62 - 0.1, H + 0.12, -0.05, s * 0.62 + 0.1, H + 0.2, 0.05));
    }
    // guide shoes: cheek plates either side of each rail, in the gap outside the walls
    for (const z of [-hz + 0.004, hz - 0.004]) for (const x of [-RAIL, RAIL]) for (const y of [0.12, H + 0.1]) {
      const zz = z < 0 ? [z, zf] : [zb, z];
      for (const s of [-1, 1]) crown.push(span(x + s * 0.035 - 0.012, y - 0.08, zz[0], x + s * 0.035 + 0.012, y + 0.08, zz[1]));
    }
    // control plate on the inner face of the right column
    const cx = (d + x1 - POST) / 2;
    frame.push(span(cx - 0.12, 1.06, zfi, cx + 0.12, 1.44, zfi + 0.018));
    mesh(merged(frame), steel, `${def.id}.frame`, cab);
    mesh(merged([...panels, ...crown]), mats.coated, `${def.id}.panels`, cab);
    const paneMesh = mesh(merged(panes), glass, `${def.id}.glass`, cab, false);
    paneMesh.renderOrder = GLASS_RENDER_ORDER;

    // floor edge lines, post inlays, ceiling diffuser, travel bar inside and out, control column
    for (const b of [x0 + W, x1 - W]) glowParts.push(lit(span(b - 0.003, 0.002, zfi, b + 0.003, 0.03, zbi), TEAL));
    glowParts.push(lit(span(x0 + W, 0.002, zbi - 0.003, x1 - W, 0.03, zbi + 0.003), TEAL));
    for (const [x, z] of [[x0 + POST, zfi], [x1 - POST, zfi], [x0 + POST, zbi], [x1 - POST, zbi]]) glowParts.push(lit(span(x - 0.006, KICK + 0.1, z - 0.006, x + 0.006, FASCIA - 0.05, z + 0.006), TEAL));
    const zc = (zf + zb) / 2;
    glowParts.push(lit(span(-0.55, H - 0.012, zc - 0.55, 0.55, H - 0.004, zc + 0.55), PANEL, 'panel'));
    const seg = (2 * d - 0.16) / SEGMENTS;
    for (let k = 0; k < SEGMENTS; k++) {
      const sx = -d + 0.08 + k * seg;
      glowParts.push(lit(span(sx + 0.008, 2.36, zfi - 0.003, sx + seg - 0.008, 2.42, zfi + 0.003), OFF, `bar${k}`));
      glowParts.push(lit(span(sx + 0.008, 2.36, zf - 0.003, sx + seg - 0.008, 2.42, zf + 0.003), OFF, `out${k}`));
    }
    // control plate lamps and travel bar
    for (let k = 0; k < 3; k++) glowParts.push(lit(span(cx - 0.075 + k * 0.075 - 0.022, 1.36, zfi + 0.018, cx - 0.075 + k * 0.075 + 0.022, 1.4, zfi + 0.024), OFF, `lamp${k}`));
    for (let k = 0; k < SEGMENTS; k++) glowParts.push(lit(span(cx - 0.05, 1.1 + k * 0.04, zfi + 0.018, cx + 0.05, 1.13 + k * 0.04, zfi + 0.024), OFF, `level${k}`));
    const emit = lights(glowParts, `${def.id}.lights`, cab);

    // leaves: plated frame round a glass pane, in the middle of the front wall's depth
    const lz = (zf + zfi) / 2, L = CAB.leaf, B = 0.045, R = 0.14;
    const leafFrame = merged([
      span(-d / 2, 0, lz - L / 2, d / 2, R, lz + L / 2), span(-d / 2, CAB.doorHeight - B, lz - L / 2, d / 2, CAB.doorHeight, lz + L / 2),
      span(-d / 2, R, lz - L / 2, -d / 2 + B, CAB.doorHeight - B, lz + L / 2), span(d / 2 - B, R, lz - L / 2, d / 2, CAB.doorHeight - B, lz + L / 2),
    ]);
    const leafGlass = own(span(-d / 2 + B, R, lz - 0.012, d / 2 - B, CAB.doorHeight - B, lz + 0.012), geometries);
    const leaves = [-1, 1].map((s) => {
      const pivot = new THREE.Group();
      pivot.name = `${def.id}.leaf${s < 0 ? 'L' : 'R'}`;
      pivot.userData.side = s;
      cab.add(pivot);
      mesh(leafFrame, steel, `${pivot.name}.frame`, pivot);
      const g = mesh(leafGlass, glass, `${pivot.name}.glass`, pivot, false);
      g.renderOrder = GLASS_RENDER_ORDER;
      return pivot;
    });
    return { def, cab, leaves, emit, last: -1 };
  }

  // ---------------- shafts (static, both lifts in shared meshes) ----------------
  const lining = [], steelParts = [], rails = [], pit = [], bands = [], shaftInfo = [];
  const T = 0.04;
  // wall slab just outside the face x = a (side) or z = a (front/back) from y0 to y1
  const slab = (axis, a, out, u0, u1, y0, y1) => (axis === 'x'
    ? span(Math.min(a, a + out * T), y0, u0, Math.max(a, a + out * T), y1, u1)
    : span(u0, y0, Math.min(a, a + out * T), u1, y1, Math.max(a, a + out * T)));
  for (const def of Object.values(level.lifts ?? {})) {
    const { cx, cz, hx, hz, wx, wz, bottom, top, neck, bands: rows } = shaftLayout(def);
    // throat: lined at the footprint, ribbed between the bands
    for (const s of [-1, 1]) {
      lining.push(slab('x', cx + s * hx, s, cz - hz - T, cz + hz + T, neck, top), slab('z', cz + s * hz, s, cx - hx, cx + hx, neck, top));
      for (let y = neck + 0.25; y < top - 0.1; y += STRIP_STEP / 2) {
        steelParts.push(slab('x', cx + s * hx, -0.35, cz - hz, cz + hz, y, y + 0.05), slab('z', cz + s * hz, -0.35, cx - hx, cx + hx, y, y + 0.05));
      }
      // well: walls, the ring under the throat, corner columns
      lining.push(slab('x', cx + s * wx, s, cz - wz - T, cz + wz + T, bottom, neck), slab('z', cz + s * wz, s, cx - wx, cx + wx, bottom, neck));
      lining.push(span(cx - wx, neck - 0.06, s < 0 ? cz - wz : cz + hz, cx + wx, neck - 0.01, s < 0 ? cz - hz : cz + wz));
      lining.push(span(s < 0 ? cx - wx : cx + hx, neck - 0.06, cz - hz, s < 0 ? cx - hx : cx + wx, neck - 0.01, cz + hz));
      for (const t of [-1, 1]) steelParts.push(span(cx + s * wx - (s > 0 ? 0.18 : 0), bottom, cz + t * wz - (t > 0 ? 0.18 : 0), cx + s * wx + (s < 0 ? 0.18 : 0), neck - 0.06, cz + t * wz + (t < 0 ? 0.18 : 0)));
    }
    pit.push(span(cx - wx, bottom - 0.05, cz - wz, cx + wx, bottom, cz + wz));
    for (const x of [cx - 0.5, cx + 0.5]) steelParts.push(new THREE.CylinderGeometry(0.09, 0.11, 0.28, 16).translate(x, bottom + 0.14, cz));
    // guide rails on the footprint planes; in the well they hang off brackets to the walls
    for (const s of [-1, 1]) for (const x of [cx - RAIL, cx + RAIL]) {
      const z = cz + s * hz;
      rails.push(span(x - 0.02, bottom, Math.min(z, z - s * 0.02), x + 0.02, top, Math.max(z, z - s * 0.02)));
      for (let y = bottom + 0.35; y < neck - 0.2; y += STRIP_STEP) steelParts.push(span(x - 0.03, y, Math.min(z, cz + s * wz), x + 0.03, y + 0.07, Math.max(z, cz + s * wz)));
    }
    // light bands: thin boxes standing 8 mm off their wall, toward the cab
    for (const [y, x0, z0, x1, z1] of rows) {
      if (x0 === x1) { const i = Math.sign(cx - x0) * 0.008; bands.push(span(Math.min(x0, x0 + i), y, z0, Math.max(x0, x0 + i), y + 0.05, z1)); }
      else { const i = Math.sign(cz - z0) * 0.008; bands.push(span(x0, y, Math.min(z0, z0 + i), x1, y + 0.05, Math.max(z0, z0 + i))); }
    }
    shaftInfo.push({ id: def.id, bottom, top, neck });
  }
  const shaft = new THREE.Group();
  shaft.name = 'lift.shafts';
  group.add(shaft);
  if (lining.length) {
    mesh(merged(lining, 4), liningMat, 'lift.shaftLining', shaft);
    mesh(merged(pit, 1), mats.ceiling, 'lift.shaftPit', shaft);
    mesh(merged(steelParts), mats.coated, 'lift.shaftSteel', shaft);
    mesh(merged(rails), chrome, 'lift.shaftRails', shaft);
    const bandMesh = mesh(merged(bands), glow, 'lift.shaftBands', shaft, false);
    const n = bandMesh.geometry.attributes.position.count, c = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) c.set(TEAL, k * 3);
    bandMesh.geometry.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  // arrival seam: flush steel frame round the deck opening with teal dashes
  const arrival = level.lifts?.arrival;
  if (arrival) {
    const [ax, ay, az] = arrival.floor, hx = arrival.size[0] / 2, hz = arrival.size[1] / 2, F = 0.07, Y = 0.003;
    mesh(merged([span(ax - hx - F, ay, az - hz - F, ax + hx + F, ay + Y, az - hz), span(ax - hx - F, ay, az + hz, ax + hx + F, ay + Y, az + hz + F),
      span(ax - hx - F, ay, az - hz, ax - hx, ay + Y, az + hz), span(ax + hx, ay, az - hz, ax + hx + F, ay + Y, az + hz)], 1), mats.machine, 'lift.seamFrame', shaft);
    const dash = [];
    for (let k = 0; k < 8; k++) {
      const u = -hx + (k + 0.5) * (2 * hx / 8);
      dash.push(span(ax + u - 0.07, ay + Y, az - hz - F / 2 - 0.01, ax + u + 0.07, ay + Y + 0.001, az - hz - F / 2 + 0.01));
    }
    const dashes = mesh(merged(dash), glow, 'lift.seamDashes', shaft, false);
    const n = dashes.geometry.attributes.position.count, c = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) c.set(TEAL, k * 3);
    dashes.geometry.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }

  const cabs = Object.values(level.lifts ?? {}).map(buildCab);
  const transit = fitLifts(cabs,opts.loadModel);
  // travelling cables from under each cab to the pit, stretched to fit every frame
  const cableGeo = merged([-1, 1].map((s) => new THREE.CylinderGeometry(0.014, 0.014, 1, 8).translate(s * 0.35, -0.5, 0.2)));
  for (const c of cabs) {
    c.cables = mesh(cableGeo, chrome, `${c.def.id}.cables`, shaft, false);
    c.cables.position.set(c.def.floor[0], 0, c.def.floor[2]);
    c.pit = shaftInfo.find((x) => x.id === c.def.id).bottom;
  }
  // one permanent cab light; it rides with whichever cab carries the player
  let light = null;
  if (!low) {
    light = new THREE.PointLight(0xeef4ff, 0, 5, 2);
    light.name = 'lift.cabLight';
    group.add(light);
  }

  // ---------------- per frame ----------------
  const POSE = { offset: 0, doors: 1 }, IDLE = { phase: 'idle', t: 0 };
  const PHASES = ['idle', 'arriving', 'open', 'closing', 'departing', 'gone'];
  const paint = (e, key, rgb, k = 1) => {
    const [v, n] = e.ranges[key];
    for (let i = v; i < v + n; i++) { e.color[i * 3] = rgb[0] * k; e.color[i * 3 + 1] = rgb[1] * k; e.color[i * 3 + 2] = rgb[2] * k; }
  };
  function update(snapshot = {}, frame = {}) {
    const states = snapshot.lifts ?? {};
    const exitRide = ['closing', 'departing', 'gone'].includes(states.exit?.phase);
    for (const c of cabs) {
      const key = c.def.id === 'lift.exit' ? 'exit' : 'arrival';
      const s = states[key] ?? IDLE;
      liftPose(s.phase, s.t, POSE);
      turnLift(c,POSE.doors);
      c.cab.position.y = c.def.floor[1] + POSE.offset;
      c.cables.position.y = c.cab.position.y - CAB.plinth;
      c.cables.scale.y = Math.max(0.01, c.cables.position.y - c.pit);
      const d = CAB.door / 2;
      for (const l of c.leaves) l.position.x = l.userData.side * (d / 2 + d * POSE.doors);
      // status: amber while moving, teal at rest; chime flash after the arrival stop
      const moving = (s.phase === 'arriving' && s.t < LIFT.ride + 0.1) || s.phase === 'departing';
      const chime = key === 'arrival' && s.phase === 'arriving' ? pulse(s.t - LIFT.ride - LIFT.chime) : key === 'exit' && s.phase === 'departing' ? pulse(s.t, 0.6) : 0;
      const travel = 1 + POSE.offset / LIFT.depth; // 0 at the bottom, 1 at rest
      const lit = Math.round(travel * SEGMENTS);
      const blink = Math.floor((s.t ?? 0) * 4) % 2;
      const doorsMoving = POSE.doors > 0 && POSE.doors < 1;
      const state = PHASES.indexOf(s.phase) * 1e5 + lit * 1e4 + (moving ? blink : 2) * 1e3 + Math.round(chime * 20) * 10 + (doorsMoving ? 1 : 0);
      if (state !== c.last) {
        c.last = state;
        const e = c.emit;
        const tone = moving ? AMBER : TEAL;
        for (let k = 0; k < SEGMENTS; k++) {
          const on = k < lit;
          paint(e, `bar${k}`, on ? tone : OFF, 1 + 1.5 * chime);
          paint(e, `out${k}`, on ? tone : OFF, 1 + 1.5 * chime);
          paint(e, `level${k}`, on ? tone : OFF, 1 + chime);
        }
        paint(e, 'lamp0', moving && blink ? AMBER : OFF);
        paint(e, 'lamp1', moving ? OFF : TEAL, 1 + 2 * chime);
        paint(e, 'lamp2', doorsMoving ? WHITE : OFF);
        paint(e, 'panel', PANEL, 1 + 0.6 * chime);
        e.attr.needsUpdate = true;
      }
      if (light && (key === 'exit') === exitRide) {
        light.position.set(c.def.floor[0], c.cab.position.y + CAB.height - 0.35, c.def.floor[2] + c.def.door * (c.def.rearClearance ?? 0) / 2);
        light.intensity = 1.1 + 3 * chime;
      }
    }
  }
  update();

  return {
    group,
    cabs,
    ready: transit.ready,
    shafts: shaftInfo,
    light,
    update,
    dispose() {
      transit.dispose();
      group.removeFromParent();
      light?.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      if (ownMats) {
        for (const m of Object.values(ownMats)) if (m.isMaterial) m.dispose();
        for (const t of ownMats.textures) t.dispose();
      }
    },
  };
}
