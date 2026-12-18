import { markRoute } from './securityRoute.js';
import { createLockdownWater } from './lockdownWater.js';
import { createRupture } from './rupture.js';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { createMaterials, MATERIAL_SPECS } from './materials.js';
import { createProps, buildTrail, stepTrail } from './props.js';
import { boxUV } from './index.js';
import { HDRI } from './dressing.js';
import { blockoutParts } from './blockout.js';
import { createLabKit, flickerLevel, rng } from './labKit.js';
import { createSentries } from './sentry.js';
import { drawIcon } from './signage.js';
import { zoneAt } from '../level.js';

// Renderer for chamber 3, Lockdown (src/level3.js). The architecture is the lab kit, one kit per
// space; hosts, door frame, emitter and emergency lamps come from blockout.js; this file adds the
// wreckage (the torn ceiling and the slab that fell out of it, the collapsed balcony floor, a
// stack of cargo crates, a fallen girder), the instruction plaques, the ion field and the security
// units (sentry.js).
//
// Performance: everything static is merged per zone and material, so a zone is a handful of
// draws and frustum culling works per zone; level.pvs hides whole zones the camera can't see
// (plus what an open portal shows); units swap to a block past 16 m (THREE.LOD); the two shadow
// lights only re-render their maps while their zone is drawn; texture anisotropy is capped.

const IDLE = new THREE.Color(0x5a1410), POWERED = new THREE.Color(0x38ffc8);
const FIELD = new THREE.Color(0.98, 0.27, 2.15); // saturated violet ion filaments
const V = (a) => new THREE.Vector3(...a);
const box = (min, max) => new THREE.BoxGeometry(...min.map((v, k) => Math.max(1e-4, max[k] - v))).translate(...min.map((v, k) => (v + max[k]) / 2));
const centre = (s) => s.min.map((v, k) => (v + s.max[k]) / 2);
const inBox = (p, b, pad = 0) => p.every((v, k) => v >= b.min[k] - pad && v <= b.max[k] + pad);

// zone of a point, or the nearest zone's when it sits in none
export function zoneOf(level, p) {
  const z = zoneAt(level, p);
  if (z) return z;
  let best = null, bd = Infinity;
  for (const zn of level.zones) {
    const d = Math.hypot(...p.map((v, k) => Math.max(zn.min[k] - v, 0, v - zn.max[k])));
    if (d < bd) { bd = d; best = zn.id; }
  }
  return best;
}
// zones to draw: the camera's zone's set, plus each open portal's host zone's set (null: all)
export function visibleZones(level, at, slots = []) {
  if (!at) return new Set(level.zones.map((z) => z.id));
  const out = new Set(level.pvs?.[at] ?? level.zones.map((z) => z.id));
  for (const s of slots ?? []) {
    const h = s && level.hosts.find((x) => x.id === s.hostId);
    if (h) for (const z of level.pvs?.[zoneOf(level, h.center)] ?? []) out.add(z);
  }
  return out;
}

// impact damage for the lab kit: worst round the torn ceiling and the fallen balcony floor
const DAMAGE = [[[-3.75, 6, 34.75], 9], [[-7, 0, 44], 7], [[-28, -2, -12], 10], [[-6.5, 0, -4], 5], [[-20, 2, -32], 9]];
export const damageAt = (p) => Math.min(1, Math.max(0.15, ...DAMAGE.map(([c, r]) => 1.2 - Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) / r)));
// light troughs: mostly dead; the corridor and the lab still burn, a few elsewhere stutter
const lampAt = ([x, y, z]) => (z > 50 ? 0.6 : z > 6 && z < 17.5 && x > -4 ? 0.55 : damageAt([x, y, z]) > 0.7 ? 0.03 : (Math.floor(x / 3) * 3 + Math.floor(z / 3)) % 5 === 0 ? 0.4 : 0.04);
const flickerAt = ([x, , z]) => (Math.floor(x / 3) * 7 + Math.floor(z / 3) * 3) % 5 === 0;

// ---------- wreckage: [role, geometry] in world space ----------
function rubble(put, rnd, c, spread, n, size, role, floor) {
  for (let i = 0; i < n; i++) {
    const s = size * (0.35 + rnd() * 0.9);
    const g = new THREE.BoxGeometry(s * (0.8 + rnd()), s * (0.4 + rnd() * 0.5), s * (0.8 + rnd()));
    g.rotateX((rnd() - 0.5) * 0.9).rotateY(rnd() * Math.PI).rotateZ((rnd() - 0.5) * 0.9);
    g.translate(c[0] + (rnd() - 0.5) * spread[0], floor + s * 0.2, c[2] + (rnd() - 0.5) * spread[1]);
    put(role, g);
  }
}
function rod(put, a, b, r = 0.012, role = 'rebar') {
  const A = V(a), B = V(b), len = A.distanceTo(B);
  const g = new THREE.CylinderGeometry(r, r, len, 6);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()));
  g.translate(...A.add(B).multiplyScalar(0.5).toArray());
  put(role, g);
}
// a sagging cable: straight runs along a hanging curve
function cable(put, a, b, sag, r = 0.018, n = 8) {
  let prev = a;
  for (let i = 1; i <= n; i++) {
    const f = i / n, p = a.map((v, k) => v + (b[k] - v) * f);
    p[1] -= sag * 4 * f * (1 - f);
    rod(put, prev, p, r, 'cable');
    prev = p;
  }
}
// a cargo crate: plated box, corner posts, a hazard band
function crate(put, c, s, rotY = 0) {
  const parts = [['crate', new RoundedBoxGeometry(s[0], s[1], s[2], 2, 0.03)]];
  for (const x of [-1, 1]) for (const z of [-1, 1]) parts.push(['seam', new THREE.BoxGeometry(0.07, s[1] + 0.01, 0.07).translate(x * (s[0] / 2 - 0.02), 0, z * (s[2] / 2 - 0.02))]);
  parts.push(['paint', new THREE.BoxGeometry(s[0] + 0.012, 0.12, s[2] + 0.012).translate(0, s[1] * 0.22, 0)]);
  for (const [r, g] of parts) put(r, g.rotateY(rotY).translate(...c));
}

