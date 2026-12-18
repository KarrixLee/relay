import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Printed vinyl stickers. Original simplified artwork drawn procedurally into one atlas
// (a DataTexture, no DOM, so Node tests build it) and batched into one mesh, one draw call.
// Placement is plain data; tests keep every sticker off portal hosts, glass and the door sign side.

export const ATLAS = 1024;
// region in atlas pixels [x, y, w, h], y down; size in metres [w, h]
const STICKERS = {
  exit: { px: [0, 0, 512, 256], size: [0.72, 0.36] },
  stand: { px: [512, 0, 512, 256], size: [0.9, 0.45] },
  energy: { px: [0, 256, 512, 256], size: [0.7, 0.35] },
  arrow: { px: [512, 256, 512, 192], size: [0.64, 0.24] },
  water: { px: [0, 512, 256, 320], size: [0.44, 0.55] },
  chamber: { px: [256, 512, 384, 192], size: [0.44, 0.22] },
  tag: { px: [640, 512, 192, 288], size: [0.14, 0.21] },
  // tutorial wayfinding plates: step number, space, which way
  wayLab: { px: [0, 832, 340, 192], size: [0.9, 0.51] },
  wayBay: { px: [340, 832, 340, 192], size: [0.9, 0.51] },
  wayDeck: { px: [680, 832, 340, 192], size: [0.9, 0.51] },
};

// → [{ sticker, center, normal, up, size }]. normal points out of the surface into the room.
export function decalPlacements(level) {
  const out = [];
  const put = (sticker, center, normal, up) => out.push({ sticker, center, normal, up, size: STICKERS[sticker].size });
  const [px, py, pz] = level.pad.position;
  const d = level.door, disp = level.dispenser.position;
  const FLOOR = [0, 1, 0], READ_FROM_SOUTH = [0, 0, -1];
  // exit sticker on the west side of the door (the door sign side, east, stays clear)
  put('exit', [d.position[0] - d.width / 2 - 1.42, d.position[1] + 1.75, d.position[2] + d.depth / 2], [0, 0, 1], [0, 1, 0]);
  // route arrow on the west wall where the path turns north to the door
  put('arrow', [-8, py + 1.4, pz - 1], [1, 0, 0], [0, 1, 0]);
  // liquid hazard at the trench edge, on the deck the player starts from (Spillway: the cell bay)
  put('water', level.solids.some((s) => s.id === 'deck.bay') ? [-5.4, 0, 2.62] : [0.8, 0, 2.62], FLOOR, READ_FROM_SOUTH);
  put('stand', [disp[0] + 0.3, 0, disp[2] + 0.85], FLOOR, READ_FROM_SOUTH);
  put('energy', [px, py, pz + 1], FLOOR, READ_FROM_SOUTH);
  const bay = level.solids.some((s) => s.id === 'deck.bay');
  put('chamber', [-8, 1.75, bay ? 9.9 : 8.6], [1, 0, 0], [0, 1, 0]);
  put('tag', [-8, 1.7, bay ? 9.4 : 8.1], [1, 0, 0], [0, 1, 0]);
  if (bay) { // Spillway's tutorial route: lobby → portal lab, gallery → cell bay, bay → the panel to the deck
    put('wayLab', [3.78, 1.95, 5], [0, 0, 1], [0, 1, 0]);
    put('wayBay', [1.6, 3.7, 4.5], [0, 0, -1], [0, 1, 0]);
    put('wayDeck', [-8, 2.3, 8.5], [1, 0, 0], [0, 1, 0]);
  }
  return out;
}

// ---------- tiny raster kit (pixel space of one sticker, y down) ----------

// 5x7 capitals, one row per entry, bit 4 = left column. '*' is a centred dot.
const FONT = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30], E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17], Y: [17, 17, 17, 10, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31], 0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14],
  2: [14, 17, 1, 2, 4, 8, 31], 3: [31, 2, 4, 2, 1, 17, 14], 4: [2, 6, 10, 18, 31, 2, 2],
  5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8],
  8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12], '-': [0, 0, 0, 31, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 12, 12], '/': [0, 1, 2, 4, 8, 16, 0], ':': [0, 12, 12, 0, 12, 12, 0], '*': [0, 0, 0, 12, 12, 0, 0],
};
// is pixel (x, y) inked by `str` centred at (cx, cy) with dot size s?
function text(x, y, str, cx, cy, s) {
  const gx = Math.floor((x - (cx - (str.length * 6 - 1) * s / 2)) / s), gy = Math.floor((y - (cy - 3.5 * s)) / s);
  if (gy < 0 || gy > 6 || gx < 0) return false;
  const ch = str[Math.floor(gx / 6)], col = gx % 6;
  if (!ch || col > 4) return false;
  return ((FONT[ch]?.[gy] ?? 0) >> (4 - col)) & 1;
}
const seg = (x, y, ax, ay, bx, by, r) => { // capsule
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy) < r;
};
const rect = (x, y, x0, y0, x1, y1) => x >= x0 && x < x1 && y >= y0 && y < y1;
const ring = (x, y, w, h, b) => !rect(x, y, b, b, w - b, h - b);
const tri = (x, y, cx, top, half, h) => y > top && y < top + h && Math.abs(x - cx) < ((y - top) / h) * half; // point up
const hash = (x, y, k) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(k, 2246822519); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
const blot = (x, y, k, scale) => { // smooth value noise 0..1
  const fx = x / scale, fy = y / scale, ix = Math.floor(fx), iy = Math.floor(fy), u = fx - ix, v = fy - iy;
  const a = hash(ix, iy, k), b = hash(ix + 1, iy, k), c = hash(ix, iy + 1, k), d = hash(ix + 1, iy + 1, k);
  const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
};
const C = { teal: [18, 168, 178], white: [238, 238, 230], green: [24, 132, 74], yellow: [228, 172, 30], black: [26, 26, 26], slate: [44, 50, 58], red: [196, 44, 36], grey: [150, 150, 146] };

// running figure entering a doorway, drawn with capsules; (ox, oy) top-left, s = scale (≈px per unit)
function runner(x, y, ox, oy, s, flip) {
  const X = (v) => ox + (flip ? 10 - v : v) * s, Y = (v) => oy + v * s, r = 0.75 * s;
  return Math.hypot(x - X(6.3), y - Y(1.2)) < 1.15 * s
    || seg(x, y, X(5.6), Y(3), X(4.4), Y(6.6), r * 1.25) // torso
    || seg(x, y, X(5.4), Y(3.4), X(7.4), Y(4.6), r) || seg(x, y, X(7.4), Y(4.6), X(8.6), Y(3.6), r) // front arm
    || seg(x, y, X(5.4), Y(3.4), X(3.4), Y(4.2), r) || seg(x, y, X(3.4), Y(4.2), X(2.4), Y(5.6), r) // back arm
    || seg(x, y, X(4.4), Y(6.6), X(6.6), Y(8), r) || seg(x, y, X(6.6), Y(8), X(6.8), Y(10.4), r) // front leg
    || seg(x, y, X(4.4), Y(6.6), X(3.2), Y(8.8), r) || seg(x, y, X(3.2), Y(8.8), X(1), Y(9.6), r); // back leg
}
const arrowR = (x, y, x0, cy, len, t) => seg(x, y, x0, cy, x0 + len - t, cy, t / 2) || (x > x0 + len - 2.2 * t && x < x0 + len && Math.abs(y - cy) < (x0 + len - x) * 0.9);

// Wayfinding plate: a teal step disc, the space's name and an arrow pointing the way (+u).
const way = (num, label) => (x, y) => {
  if (Math.hypot(x - 70, y - 96) < 52) return text(x, y, num, 70, 98, 9) ? C.white : C.teal;
  if (text(x, y, label, 210, 70, 3.3)) return C.white;
  if (arrowR(x, y, 128, 138, 168, 24)) return C.teal;
  if (rect(x, y, 128, 104, 296, 107)) return C.grey;
  return C.slate;
};