export function wreckParts(level) {
  const out = [];
  const put = (role, g) => out.push([role, g]);
  const rnd = rng(1337);
  // Overhead power trunks. Steel saddles stay on the wall where the cable run sags.
  for (const [x, y, start, end, side] of [[12,4,24,41.2,-1],[-10,4.5,24,41,1],[-33,6.7,-30,-8,1]]) {
    const dz = (end-start)/5;
    for (let i = 0; i < 5; i++) {
      const z = start+i*dz;
      for (let k=0;k<3;k++) {
        const a = [x+side*(.17+k*.14), y-.07*k, z];
        const b = [a[0],a[1],z+dz];
        if (k===0) rod(put,a,b,.09,'coil');
        else cable(put,a,b,(i===2?.82:.13)*k,.052);
      }
      put('coated',new THREE.BoxGeometry(.62,.5,.13).translate(x+side*.31,y-.07,z));
      put('amber',new THREE.BoxGeometry(.065,.07,.14).translate(x+side*.628,y-.04,z));
    }
  }
  // Double chevrons mark the only face that requires a gel jump.
  for (const x of [-7.7,-6.5,-5.3]) for (const y of [-1.39,-.98]) for(const sign of [-1,1]) {
    put('climbMark',new THREE.BoxGeometry(.47,.092,.024).rotateZ(-sign*.57).translate(x+sign*.18,y,-16.578));
  }
  // the hall's torn ceiling: a dark cavity up to the deck above, ragged chunks round the rim,
  // the deck's beams showing through, one beam hanging down, cables
  const H = { x0: -6.5, x1: -1, z0: 32, z1: 37.5, y0: 6, y1: 8.5 };
  put('void', box([H.x0 - 0.2, H.y1, H.z0 - 0.2], [H.x1 + 0.2, H.y1 + 0.1, H.z1 + 0.2]));
  put('void', box([H.x0 - 0.2, H.y0 + 0.5, H.z0 - 0.2], [H.x0, H.y1, H.z1 + 0.2]));
  put('void', box([H.x1, H.y0 + 0.5, H.z0 - 0.2], [H.x1 + 0.2, H.y1, H.z1 + 0.2]));
  put('void', box([H.x0, H.y0 + 0.5, H.z0 - 0.2], [H.x1, H.y1, H.z0]));
  put('void', box([H.x0, H.y0 + 0.5, H.z1], [H.x1, H.y1, H.z1 + 0.2]));
  for (let x = H.x0; x < H.x1; x += 0.45) for (const z of [H.z0, H.z1]) rubble(put, rnd, [x, 0, z], [0.3, 0.4], 1, 0.4, 'spalled', H.y0 - 0.05);
  for (let z = H.z0; z < H.z1; z += 0.45) for (const x of [H.x0, H.x1]) rubble(put, rnd, [x, 0, z], [0.4, 0.3], 1, 0.4, 'spalled', H.y0 - 0.05);
  for (let i = 0; i < 14; i++) { const x = H.x0 + rnd() * (H.x1 - H.x0), z = rnd() < 0.5 ? H.z0 : H.z1; rod(put, [x, H.y0 + 0.2, z], [x + (rnd() - 0.5) * 0.4, H.y0 - 0.3 - rnd() * 0.5, z + (z === H.z0 ? 0.3 : -0.3) * rnd()]); }
  for (let x = H.x0 + 0.6; x < H.x1; x += 1.4) put('rebar', box([x - 0.09, H.y1 - 0.35, H.z0 - 0.2], [x + 0.09, H.y1, H.z1 + 0.2]));
  put('machine', new THREE.BoxGeometry(0.22, 0.32, 5.2).translate(0, 0, -2.6).rotateX(-0.55).translate(-2.2, 6.6, 37.4));
  cable(put, [-5.6, 6.2, 33], [-4.6, 2.2, 34.2], 0.2);
  cable(put, [-1.8, 6.3, 36.6], [-2.6, 1.6, 35.4], 0.3, 0.014);
  cable(put, [-3.2, 6.3, 32.2], [-1.2, 4.2, 31.4], 0.5, 0.012);

  // the slab that fell out of it (cover.slab), tilted on a pile of its own rubble
  const S = level.solids.find((s) => s.id === 'cover.slab');
  if (S) {
    const [x0, y0, z0] = S.min, [x1, y1, z1] = S.max;
    const tilt = Math.atan2(y1 - y0 - 0.45, z1 - z0);
    const at = [(x0 + x1) / 2, (y0 + y1) / 2 - 0.05, (z0 + z1) / 2];
    put('spalled', new THREE.BoxGeometry(x1 - x0 + 0.1, 0.45, Math.hypot(z1 - z0, y1 - y0 - 0.4) + 0.1).rotateX(tilt).translate(...at));
    put('ceilingTile', new THREE.BoxGeometry(x1 - x0 - 0.4, 0.05, z1 - z0 - 0.3).translate(0, -0.25, 0).rotateX(tilt).translate(...at));
    rubble(put, rnd, [(x0 + x1) / 2, 0, (z0 + z1) / 2 - 0.6], [x1 - x0, (z1 - z0) * 0.7], 26, 0.75, 'spalled', y0);
    rubble(put, rnd, [(x0 + x1) / 2, 0, z0 + 0.5], [x1 - x0 + 0.6, 1.2], 14, 0.35, 'spalled', y0);
    put('spalled', new THREE.BoxGeometry(x1 - x0 - 0.3, y1 - y0 - 0.5, 0.9).rotateY(0.05).translate((x0 + x1) / 2, y0 + (y1 - y0 - 0.5) / 2, z1 - 0.55));
    for (let i = 0; i < 12; i++) { const x = x0 + rnd() * (x1 - x0); rod(put, [x, y0 + 1.2 + rnd(), z1 - 0.2], [x + (rnd() - 0.5) * 0.3, y0 + 1.5 + rnd() * 1.2, z1 + 0.15 + rnd() * 0.25]); }
  }
  // cargo crates stacked as cover (cover.crates), one slid off
  const C = level.solids.find((s) => s.id === 'cover.crates');
  if (C) {
    const [x0, y0, z0] = C.min, [x1, , z1] = C.max;
    crate(put, [x0 + 0.75, y0 + 0.65, z0 + 0.75], [1.45, 1.3, 1.45], 0.04);
    crate(put, [x1 - 0.75, y0 + 0.65, z0 + 0.78], [1.45, 1.3, 1.45], -0.03);
    crate(put, [x0 + 0.78, y0 + 0.65, z1 - 0.75], [1.45, 1.3, 1.45], 0.02);
    crate(put, [x1 - 0.72, y0 + 0.6, z1 - 0.72], [1.4, 1.2, 1.4], 0.12);
    crate(put, [x0 + 0.8, y0 + 1.95, z0 + 0.8], [1.4, 1.3, 1.4], -0.08);
    crate(put, [x1 - 0.8, y0 + 1.95, (z0 + z1) / 2 + 0.2], [1.35, 1.3, 1.35], 0.18);
    crate(put, [x1 + 0.55, y0 + 0.35, z0 + 1.1], [1.3, 0.7, 1.0], 0.4);
    rubble(put, rnd, [(x0 + x1) / 2, 0, z0 - 0.4], [3, 0.6], 6, 0.2, 'spalled', y0);
  }
  // the balcony's collapsed west floor: torn plates hanging into the pocket, rebar, a heap below
  const P = { x: -6, z0: 41.6, z1: 46.5, y: 0 };
  for (const z of [42.3, 43.9, 45.6]) put('deckPlate', new THREE.BoxGeometry(0.7, 0.03, 0.6 + rnd() * 0.3).translate(-0.35, 0, 0).rotateY((rnd() - 0.5) * 0.5).rotateZ(0.7 + rnd() * 0.7).translate(P.x - 0.02, P.y - 0.05, z));
  for (const x of [-9.1, -7.2]) put('deckPlate', new THREE.BoxGeometry(0.7 + rnd() * 0.3, 0.03, 0.7).translate(0, 0, -0.35).rotateY((rnd() - 0.5) * 0.5).rotateX(-0.6 - rnd() * 0.7).translate(x, P.y - 0.05, P.z1 - 0.02));
  for (let i = 0; i < 18; i++) { const z = P.z0 + rnd() * (P.z1 - P.z0); rod(put, [P.x, -0.15, z], [P.x - 0.2 - rnd() * 0.5, -0.4 - rnd() * 0.6, z + (rnd() - 0.5) * 0.4]); }
  rubble(put, rnd, [-8.2, 0, 43.4], [3, 3], 20, 0.45, 'spalled', -2);
  rod(put, [-9.2, -1.9, 42.2], [-6.6, -1.6, 45.8], 0.025, 'machine');
  rod(put, [-9.2, -1.6, 42.4], [-6.8, -1.25, 45.9], 0.02, 'machine');
  // atrium: a roof girder down across the south-west corner, cables off the roof
  put('machine', new THREE.BoxGeometry(0.4, 0.55, 11).rotateX(-0.62).rotateY(0.55).translate(-29.6, 1.6, -13.8));
  rubble(put, rnd, [-30.5, 0, -10.5], [3, 3], 18, 0.6, 'spalled', -2);
  cable(put, [-20, 10, -20], [-17, 4.5, -18], 0.6, 0.02);
  cable(put, [-26, 10, -16], [-27.5, 6, -15], 0.4, 0.016);
  cable(put, [-14, 10, -12], [-12, 7.5, -13.2], 0.3, 0.016);
  // the ledge: a floor plate curled up, loose debris
  put('deckPlate', new THREE.BoxGeometry(1.6, 0.04, 1.2).translate(0, 0, -0.6).rotateX(-0.5).translate(-22, 2.02, -29));
  rubble(put, rnd, [-24, 0, -30], [2.5, 2], 8, 0.25, 'spalled', 2);
  // ceiling tiles hanging by a corner, a few off their grid in every damaged room
  for (const [x, y, z] of [[-14, 10, -24], [-23, 10, -12], [-27, 10, -31], [-6.8, 2, -6], [-6.2, 2, -1.5], [4, 6, 38], [9, 6, 28], [-8, 4.6, 48]]) {
    put('ceilingTile', new THREE.BoxGeometry(0.6, 0.025, 0.6).translate(0.3, 0, 0.3).rotateX(-0.6 - rnd() * 0.5).rotateZ(0.4 + rnd() * 0.5).translate(x, y - 0.05, z));
    cable(put, [x + 0.3, y - 0.02, z + 0.4], [x + 0.1, y - 0.7 - rnd() * 0.6, z + 0.2], 0.05, 0.008, 3);
  }
  return out;
}