// Each painter returns an [r, g, b] or null (transparent) for pixel (x, y) of a w×h sticker.
const PAINT = {
  wayLab: way('1', 'PORTAL LAB'),
  wayBay: way('2', 'CELL BAY'),
  wayDeck: way('3', 'POWER DECK'),
  exit(x, y, w, h) {
    if (text(x, y, 'EXIT', 150, 214, 6.4)) return C.white;
    if (ring(x - 184, y - 30, 88, 140, 9) && rect(x, y, 184, 30, 272, 170)) return C.white; // doorway
    if (runner(x, y, 96, 32, 12, false)) return C.white;
    if (arrowR(x, y, 320, 110, 150, 34)) return C.white;
    if (rect(x, y, 300, 22, 304, 234)) return C.white; // divider
    return C.green;
  },
  arrow(x, y, w, h) {
    if (runner(x, y, 40, 30, 12, false)) return C.white;
    if (text(x, y, 'EXIT', 228, 96, 8)) return C.white;
    if (arrowR(x, y, 352, 96, 128, 40)) return C.white;
    return C.green;
  },
  water(x, y, w, h) {
    if (ring(x, y, w, h, 10)) return C.black;
    if (tri(x, y, 128, 30, 100, 170) && !tri(x, y, 128, 58, 74, 126)) return C.black;
    for (const wy of [150, 172]) if (Math.abs(y - (wy + 7 * Math.sin((x - 60) / 11))) < 5 && x > 84 && x < 172) return C.black;
    if (Math.abs(x - 128) < 7 && y > 84 && y < 128) return C.black; // drop
    if (Math.hypot(x - 128, y - 132) < 8) return C.black;
    if (text(x, y, 'CAUTION', 128, 232, 5)) return C.black;
    if (text(x, y, 'DEEP WATER', 128, 276, 3.6)) return C.black;
    return C.yellow;
  },
  stand(x, y, w, h) {
    if (ring(x, y, w, h, 26)) return (Math.floor((x + y) / 26) & 1) ? C.black : C.yellow;
    if (text(x, y, 'STAND CLEAR', 256, 104, 6.2)) return C.black;
    if (text(x, y, 'FALLING OBJECTS', 256, 170, 4.2)) return C.black;
    return C.yellow;
  },
  energy(x, y, w, h) {
    if (ring(x, y, w, h, 8)) return C.black;
    if (tri(x, y, 110, 30, 84, 160) && !tri(x, y, 110, 56, 60, 116)) return C.black;
    if (seg(x, y, 124, 88, 98, 140, 7) || seg(x, y, 98, 140, 124, 140, 7) || seg(x, y, 124, 140, 100, 190, 7)) return C.black; // bolt
    if (text(x, y, 'HIGH ENERGY', 345, 98, 4.2)) return C.black;
    if (text(x, y, 'DO NOT TOUCH', 345, 160, 3.7)) return C.red;
    return C.yellow;
  },
  chamber(x, y, w, h) {
    if (text(x, y, 'TEST CHAMBER', 192, 40, 3.4)) return C.grey;
    if (text(x, y, 'TC-01', 192, 112, 11)) return C.white;
    if (rect(x, y, 30, 160, 354, 164)) return C.grey;
    return C.slate;
  },
  tag(x, y, w, h) {
    if (rect(x, y, 0, 0, w, 64)) return text(x, y, 'INSPECTED', 96, 32, 3) ? C.white : C.red;
    if (Math.hypot(x - 96, y - 92) < 12) return null; // hanging hole
    for (const ly of [150, 190, 230]) if (rect(x, y, 22, ly, 170, ly + 3)) return C.black;
    if (text(x, y, 'BY', 40, 140, 2.4) || text(x, y, 'DATE', 50, 180, 2.4)) return C.black;
    if (text(x, y, '11/26', 120, 178, 2.6)) return [40, 60, 150]; // pen entry
    return C.white;
  },
};
// wear per sticker: peel = which corner is folded back, scuff = floor traffic
const WEAR = { wayLab: {}, wayBay: {}, wayDeck: {}, exit: { peel: 'tr' }, water: { peel: 'tl', scuff: 1 }, stand: { scuff: 1 }, energy: { scuff: 0.6 }, arrow: {}, chamber: {}, tag: {} };