// ---------- soot and bolt burns: one instanced draw of soft dark blotches ----------
// [x, y, z, radius, normal axis] : floors 'y', walls '+x' / '-x' / '+z' / '-z'
const SOOT = [
  [-3.5, -2, 31.5, 3, 'y'], [-4, -2, 38.4, 2, 'y'], [2, -2, 34, 1.5, 'y'], [9.5, -2, 30, 1.6, 'y'],
  [-5.5, 0, 44.6, 1.4, 'y'], [-2.8, 0, 47.5, 1, 'y'], [2, -2, 9, 1.2, 'y'],
  [-6.5, -2, -4, 2, 'y'], [-6.4, -2, 2.4, 1.2, 'y'], [-28, -2, -12, 3.5, 'y'], [-20, -2, -18, 2.2, 'y'], [-14, -2, -23, 1.5, 'y'],
  [-22, 2, -30, 2, 'y'], [-12, 2, -34, 1.2, 'y'],
  [12, 1, 33, 1.6, '-x'], [11.98, -0.5, 27, 1.2, '-x'], [-33, 2, -14, 2.6, '+x'], [-20, 4, -8, 2, '-z'], [-8.5, 0, -4, 1.2, '+x'], [-4.5, -0.6, -9, 1, '-x'],
  [-10, 1, 36, 2, '+x'], [-6, -1, 41.2, 1.6, '-z'], [0.5, 5.2, 41.2, 1.8, '-z'],
];
function createSoot(level) {
  const browser = typeof document !== 'undefined';
  let tex;
  if (browser) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const c = cv.getContext('2d'), rnd = rng(77);
    c.fillStyle = '#000'; c.fillRect(0, 0, 128, 128); // alphaMap reads green: black is clear
    for (let i = 0; i < 60; i++) {
      const a = rnd() * Math.PI * 2, r = rnd() * 40, x = 64 + Math.cos(a) * r, y = 64 + Math.sin(a) * r, s = 10 + rnd() * 26;
      const g = c.createRadialGradient(x, y, 0, x, y, s);
      g.addColorStop(0, `rgba(255,255,255,${0.12 + rnd() * 0.14})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(0, 0, 128, 128);
    }
    tex = new THREE.CanvasTexture(cv);
  } else tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 128]), 1, 1);
  tex.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({ name: 'soot', color: 0x050403, alphaMap: tex, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const geo = new THREE.PlaneGeometry(2, 2);
  const mesh = new THREE.InstancedMesh(geo, mat, SOOT.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);
  const N = { y: [0, 1, 0], '+x': [1, 0, 0], '-x': [-1, 0, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };
  SOOT.forEach(([x, y, z, r, axis], i) => {
    const n = new THREE.Vector3(...N[axis]);
    q.setFromUnitVectors(Z, n).multiply(new THREE.Quaternion().setFromAxisAngle(Z, i * 2.3));
    mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x + n.x * 0.012, y + n.y * 0.012, z + n.z * 0.012), q, new THREE.Vector3(r, r * (axis === 'y' ? 0.8 : 1.3), 1)));
  });
  mesh.name = 'soot';
  mesh.renderOrder = 2;
  mesh.computeBoundingSphere();
  return { mesh, dispose() { tex.dispose(); mat.dispose(); geo.dispose(); } };
}

// ---------- ion fields: ribbed emitter posts, rails, a striped threshold, a shader curtain ----------
// A field is a thin box; its long horizontal axis runs post to post. along(f) → that axis (0 x, 2 z).
const along = (f) => (f.max[0] - f.min[0] > f.max[2] - f.min[2] ? 0 : 2);
// Parts are built as if the field ran along z (posts at its z ends), then turned onto x if it runs that way.
export function fieldParts(f, compact = false) {
  const out = [];
  const k = along(f), c = centre(f), len = f.max[k] - f.min[k];
  const turn = k === 0 ? (g) => g.rotateY(Math.PI / 2).translate(c[0], 0, c[2]) : (g) => g.translate(c[0], 0, c[2]);
  const put = (role, g) => out.push([role, turn(g)]);
  const x = 0, y0 = f.min[1], y1 = f.max[1] - 0.1;
  const z0 = -len / 2 + 0.25, z1 = len / 2 - 0.25;
  for (const z of [z0, z1]) {
    put('machine', new RoundedBoxGeometry(0.42, 0.18, 0.42, 2, 0.03).translate(x, y0 + 0.09, z));
    put('machine', new THREE.CylinderGeometry(0.11, 0.13, y1 - y0, 20).translate(x, (y0 + y1) / 2, z));
    for (let y = y0 + 0.35; y < y1 - 0.2; y += 0.16) put('coil', new THREE.TorusGeometry(0.135, 0.022, compact===true?5:6, compact===true?14:20).rotateX(Math.PI / 2).translate(x, y, z));
    // the emitter face: a dark slot down the post's inner side, where the curtain leaves it
    put('seam', new THREE.BoxGeometry(0.06, y1 - y0 - 0.5, 0.03).translate(x, (y0 + y1) / 2, z + Math.sign(-z) * 0.14));
    put('machine', new RoundedBoxGeometry(0.34, 0.22, 0.34, 2, 0.03).translate(x, y1 + 0.02, z));
    put('paint', new THREE.CylinderGeometry(0.14, 0.14, 0.08, 20).translate(x, y0 + 0.24, z));
  }
  put('machine', new RoundedBoxGeometry(0.18, 0.12, z1 - z0, 2, 0.03).translate(x, y1 + 0.03, 0));
  put('coil', new THREE.BoxGeometry(0.05, 0.02, z1 - z0 - 0.2).translate(x, y1 - 0.04, 0));
  put('machine', new RoundedBoxGeometry(0.22, 0.06, z1 - z0, 2, 0.02).translate(x, y0 + 0.03, 0));
  put('coil', new THREE.BoxGeometry(0.05, 0.02, z1 - z0 - 0.2).translate(x, y0 + 0.065, 0));
  for (let z = z0 - 0.2; z < z1 + 0.2; z += 0.4) for (const s of [-1, 1]) {
    put('paint', new THREE.BoxGeometry(0.34, 0.006, 0.2).rotateY(0.6 * s).translate(x + s * 0.32, y0 + 0.004, z));
    put('seam', new THREE.BoxGeometry(0.34, 0.005, 0.2).rotateY(0.6 * s).translate(x + s * 0.32, y0 + 0.003, z + 0.2));
  }
  return out;
}

// The curtain: dense fine filaments of current strung post to post, wavering, with a finer second
// layer drifting through them (interference beats), broad bands sliding along, brightest at the
// emitter posts and the rails, a soft edge-on glow, a few short arcs leaping out from the posts
// (each fades in and out, never a hard flash), and a ripple and flare where something crosses it.
// Every field shares the one material: per-field values live in uniform arrays, indexed by aField.
const FIELD_VERT = /* glsl */ `
attribute float aField;
attribute vec2 aSize;
varying vec2 vM, vSize;
varying float vField;
varying vec3 vN, vV;
void main() {
  vM = uv * aSize; vSize = aSize; vField = aField;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const FIELD_FRAG = /* glsl */ `
uniform float uTime, uCalm;
uniform vec3 uColor;
uniform float uSurge[NF];
uniform vec4 uStrike[NF]; // xy in metres, intensity and seconds since impact
uniform vec4 uHit[NF]; // xy: where something crosses (metres on the curtain), z: strength, w: age (s)
varying vec2 vM, vSize;
varying float vField;
varying vec3 vN, vV;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float thread(float y, float sharp) {
  float d = abs(fract(y) - 0.5) * 2.0; // 0 on the thread, 1 between
  float w = fwidth(y) * 2.0;           // thinner than a pixel: fade to its average, no shimmer
  return mix(pow(1.0 - d, sharp), 1.0 / (sharp + 1.0), smoothstep(0.25, 0.9, w));
}
void main() {
  int i = int(vField + 0.5);
  float t = uTime * mix(1.0, 0.3, uCalm);
  vec2 m = vM;
  float post = min(m.x, vSize.x - m.x);         // metres to the nearer emitter post
  float near = exp(-post * 1.8);
  float warp = noise(vec2(m.x * 0.9 - t * 0.7, m.y * 1.3 + t * 0.2)) * 2.0 - 1.0;
  float threads = thread(m.y * 7.0 + warp * 0.8 + 0.18 * sin(m.x * 2.1 + t * 1.6), 14.0)
    + 0.55 * thread(m.y * 19.0 - warp * 1.3 + t * 0.8, 9.0);
  float bands = 0.5 + 0.5 * sin(m.x * 2.7 - t * 1.9 + 1.3 * sin(m.y * 1.4 + t * 0.4)) * sin(m.x * 1.9 + t * 1.1);
  float flow = smoothstep(0.75, 1.0, sin(m.x * 1.6 - t * 3.2 + m.y * 0.6)); // pulses running along
  float rails = exp(-m.y * 7.0) + exp(-(vSize.y - m.y) * 7.0);
  float edge = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
  // arcs: short jagged sparks out from one post or the other, at a new height each life
  float arcs = 0.0;
  for (int k = 0; k < 3; k++) {
    float cyc = t * mix(1.1, 0.35, uCalm) + float(k) * 0.41 + float(i) * 0.67;
    float id = floor(cyc), life = sin(3.14159 * fract(cyc));
    float h = (0.12 + 0.76 * hash(vec2(id, float(k) + float(i) * 7.0))) * vSize.y;
    float x = hash(vec2(id * 1.3, float(k))) > 0.5 ? m.x : vSize.x - m.x;
    float reach = min((0.2 + 0.3 * hash(vec2(id, 9.0 + float(k)))) * vSize.x, 1.6); // metres: short on a long field too
    float jag = (noise(vec2(x * 5.0, id * 3.1 + float(k))) - 0.5) * 0.4 + (noise(vec2(x * 16.0, id + float(k) * 5.0)) - 0.5) * 0.12;
    float d = abs(m.y - h - jag * smoothstep(0.0, 0.3, x));
    arcs += (exp(-d * 70.0) + 0.25 * exp(-d * 14.0)) * (1.0 - smoothstep(reach * 0.5, reach, x)) * life * life;
  }
  vec4 hit = uHit[i];
  float dh = length(m - hit.xy);
  float ripple = hit.z * exp(-dh * 2.2) * (0.35 + 0.65 * (0.5 + 0.5 * sin(dh * 20.0 - hit.w * 14.0)));
  float surge = uSurge[i];
  // Concentrate the current at the rails, with white-hot emitter teeth on the posts.
  float rim = exp(-38.0 * min(post, min(m.y, vSize.y - m.y)));
  float teeth = thread(m.y / 0.16, 3.0) * exp(-post * 18.0);
  float a = 0.019 + 0.034 * bands
    + threads * (0.14 + 0.24 * near) * (0.55 + 0.45 * bands + 0.6 * flow)
    + 0.14 * rails + 0.14 * near + 0.07 * edge + 0.42 * ripple;
  a *= 1.0 + mix(0.8, 0.25, uCalm) * surge;
  vec3 hot = vec3(1.35, 0.90, 1.75); // pale lilac arc cores
  vec3 c = uColor * a + hot * (arcs + (rim * 0.35 + teeth * 0.7) * (1.0 + surge));
  // Each polar sector carries a spark at a different speed. Confine the extra
  // shading to a small patch and let the slower wavefront outlive the sparks.
  vec4 strike = uStrike[i];
  vec2 delta = m - strike.xy;
  float r = length(delta);
  if (strike.w < 0.65 && r < 1.65) {
    float age = strike.w;
    float sector = (atan(delta.y, delta.x + 0.00001) + 3.141593) * 3.183099;
    float seed = hash(vec2(floor(sector), float(i) + 3.0));
    float lateral = abs(fract(sector) - (0.15 + 0.7 * seed)) * r;
    float tail = abs(r - age * (1.3 + 3.0 * seed));
    float sparks = exp(-lateral * 180.0 - tail * 11.0) * (1.0 - smoothstep(0.1, 0.37, age));
    float ring = exp(-abs(r - 2.45 * age) * 28.0);
    float flash = exp(-r * 5.0 - age * 9.0);
    float power = strike.z * (1.0 - smoothstep(0.0, 0.65, age)) * mix(1.0, 0.3, uCalm);
    // A pink-violet edge spreads from the arc and cools to the curtain hue.
    vec3 front = mix(vec3(1.8, 0.38, 2.35), uColor, smoothstep(0.0, 1.5, r));
    c += power * (hot * (sparks + flash) + front * ring * (0.26 + threads));
  }
  gl_FragColor = vec4(c, 1.0);
}`;

// One mesh per field (each filed under its zone), one material for all of them.
export function createFields(level, { calm }) {
  const defs = level.fields ?? [];
  const NF = Math.max(1, defs.length);
  const uniforms = { uTime: { value: 0 }, uCalm: { value: calm ? 1 : 0 }, uColor: { value: FIELD.clone() },
    uStrike: { value: Array.from({ length: NF }, () => new THREE.Vector4(0, 0, 0, 99)) },
    uSurge: { value: new Array(NF).fill(0) }, uHit: { value: Array.from({ length: NF }, () => new THREE.Vector4(0, 0, 0, 99)) } };
  const material = new THREE.ShaderMaterial({ name: 'field.curtain', uniforms, defines: { NF }, vertexShader: FIELD_VERT, fragmentShader: FIELD_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  // A single flat sheet has no overlapping faces to sort.
  material.forceSinglePass = true;
  const items = defs.map((f, i) => {
    const k = along(f), c = centre(f), y0 = f.min[1] + 0.07, y1 = f.max[1] - 0.16;
    const w = f.max[k] - f.min[k] - 0.5 - 0.28; // between the posts' inner faces
    const g = new THREE.PlaneGeometry(w, y1 - y0);
    if (k === 2) g.rotateY(Math.PI / 2);
    g.translate(c[0], (y0 + y1) / 2, c[2]);
    const n = g.attributes.position.count;
    g.setAttribute('aField', new THREE.BufferAttribute(new Float32Array(n).fill(i), 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(n * 2).map((_, j) => (j % 2 ? y1 - y0 : w)), 2));
    const mesh = new THREE.Mesh(g, material);
    mesh.name = `field.${f.id}`;
    mesh.renderOrder = 5;
    // where along the curtain (metres from its start) a world point is, and how high
    const start = c[k] - w / 2 * (k === 2 ? -1 : 1);
    const local = (p) => [k === 2 ? start - p[2] : p[0] - start, p[1] - y0];
    return { def: f, mesh, local, strike: uniforms.uStrike.value[i], w, h: y1 - y0, surge: 0, hitAge: 99, strength: 0, hit: [0, 0] };
  });
  let t = 0;
  // bodies: [{ position, half }] this frame; a body inside a field lights a ripple where it crosses
  function update(dt, bodies) {
    t += dt;
    uniforms.uTime.value = t;
    items.forEach((it, i) => {
      it.strike.w += dt;
      it.surge = Math.max(0, it.surge - dt / 0.8);
      uniforms.uSurge.value[i] = it.surge * it.surge;
      const inside = bodies.find((b) => b.position && [0, 1, 2].every((j) => b.position[j] + b.half[j] > it.def.min[j] && b.position[j] - b.half[j] < it.def.max[j]));
      if (inside) { if (it.strength < 0.5) it.hitAge = 0; it.strength = Math.min(1, it.strength + dt * 6); it.hit = it.local(inside.position); }
      else it.strength = Math.max(0, it.strength - dt * 1.2);
      it.hitAge += dt;
      uniforms.uHit.value[i].set(it.hit[0], it.hit[1], it.strength, it.hitAge);
    });
  }
  function impact(id, p, strength) {
    // A dissolved cell or downed sentry reports its centre but no field ID.
    let best = Infinity, target;
    for (const it of items) {
      if (id != null && it.def.id !== id) continue;
      const d = p.reduce((sum, x, j) => sum + Math.max(it.def.min[j] - x, x - it.def.max[j], 0) ** 2, 0);
      if (d < best) { best = d; target = it; }
    }
    if (!target) return;
    const [x, y] = target.local(p);
    target.strike.set(THREE.MathUtils.clamp(x, 0, target.w), THREE.MathUtils.clamp(y, 0, target.h), strength, 0);
    target.surge = Math.max(target.surge, strength);
  }
  return { items, update, impact,
    dispose() { material.dispose(); for (const it of items) it.mesh.geometry.dispose(); } };
}

// ---------- instruction plaques: printed film on a framed plate, one canvas atlas ----------
export const PLAQUES = [
  { icon: 'robot', dye: '#ef8a12', title: 'SECURITY UNIT', lines: ['AMBER: SCANNING', 'RED: FIRING. BREAK ITS SIGHT'], at: [-7.6, 2.35, 41.62], rotY: 0 },
  { icon: 'robot', dye: '#08a5b3', title: 'UNIT OFFLINE', lines: ['PICK IT UP (E) AND CARRY IT', 'ON ITS SIDE IT STAYS DOWN'], at: [5.98, 1.6, 46.4], rotY: -Math.PI / 2 },
  { icon: 'drop', dye: '#ef8a12', title: 'FLOOR COLLAPSED', lines: ['DROP TO THE SENTRY HALL', 'MOVE WHILE IT LOOKS AWAY'], at: [-9.98, 1.7, 48.2], rotY: Math.PI / 2 },
  { icon: 'robot', dye: '#ef8a12', title: 'FLANK THE UNIT', lines: ['LINK THE TWO WHITE WALLS', 'DROP IT INTO THE ION FIELD'], at: [-8.2, 0.6, 41.18], rotY: Math.PI },
  { icon: 'cell', dye: '#08a5b3', title: 'THE CELL STOPS A BOLT', lines: ['HOLD IT UP AS A SHIELD', 'THROW IT TO KNOCK A UNIT DOWN'], at: [-3.95, 0.1, 12.4], rotY: Math.PI / 2 },
  { icon: 'beam', dye: '#ef8a12', title: 'BEAMS OVERLOAD UNITS', lines: ['STAY UNDER THE LEDGE', 'CHARGE THE RECEIVER BEHIND IT'], at: [-9.02, 0.6, -14.6], rotY: -Math.PI / 2 },
  { icon: 'field', dye: '#8042cd', title: 'ION FIELD', lines: ['DESTROYS CELLS, STOPS SHOTS', 'THE FLOOR SEES OVER THE DAIS'], at: [-10.6, 5.25, -37.98], rotY: 0 },
  { icon: 'field', dye: '#8042cd', title: 'ION FIELD AHEAD', lines: ['YOU PASS, YOUR LINKS CLOSE', 'NO CELL, NO PORTAL SHOT'], at: [1.98, 1.7, 52.6], rotY: -Math.PI / 2 },
];
const PW = 1.3, PH = 0.62, PX = 512, PY = 244;
function drawPlaques() {
  const cv = document.createElement('canvas');
  cv.width = PX; cv.height = PY * PLAQUES.length;
  const c = cv.getContext('2d');
  const font = '"DIN Alternate", "DIN Condensed", Bahnschrift, "Roboto Condensed", "Arial Narrow", Arial, sans-serif';
  PLAQUES.forEach((p, i) => {
    const y = i * PY;
    c.fillStyle = '#e9edf0'; c.fillRect(0, y, PX, PY);
    const g = c.createRadialGradient(PX / 2, y + PY / 2, PY * 0.3, PX / 2, y + PY / 2, PX * 0.62);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(40,34,26,0.35)');
    c.fillStyle = g; c.fillRect(0, y, PX, PY);
    c.fillStyle = p.dye; c.fillRect(0, y, PX, 26);
    c.fillStyle = '#14191e';
    for (let x = PX - 150; x < PX; x += 22) { c.beginPath(); c.moveTo(x, y + 26); c.lineTo(x + 11, y + 26); c.lineTo(x + 24, y); c.lineTo(x + 13, y); c.fill(); }
    c.fillStyle = p.dye; c.beginPath(); c.roundRect(18, y + 44, 150, 150, 14); c.fill();
    drawIcon(c, p.icon, 93, y + 119, 150);
    c.fillStyle = '#14191e'; c.font = `700 32px ${font}`; c.textBaseline = 'alphabetic'; c.letterSpacing = '2px';
    c.fillText(p.title, 186, y + 82, PX - 200);
    c.font = `600 21px ${font}`; c.fillStyle = '#353d45'; c.letterSpacing = '1px';
    p.lines.forEach((l, k) => c.fillText(l, 186, y + 126 + k * 32, PX - 200));
    c.fillStyle = '#4a535b'; c.font = `600 14px ${font}`;
    c.fillText(`RSV HALDANE \u00b7 DECK 3 \u00b7 SEC-${String(i + 1).padStart(2, '0')}`, 186, y + 218);
  });
  return cv;
}
function createPlaques() {
  const group = new THREE.Group();
  group.name = 'plaques';
  const browser = typeof document !== 'undefined';
  const tex = browser ? new THREE.CanvasTexture(drawPlaques()) : new THREE.DataTexture(new Uint8Array([233, 237, 240, 255]), 1, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  const film = new THREE.MeshStandardMaterial({ name: 'plaque.film', map: tex, roughness: 0.55, metalness: 0, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.14 });
  const frameMat = new THREE.MeshStandardMaterial({ name: 'plaque.frame', color: 0x2a2f35, roughness: 0.5, metalness: 0.8 });
  const faces = [], frames = [];
  PLAQUES.forEach((p, i) => {
    const m = new THREE.Matrix4().compose(V(p.at), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.rotY), new THREE.Vector3(1, 1, 1));
    const g = new THREE.PlaneGeometry(PW, PH).translate(0, 0, 0.042);
    const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setY(k, 1 - (i + 1 - uv.getY(k)) / PLAQUES.length);
    faces.push(g.applyMatrix4(m));
    frames.push(new RoundedBoxGeometry(PW + 0.08, PH + 0.08, 0.04, 2, 0.012).translate(0, 0, 0.02).applyMatrix4(m));
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) frames.push(new THREE.CylinderGeometry(0.014, 0.014, 0.01, 10).rotateX(Math.PI / 2).translate(sx * (PW / 2 + 0.015), sy * (PH / 2 + 0.015), 0.043).applyMatrix4(m));
  });
  const face = new THREE.Mesh(mergeGeometries(faces), film);
  const frame = new THREE.Mesh(mergeGeometries(frames.map((g) => { const f = g.index ? g.toNonIndexed() : g; f.deleteAttribute('uv'); return f; })), frameMat);
  face.name = 'plaque.face'; frame.name = 'plaque.frame';
  frame.castShadow = true; face.receiveShadow = frame.receiveShadow = true;
  group.add(frame, face);
  return { group, dispose() { tex.dispose(); film.dispose(); frameMat.dispose(); face.geometry.dispose(); frame.geometry.dispose(); } };
}

// ---------- lights: fixed at load; only intensities and colours animate ----------
// [name, colour, intensity, position, range, flicker seed or null]
const LIGHTS = [
  ['light.corridor', 0xff643c, 21, [0, 3.3, 55], 11, 1],
  ['light.obs', 0xa8dcff, 23, [-1, 4.1, 46.5], 14, null],
  ['light.hall', 0xff5432, 60, [6, 5.5, 31], 18, 2],
  ['light.hall.red', 0xff3517, 56, [-9.4, 3.6, 26], 12, null],
  ['light.field', 0xa055ff, 17, [6, 0, 35.5], 5, null],
  ['light.lab', 0xffd4ae, 21, [4, 1.7, 12], 13, null],
  ['light.gauntlet', 0xff4526, 17, [-6.5, 1.65, 1], 12, 4],
  ['light.atrium', 0xff582e, 85, [-28, 7, -14], 22, null],
  ['light.return', 0x4abbff, 18, [-6.5, 2.4, -15.5], 8, null],
  ['light.ledge', 0xff8354, 78, [-20, 7.5, -33], 20, 6],
];
function buildLights(low) {
  const lights = [new THREE.HemisphereLight(0xa2c6f5, 0x373135, 0.62)];
  lights[0].name = 'light.hemi';
  for (const [name, color, intensity, at, range, seed] of LIGHTS) {
    const l = new THREE.PointLight(color, intensity, range, 2);
    l.position.set(...at);
    l.name = name;
    l.userData = { base: intensity, seed };
    lights.push(l);
  }
  // two shadow spots: light falling through the torn hall ceiling, and over the atrium floor
  const spot = (name, color, intensity, at, to, angle, range, zones) => {
    const s = new THREE.SpotLight(color, intensity, range, angle, 0.6, 2);
    s.name = name;
    s.position.set(...at);
    s.target.position.set(...to);
    s.castShadow = !low;
    s.shadow.mapSize.set(1024, 1024);
    s.shadow.bias = -0.0005;
    s.shadow.normalBias = 0.03;
    s.shadow.camera.near = 0.5;
    s.shadow.camera.far = range;
    s.userData = { base: intensity, zones };
    lights.push(s, s.target);
  };
  spot('light.hole', 0xb6ecff, 560, [-3.6, 8.3, 34.8], [-2.8, -2, 31.5], 0.62, 16, ['hall']);
  spot('light.atrium.key', 0x9edaff, 720, [-17, 9.6, -15], [-20, -2, -20], 0.95, 20, ['atrium', 'ledge']);
  return lights;
}

// a camera far outside every zone (the dev ?view camera) draws everything; near one it keeps the last zone
const inAny = (level, p) => level.zones.some((z) => inBox(p, z, 2));

/**
 * createLockdown(scene, level, { renderer, low, loadTexture, loadModel }) builds chamber 3.
 * Same contract as createBlockout → { root, ready, materials, cellMesh, doorMeshes, update(snapshot, dt),
 * dispose() }, plus fx(snapshot, frame, camera) once a rendered frame: zone culling, bolts, field surges.
 */
export function createLockdown(scene, level, { renderer, low = false, loadTexture, loadModel } = {}) {
  const root = new THREE.Group();
  root.name = 'chamber';
  const mats = createMaterials(loadTexture);
  const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;
  for (const t of mats.textures) t.anisotropy = Math.min(low ? 4 : 8, maxAniso);
  const calm = low || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const disposables = [];
  const std = (o) => { const m = new THREE.MeshStandardMaterial(o); disposables.push(m); return m; };
  const extra = {
    climbMark: new THREE.MeshBasicMaterial({name:'climb.arrow',color:0x59dfff,toneMapped:false}),
    tint: new THREE.MeshBasicMaterial({ name: 'tint', vertexColors: true }),
    lens: std({ name: 'lens', color: 0x05080b, roughness: 0.06, metalness: 0.1 }),
    lamp: new THREE.MeshBasicMaterial({ name: 'indicator.power', color: IDLE.clone().multiplyScalar(2) }),
    amber: new THREE.MeshBasicMaterial({ name: 'emergency', color: new THREE.Color(1.6, 0.62, 0.16), toneMapped: false }),
    heat: Object.assign(mats.machine.clone(), { name: 'heat' }),
    void: std({ name: 'void', color: 0x07090b, roughness: 1, metalness: 0 }),
    rebar: std({ name: 'rebar', color: 0x4a3a30, roughness: 0.75, metalness: 0.8 }),
    cable: std({ name: 'cable', color: 0x111316, roughness: 0.5, metalness: 0.1 }),
    crate: Object.assign(mats.machine.clone(), { name: 'crate' }),
    paint: std({ name: 'hazardPaint', color: 0xd08a18, roughness: 0.6, metalness: 0.2 }),
    coil: std({ name: 'coil', color: 0xb06a3a, roughness: 0.35, metalness: 1 }),
    deckPlate: Object.assign(mats.deck.clone(), { name: 'deckPlate', side: THREE.DoubleSide }),
  };
  extra.heat.color.setHex(0x7a6858);
  extra.crate.color.setHex(0xa3aaa6);
  extra.crate.metalness = 0.24;
  disposables.push(extra.climbMark, extra.tint, extra.lamp, extra.amber, extra.heat, extra.crate, extra.deckPlate);
  const lampMat = extra.lamp;
  mats.host.emissive.setHex(0x424850);

  // ---- zone groups: everything static is filed under the zone it stands in ----
  const zones = new Map(level.zones.map((z) => { const g = new THREE.Group(); g.name = `zone.${z.id}`; root.add(g); return [z.id, g]; }));
  const zoneGroup = (p) => zones.get(zoneOf(level, p));

  const shell = { ...level, solids: level.solids.filter(s => !s.swing) };
  const parts = [...blockoutParts(shell), ...wreckParts(level), ...(level.fields ?? []).flatMap(fieldParts)];
  const buckets = new Map();
  const c = new THREE.Vector3();
  for (const [role, g] of parts) {
    g.computeBoundingBox();
    const key = `${zoneOf(level, g.boundingBox.getCenter(c).toArray())}|${role}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(g);
  }
  for (const [key, list] of buckets) {
    const [z, role] = key.split('|');
    const flat = list.map((g) => {
      const f = g.index ? g.toNonIndexed() : g;
      if (f !== g) g.dispose();
      for (const k of Object.keys(f.attributes)) if (k !== 'position' && k !== 'normal' && !(role === 'tint' && k === 'color')) f.deleteAttribute(k);
      return f;
    });
    const geo = boxUV(mergeGeometries(flat), MATERIAL_SPECS[role]?.tile ?? 1);
    flat.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(geo, mats[role] ?? extra[role]);
    mesh.name = role === 'lamp' ? 'indicator.power' : `lockdown.${z}.${role}`;
    mesh.castShadow = mesh.receiveShadow = !mesh.material.isMeshBasicMaterial;
    if (role === 'host') mesh.userData.hosts = level.hosts.map((h) => h.id);
    zones.get(z).add(mesh);
    disposables.push(geo);
  }

  // ---- the lab kit, one per space so each zone carries its own walls ----
  const claimed = new Set();
  const kits = level.spaces.map((sp) => {
    const mine = (s) => { if (claimed.has(s.id) || !inBox(centre(s), sp, 0.6)) return false; claimed.add(s.id); return true; };
    const solids = level.solids.map((s) => {
      const special = s.door || (s.surface === 'glass' && s.kit) || s.dress;
      if (!special || mine(s)) return s;
      const o = { ...s, dress: false };
      delete o.door;
      if (s.surface === 'glass') o.kit = false;
      return o;
    });
    const sub = { ...level, solids, spaces: [sp], rooms: (level.rooms ?? []).filter((r) => inBox(centre(r), sp)), moss: (level.moss ?? []).filter((m) => inBox(m.at, sp, 0.5)) };
    const kit = createLabKit(sub, { materials: mats, low, loadTexture, loadModel, calm, damage: damageAt, lamp: lampAt, flicker: flickerAt });
    kit.root.name = `labKit.${sp.id}`;
    zoneGroup(centre(sp)).add(kit.root);
    return kit;
  });

  // ---- cell, pad, door (props.js); its pad-to-door dots are left out (the pad is up on the dais) ----
  if (renderer) renderer.localClippingEnabled = true;
  const props = createProps(level, mats, { loadModel });
  const [cell, padGroup, doorGroup] = props.groups;
  root.add(cell);
  zoneGroup(level.pad.position).add(padGroup);
  zoneGroup(level.door.position).add(doorGroup);

  // ---- floor guide: amber dots along each beat's line ----
  const dots = [];
  for (const line of level.guide ?? []) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.9));
      for (let k = i === 1 ? 0 : 1; k <= n; k++) dots.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + 0.006, a[2] + ((b[2] - a[2]) * k) / n]);
    }
  }
  const guide = dots.length ? buildTrail(dots, mats) : null;
  if (guide) {
    guide.uniforms.uOn.value.setRGB(1.5, 0.62, 0.12);
    guide.uniforms.uProgress.value = guide.count;
    guide.group.name = 'guide';
    root.add(guide.group);
  }

  // Chase lights lead across the landing, then turn toward the lift.
  const runway = buildTrail([
    ...Array.from({length: 20}, (_, i) => [-26.55 + i * .55, 2.016, -34]),
    ...Array.from({length: 6}, (_, i) => [-15.55 + i * .31, 2.016, -34.55 - i * .52]),
  ], mats);
  zones.get('ledge').add(runway.group);
  // ---- plaques, ion fields, units ----
  const plaques = createPlaques();
  root.add(plaques.group);
  const soot = createSoot(level);
  root.add(soot.mesh);
  const fields = createFields(level, { calm });
  for (const it of fields.items) zoneGroup(centre(it.def)).add(it.mesh);
  const sentries = createSentries(level, { materials: mats, low, calm });
  for (const n of sentries.nodes) zoneGroup(n.def.position).add(n.group);
  const HALF = { player: [0.3, 0.9, 0.3], cell: [0.31, 0.31, 0.31], robot: [0.34, 0.62, 0.34] };
  root.add(sentries.root);
  // Three compiles a different lighting program for each spotlight count.
  // Keep the light rigs outside both zone and LOD culling, even when a robot
  // is offline. Follow the animated optic only while its room can be seen.
  const optics = sentries.nodes.filter(n => n.spot).map(n => {
    const rig = new THREE.Group();
    rig.matrixAutoUpdate = false;
    rig.add(n.spot, n.spot.target);
    root.add(rig);
    return { n, rig, intensity: 0 };
  });
  const inverseRoot = new THREE.Matrix4();

  const paintFilm = markRoute(zones);
  if (paintFilm) disposables.push(paintFilm);
  const water = createLockdownWater(zones.get('atrium'), level, mats, low);
  const rupture = createRupture(root, level, mats, calm);
  const lights = buildLights(low);
  root.add(...lights);
  const flickering = lights.filter((l) => l.userData?.seed != null);
  const alarms = lights.filter(l => ['light.corridor','light.hall.red','light.gauntlet','light.atrium'].includes(l.name));
  const labLight = root.getObjectByName('light.lab');
  const hallLight = root.getObjectByName('light.hall');
  const labIdle = labLight.color.clone(), alarm = hallLight.color.clone(), clear = new THREE.Color(0x6bdfff);
  let hallClear = 0, released = 0;
  const bank = root.getObjectByName('light.ledge');
  const standby = bank.color.clone(), live = new THREE.Color(0x87ffed);
  let charge = 0;
  const shadowSpots = lights.filter((l) => l.isSpotLight);

  const prevFog = scene.fog;
  scene.fog = new THREE.FogExp2(0x15273b, 0.021);
  scene.add(root);

  const prevEnv = scene.environment, prevIntensity = scene.environmentIntensity;
  let envTarget = null, disposed = false, powered = null, t = 0, at = null, camera = null;
  const envReady = renderer ? new HDRLoader().loadAsync(HDRI).then((hdr) => {
    if (disposed) return hdr.dispose();
    const pmrem = new THREE.PMREMGenerator(renderer);
    envTarget = pmrem.fromEquirectangular(hdr);
    pmrem.dispose();
    hdr.dispose();
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.36;
  }) : Promise.resolve();
  const ready = Promise.all([envReady, props.ready, sentries.ready, ...kits.map((k) => k.ready)]).then(() => {});

  return {
    root, ready, materials: mats, cellMesh: cell, doorMeshes: props.doorLeaves, zones,
    update(snapshot, dt = 0) {
      t += dt;
      water.update(dt);
      for (const l of flickering) l.intensity = l.userData.base * (0.35 + 0.65 * flickerLevel(t, l.userData.seed, calm));
      if (!calm) for (const l of alarms) l.intensity = l.userData.base * (0.66 + 0.34 * Math.cos(t * 3.1 + l.position.z));
      for (const k of kits) k.update(dt);
      fields.update(dt, snapshot ? [{ position: snapshot.player?.position, half: HALF.player }, { position: snapshot.cell?.position, half: HALF.cell },
        ...(snapshot.robots ?? []).map((r) => ({ position: r.position, half: HALF.robot }))] : []);
      if (!snapshot) return;
      // Release the alarm at the far gate and bring up the dispenser lights
      // on the first drop. Reverses on reset without adding any light passes.
      hallClear = THREE.MathUtils.damp(hallClear, snapshot.robots?.find(r=>r.id==='R1')?.alive === false ? 1 : 0, 3, dt);
      hallLight.color.copy(alarm).lerp(clear, hallClear);
      released = THREE.MathUtils.damp(released, snapshot.dispenser?.state === 'stocked' ? 0 : 1, 3, dt);
      labLight.color.copy(labIdle).lerp(clear, released);
      labLight.intensity = labLight.userData.base * (1 + .8 * released);
      charge = THREE.MathUtils.damp(charge, snapshot.lit?.length ? 1 : 0, 4, dt);
      bank.color.copy(standby).lerp(live, charge);
      bank.intensity = bank.userData.base * (1 + 1.15 * charge);
      stepTrail(runway, snapshot.powered, dt, 1.5);
      props.update(snapshot, dt);
      sentries.update(snapshot.robots, dt, camera);
      for (const optic of optics) optic.intensity = optic.n.spot.intensity;
      // a robot carried or thrown into another space is drawn (and culled) with that space
      for (const n of sentries.nodes) {
        const g = zoneGroup(n.group.position.toArray());
        if (g && n.group.parent !== g) g.add(n.group);
      }
      if (snapshot.powered != null && snapshot.powered !== powered) {
        powered = snapshot.powered;
        lampMat.color.copy(powered ? POWERED : IDLE).multiplyScalar(2);
      }
    },
    fx(snapshot, frame, cam) {
      camera = cam;
      rupture.update(frame?.dt ?? 0, cam);
      for (const e of frame?.events ?? []) {
        if (e.kind === 'zap') sentries.zap(e);
        else if (e.kind === 'fieldPass') fields.impact(e.sourceId, e.position, 0.4);
        else if (e.kind === 'fieldCleared') fields.impact(e.sourceId, e.position, 0.85);
        else if (e.kind === 'invalid' && e.field != null) fields.impact(e.field, e.position, 0.75);
        else if ((e.kind === 'dissolve' && e.reason === 'field') || (e.kind === 'robotDown' && e.cause === 'field')) {
          fields.impact(null, e.position, 1);
        }
      }
      const p = cam?.position.toArray();
      const z = p ? zoneAt(level, p) : null;
      if (z) at = z;
      const vis = visibleZones(level, p && !inAny(level, p) ? null : at, snapshot?.slots);
      for (const [id, g] of zones) g.visible = vis.has(id);
      root.updateWorldMatrix(true, false);
      inverseRoot.copy(root.matrixWorld).invert();
      for (const { n, rig, intensity } of optics) {
        n.spot.intensity = n.group.parent.visible ? intensity : 0;
        if (!n.spot.intensity) continue;
        n.pitch.updateWorldMatrix(true, false);
        rig.matrix.multiplyMatrices(inverseRoot, n.pitch.matrixWorld);
        rig.matrixWorldNeedsUpdate = true;
      }
      for (const s of shadowSpots) s.shadow.autoUpdate = s.userData.zones.some((id) => vis.has(id));
    },
    dispose() {
      disposed = true;
      scene.remove(root);
      for (const k of kits) k.dispose();
      water.dispose();
      rupture.dispose();
      sentries.dispose();
      plaques.dispose();
      soot.dispose();
      fields.dispose();
      props.dispose?.();
      if (scene.fog?.isFogExp2) scene.fog = prevFog;
      const seen = new Set(disposables);
      root.traverse((o) => {
        if (o.geometry) seen.add(o.geometry);
        for (const m of [o.material ?? []].flat()) seen.add(m);
        o.dispose?.();
      });
      for (const x of mats.textures) seen.add(x);
      for (const m of Object.values(mats)) if (m.isMaterial) seen.add(m);
      for (const x of seen) x.dispose();
      if (envTarget) {
        if (scene.environment === envTarget.texture) { scene.environment = prevEnv; scene.environmentIntensity = prevIntensity; }
        envTarget.dispose();
      }
    },
  };
}