export function drawAtlas() {
  const data = new Uint8Array(ATLAS * ATLAS * 4);
  let k = 0;
  for (const [name, { px: [rx, ry, w, h] }] of Object.entries(STICKERS)) {
    k++;
    const wear = WEAR[name], P = Math.round(Math.min(w, h) * 0.22);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // corner rounding of the die cut
        const cr = 10, qx = Math.min(x, w - 1 - x), qy = Math.min(y, h - 1 - y);
        if (qx < cr && qy < cr && Math.hypot(cr - qx, cr - qy) > cr) continue;
        let c = PAINT[name](x, y, w, h), shade = 1;
        if (!c) continue;
        if (wear.peel) {
          // fold back the corner: the triangle beyond the fold is gone, its mirror shows the backing
          const fx = wear.peel[1] === 'r' ? w - 1 - x : x, fy = wear.peel[0] === 'b' ? h - 1 - y : y;
          if (fx + fy < P) continue;
          if (fx < P && fy < P) { c = [222, 220, 210]; shade = 0.8 + 0.2 * ((fx + fy - P) / P); }
          else if (fx + fy < P + 5) shade = 0.7; // shadow under the fold
        }
        // ink wear: soft grime blotches, specks of lost ink, scratches on floor stickers
        const grime = blot(x, y, k, 40);
        shade *= 0.93 + 0.07 * grime;
        if (hash(x, y, k) > 0.996 || (wear.scuff && blot(x, y, k + 9, 6) > 1 - 0.05 * wear.scuff * (0.6 + grime))) c = [205, 203, 196];
        if (wear.scuff && seg(x, y, w * 0.1, h * 0.7, w * 0.62, h * 0.52, 1.2)) c = [205, 203, 196];
        const o = ((ATLAS - 1 - (ry + y)) * ATLAS + rx + x) * 4; // texture row 0 is the bottom
        data[o] = c[0] * shade; data[o + 1] = c[1] * shade; data[o + 2] = c[2] * shade; data[o + 3] = 255;
      }
    }
  }
  return data;
}

// → Mesh (lit, shadow-receiving, slightly glossier than the walls). The owner disposes it and its map.
export function createDecals(level) {
  const tex = new THREE.DataTexture(drawAtlas(), ATLAS, ATLAS);
  Object.assign(tex, { colorSpace: THREE.SRGBColorSpace, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 8, needsUpdate: true });
  // colour < 1 keeps printed inks in the walls' albedo range so the key light does not bleach them
  const mat = new THREE.MeshStandardMaterial({ name: 'decals', map: tex, color: 0xb4b4b4, roughness: 0.75, metalness: 0, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const parts = decalPlacements(level).map(({ sticker, center, normal, up, size }) => {
    const [rx, ry, w, h] = STICKERS[sticker].px;
    const g = new THREE.PlaneGeometry(...size);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (rx + uv.getX(i) * w) / ATLAS, 1 - (ry + (1 - uv.getY(i)) * h) / ATLAS);
    const n = new THREE.Vector3(...normal), u = new THREE.Vector3(...up), r = new THREE.Vector3().crossVectors(u, n);
    return g.applyMatrix4(new THREE.Matrix4().makeBasis(r, u, n).setPosition(n.multiplyScalar(0.002).add(new THREE.Vector3(...center))));
  });
  const geo = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'decals';
  mesh.receiveShadow = true;
  return mesh;
}
