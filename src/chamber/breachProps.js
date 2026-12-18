import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadDressing } from './dressing.js';
import { buildTrail, stepTrail } from './props.js';

// Breach dressing: a wrecked ceiling-mounted assembly arm (the hero piece), one control console, pipe
// runs, a few severed sparking cables at the tears, an emergency beacon, instruction signage, the
// beam trail to the door and the power cell's look. Original geometry is
// merged into one mesh per material (world space); moving pieces (arm forearm, its hanging stub,
// the beacon head) are merged per group. Sourced CC0 kit pieces are instanced
// (docs/breach-assets-props.md). Canvas textures are browser only, so Node tests build it all.
// createBreachProps(scene, level, { renderer, low, materials, chamber, loadModel })
//   → { root, ready, parts, collision, update(state, frame, camera), stats(), dispose }
// parts: [{name, box}] world boxes of everything drawn, for keep-out tests. collision: the boxes
// the simulation must add for floor props (listed in the report, not added here).

const DIR = 'assets/relay/breach/props/';
export const PROP_MODELS = { pipes: DIR + 'modular_industrial_pipes_01.glb' };
const H = Math.PI / 2;
const BLAST = new THREE.Vector3(1.5, -2.5, -7);

// ---------- small helpers ----------
function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash3 = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
function vnoise(x, y, z) { // value noise, build time only
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), fx = x - X, fy = y - Y, fz = z - Z;
  const s = (t) => t * t * (3 - 2 * t), u = s(fx), v = s(fy), w = s(fz);
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(hash3(X, Y, Z), hash3(X + 1, Y, Z), u), l(hash3(X, Y + 1, Z), hash3(X + 1, Y + 1, Z), u), v),
    l(l(hash3(X, Y, Z + 1), hash3(X + 1, Y, Z + 1), u), l(hash3(X, Y + 1, Z + 1), hash3(X + 1, Y + 1, Z + 1), u), v), w);
}
// soot: heavy near the blast, blotchy scorch everywhere, a little grime in crevices (low y)
function soot(x, y, z, strength = 1) {
  const d = Math.hypot(x - BLAST.x, y - BLAST.y, z - BLAST.z);
  const n = vnoise(x * 1.3, y * 1.3, z * 1.3) * 0.65 + vnoise(x * 4.1, y * 4.1, z * 4.1) * 0.35;
  const near = THREE.MathUtils.smoothstep(15, 5, d);
  const f = vnoise(x * 7.3, y * 7.3, z * 7.3); // fine char speckle
  const k = Math.min(0.94, strength * (near * (0.45 + 0.6 * n) + THREE.MathUtils.smoothstep(0.62 - 0.1 * (strength - 1), 0.8, n) * 0.55) * (0.55 + 0.9 * f));
  return 1 - k;
}
const rbox = (w, h, d, r = 0.02, seg = 2) => (r > 0 ? new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2, h / 2, d / 2) * 0.999) : new THREE.BoxGeometry(w, h, d));
const cyl = (r0, r1, h, n = 20, open = false) => new THREE.CylinderGeometry(r0, r1, h, n, 1, open);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
const xf = (g, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) => g.applyMatrix4(_m.compose(_v.fromArray(p), _q.setFromEuler(_e.set(r[0], r[1], r[2])), _s.fromArray(s)));
// cylinder (local Y) stretched between two points
function between(a, b, r0, r1 = r0, n = 16) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
  const g = cyl(r1, r0, d.length(), n);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
  return g.translate(...A.add(B).multiplyScalar(0.5).toArray());
}
// rounded box tapered along Y (w0,d0 at the top → w1,d1 at the bottom), top at y=0, bottom at -len
function link(len, w0, d0, w1, d1, r = 0.05) {
  const g = rbox(w0, len, d0, r, 3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = 0.5 - p.getY(i) / len; // 0 top, 1 bottom
    p.setXYZ(i, p.getX(i) * (1 + (w1 / w0 - 1) * t), p.getY(i) - len / 2, p.getZ(i) * (1 + (d1 / d0 - 1) * t));
  }
  g.computeVertexNormals();
  return g;
}
// Box-projected UVs, one axis per triangle (its face normal), in `frame` space when given:
// world metres for merged statics, so textures keep one scale across every part.
function boxUV(geo, tile, frame) {
  const p = geo.attributes.position, uv = geo.attributes.uv, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    if (frame) { a.applyMatrix4(frame); b.applyMatrix4(frame); c.applyMatrix4(frame); }
    n.subVectors(c, b).cross(b.clone().sub(a));
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    [a, b, c].forEach((v, k) => {
      const [u, w] = ax >= ay && ax >= az ? [v.z, v.y] : ay >= az ? [v.x, v.z] : [v.x, v.y];
      uv.setXY(i + k, u / tile, w / tile);
    });
  }
  uv.needsUpdate = true;
}
function clean(g) {
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  for (const k of Object.keys(out.attributes)) if (!['position', 'normal', 'uv'].includes(k)) out.deleteAttribute(k);
  if (!out.attributes.uv) out.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(out.attributes.position.count * 2), 2));
  if (!out.attributes.normal) out.computeVertexNormals();
  return out;
}

// Buckets of geometry by material; flush() merges each into one mesh in `frame`'s space.
// Every piece's box (in world space, at build pose) goes to `parts` for the keep-out tests.
function bucketer(parts, worldOf = null) {
  const by = new Map();
  return {
    add(mat, g, name) {
      g = clean(g);
      g.computeBoundingBox();
      const box = g.boundingBox.clone();
      if (worldOf) box.applyMatrix4(worldOf);
      parts.push({ name, box });
      if (!by.has(mat)) by.set(mat, []);
      by.get(mat).push(g);
      return g;
    },
    flush(target, name, { shadow = true, sootFrame = worldOf } = {}) {
      const meshes = [];
      for (const [mat, list] of by) {
        const geo = mergeGeometries(list);
        list.forEach((g) => g.dispose());
        if (mat.vertexColors) {
          const p = geo.attributes.position, c = new Float32Array(p.count * 3), w = new THREE.Vector3();
          for (let i = 0; i < p.count; i++) {
            w.fromBufferAttribute(p, i);
            if (sootFrame) w.applyMatrix4(sootFrame);
            const k = soot(w.x, w.y, w.z, mat.userData.soot);
            c[i * 3] = k; c[i * 3 + 1] = k * 0.97; c[i * 3 + 2] = k * 0.94;
          }
          geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
        }
        if (mat.userData.boxUV) boxUV(geo, mat.userData.boxUV, sootFrame);
        const m = new THREE.Mesh(geo, mat);
        m.name = `${name}.${mat.name}`;
        m.castShadow = shadow && !mat.transparent && !mat.isMeshBasicMaterial;
        m.receiveShadow = !mat.isMeshBasicMaterial;
        target.add(m);
        meshes.push(m);
      }
      by.clear();
      return meshes;
    },
  };
}

// ---------- materials ----------
// Sourced 1K PBR sets (browser only; Node builds plain colours). Mapped by box UVs baked in
// flush() (`userData.boxUV` = metres per repeat), so lofted and lathed parts need no unwrap.
export const PBR = {
  paint: ['paintedmetal001', 'map', 'normalMap', 'roughnessMap', 'metalnessMap'], // chipped, scratched enamel
  metal: ['metal011', 'map', 'normalMap', 'roughnessMap'], // brushed steel
  worn: ['../hull/paintedmetal016', 'normalMap', 'roughnessMap'], // the hull agent's worn paint, shared
};
const SUFFIX = { map: 'baseColor', normalMap: 'normal', roughnessMap: 'roughness', metalnessMap: 'metalness' };
function createMats(loadTexture) {
  const cache = new Map();
  const maps = (key) => {
    if (!loadTexture) return {};
    const [name, ...slots] = PBR[key];
    return Object.fromEntries(slots.map((slot) => {
      const url = `${DIR}${name}_${SUFFIX[slot]}.jpg`;
      if (!cache.has(url)) {
        const t = loadTexture(url);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 8;
        t.colorSpace = slot === 'map' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        cache.set(url, t);
      }
      return [slot, cache.get(url)];
    }));
  };
  const std = (name, color, roughness, metalness, extra = {}) => new THREE.MeshStandardMaterial({ name, color, roughness, metalness, vertexColors: true, ...extra });
  const tex = !!loadTexture;
  return {
    // safety-orange enamel (the yellow set tinted down), heavily scorched; chips show bare metal
    paint: std('armPaint', tex ? 0xffd2a0 : 0xc8761c, tex ? 0.85 : 0.5, tex ? 1 : 0.35, { ...maps('paint'), userData: { soot: 2.3, boxUV: 0.9 } }),
    steel: std('steel', tex ? 0xc4cad2 : 0x7d848c, tex ? 0.8 : 0.38, 0.9, { ...maps('metal'), userData: { boxUV: 0.7 } }),
    dark: std('darkSteel', tex ? 0x4a5058 : 0x23272c, tex ? 1 : 0.55, 0.65, { ...maps('metal'), userData: { boxUV: 0.7 } }),
    body: std('consoleBody', 0x3a424a, tex ? 0.9 : 0.48, 0.55, { ...maps('worn'), userData: { boxUV: 1.2 } }),
    chrome: new THREE.MeshStandardMaterial({ name: 'chrome', color: 0xc4c9ce, roughness: 0.14, metalness: 1 }),
    rubber: new THREE.MeshStandardMaterial({ name: 'rubber', color: 0x141516, roughness: 0.82, metalness: 0 }),
    burnt: std('burnt', 0x2a221c, 0.7, 0.7), // heat-blued, torn metal at the break
    amber: new THREE.MeshBasicMaterial({ name: 'amberLamp', color: new THREE.Color(0xffa03a).multiplyScalar(2.2) }),
    red: new THREE.MeshBasicMaterial({ name: 'redLamp', color: new THREE.Color(0xff2a10).multiplyScalar(2) }),
  };
}

// ---------- canvas atlases (browser only) ----------
const STENCIL = '"DIN Condensed", "Arial Narrow", Impact, "Roboto Condensed", Arial, sans-serif';
const hasDOM = typeof document !== 'undefined';
// screen atlas tiles, px [x, y, w, h] in a 2048 x 1024 canvas
const SCR = {
  s0: [1024, 0, 256, 256], s1: [1280, 0, 256, 256], s2: [1536, 0, 256, 256], s3: [1792, 0, 256, 256],
  s4: [1024, 256, 256, 256], s5: [1280, 256, 256, 256], s6: [1536, 256, 256, 256], s7: [1792, 256, 256, 256],
  keys: [1024, 512, 512, 128], breaker: [1536, 512, 256, 384], wide: [0, 640, 1024, 384],
};
// sign atlas tiles, px in a 2048 x 1024 canvas
const SGN = {
  vacuum: [0, 0, 512, 512], beam: [512, 0, 512, 512], exit: [1024, 0, 512, 256], receiver: [1024, 256, 512, 256],
  linkA: [1536, 0, 512, 256], linkB: [1536, 256, 512, 256], linkW: [0, 512, 512, 256], grate: [512, 512, 512, 256],
  chevron: [0, 768, 1024, 128], run: [1024, 512, 512, 256], bounce: [1536, 512, 512, 256], armTag: [1536, 768, 512, 256],
  chevron2: [0, 896, 1024, 128], pinch: [1024, 896, 320, 128], grease: [1344, 896, 192, 128],
  // the story (the deck's labs, the evacuation, the ship): rows under the puzzle's signs
  labOptics: [0, 1024, 512, 128], labCoat: [512, 1024, 512, 128], labHydro: [1024, 1024, 512, 128], labCtrl: [1536, 1024, 512, 128],
  evac: [0, 1152, 384, 384], sealed: [384, 1152, 1024, 384], ship: [1408, 1152, 640, 192], deckTag: [1408, 1344, 640, 192],
};
const SIGN_ATLAS = [2048, 1536];

function drawScreens() {
  const cv = document.createElement('canvas');
  cv.width = 2048; cv.height = 1024;
  const c = cv.getContext('2d');
  const r = rng(77);
  c.fillStyle = '#000'; c.fillRect(0, 0, 2048, 1024);
  const txt = (s, x, y, size, color, align = 'left', weight = 700) => {
    c.font = `${weight} ${size}px ${STENCIL}`; c.fillStyle = color; c.textAlign = align; c.textBaseline = 'alphabetic'; c.fillText(s, x, y);
  };
  const crack = (x0, y0, w, h, cx, cy, n = 9) => {
    c.save(); c.beginPath(); c.rect(x0, y0, w, h); c.clip();
    c.strokeStyle = 'rgba(220,235,240,0.75)'; c.lineWidth = 1.6;
    for (let i = 0; i < n; i++) {
      let x = cx, y = cy, a = (i / n) * Math.PI * 2 + r() * 0.5;
      c.beginPath(); c.moveTo(x, y);
      for (let k = 0; k < 7; k++) { a += (r() - 0.5) * 0.7; const l = 12 + r() * 30; x += Math.cos(a) * l; y += Math.sin(a) * l; c.lineTo(x, y); }
      c.stroke();
    }
    c.fillStyle = 'rgba(0,0,0,0.85)'; c.beginPath(); c.arc(cx, cy, 9, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(220,235,240,0.5)'; c.beginPath(); c.arc(cx, cy, 16, 0, Math.PI * 2); c.stroke();
    c.restore();
  };
  // console screens
  const tile = (k, fn) => { const [x, y, w, h] = SCR[k]; c.save(); c.translate(x, y); c.fillStyle = '#04121a'; c.fillRect(0, 0, w, h); fn(w, h); c.restore(); };
  tile('s0', (w, h) => { // sweep radar
    c.strokeStyle = '#2fd0a0'; c.lineWidth = 2;
    for (const rr of [30, 60, 95, 120]) { c.beginPath(); c.arc(w / 2, h / 2, rr, 0, Math.PI * 2); c.stroke(); }
    c.beginPath(); c.moveTo(w / 2, 6); c.lineTo(w / 2, h - 6); c.moveTo(6, h / 2); c.lineTo(w - 6, h / 2); c.stroke();
    c.fillStyle = 'rgba(47,208,160,0.35)'; c.beginPath(); c.moveTo(w / 2, h / 2); c.arc(w / 2, h / 2, 120, -0.9, -0.3); c.fill();
    c.fillStyle = '#ff4a2a'; for (let i = 0; i < 6; i++) { c.beginPath(); c.arc(40 + r() * 170, 40 + r() * 170, 4, 0, 7); c.fill(); }
  });
  tile('s1', (w, h) => { // alert
    c.fillStyle = '#5a0905'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#ff3a1c'; c.fillRect(0, 0, w, 26); c.fillRect(0, h - 26, w, 26);
    txt('HULL', w / 2, 112, 66, '#ffd9cc', 'center'); txt('BREACH', w / 2, 178, 60, '#ffd9cc', 'center');
    txt('SEAL DECK 02', w / 2, 222, 24, '#ff8a6a', 'center', 600);
  });
  tile('s2', (w, h) => { // bar graphs
    for (let i = 0; i < 10; i++) { const v = r(); c.fillStyle = v < 0.25 ? '#ff4a2a' : '#3ac6e0'; c.fillRect(16 + i * 23, h - 30 - v * 170, 16, v * 170); }
    txt('POWER BUS A-D', 14, 30, 24, '#8fd3e0', 'left', 600);
  });
  tile('s3', (w, h) => { // waveform
    c.strokeStyle = '#7dff9a'; c.lineWidth = 2; c.beginPath();
    for (let x = 0; x < w; x += 2) c.lineTo(x, h / 2 + Math.sin(x / 9) * 30 * (x > 140 ? 0.2 + r() * 2 : 1) + (r() - 0.5) * 10);
    c.stroke(); txt('LIFE SUPPORT', 12, 30, 24, '#7dff9a', 'left', 600); txt('FAULT', w - 12, h - 14, 30, '#ff4a2a', 'right');
  });
  tile('s4', (w, h) => { // no signal static
    for (let i = 0; i < 2600; i++) { const v = (r() * 200) | 0; c.fillStyle = `rgb(${v},${v},${v})`; c.fillRect(r() * w, r() * h, 3, 3); }
    c.fillStyle = '#000'; c.fillRect(30, 104, w - 60, 48); txt('NO SIGNAL', w / 2, 142, 36, '#e0e6ea', 'center');
  });
  tile('s5', () => { // log
    const lines = ['> PRESSURE DROP DECK 02', '> AUTO-SEAL ... FAILED', '> ARM CTRL J3 STALL', '> ARM CTRL J4 NO RESP', '> BEAM EMITTER STBY', '> FIRE SUPP. EMPTY', '> REROUTE POWER?  Y/N', '> _'];
    lines.forEach((s, i) => txt(s, 10, 30 + i * 29, 21, i === 2 || i === 3 ? '#ff6a4a' : '#9fe8c8', 'left', 500));
  });
  tile('s6', (w, h) => { // pressure dial
    c.strokeStyle = '#3ac6e0'; c.lineWidth = 10; c.beginPath(); c.arc(w / 2, h / 2 + 20, 90, Math.PI * 0.8, Math.PI * 2.2); c.stroke();
    c.strokeStyle = '#ff3a1c'; c.beginPath(); c.arc(w / 2, h / 2 + 20, 90, Math.PI * 0.8, Math.PI * 0.95); c.stroke();
    c.strokeStyle = '#fff'; c.lineWidth = 4; c.beginPath(); c.moveTo(w / 2, h / 2 + 20); c.lineTo(w / 2 - 80, h / 2 + 50); c.stroke();
    txt('0.0', w / 2, h / 2 + 4, 52, '#ff5a3a', 'center'); txt('kPa', w / 2, h / 2 + 40, 24, '#8fd3e0', 'center', 600);
  });
  tile('s7', (w, h) => { // dead, cracked
    c.fillStyle = '#020405'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(58,198,224,0.3)'; c.fillRect(0, 0, w * 0.45, h);
    crack(0, 0, w, h, w * 0.4, h * 0.45, 14);
  });
  crack(...SCR.s2, SCR.s2[0] + 180, SCR.s2[1] + 70, 8);
  crack(...SCR.s0, SCR.s0[0] + 60, SCR.s0[1] + 190, 7);
  tile('keys', (w, h) => { // key/LED field
    c.fillStyle = '#0c1014'; c.fillRect(0, 0, w, h);
    const cols = ['#ff3a1c', '#ffb02a', '#2fd0a0', '#3ac6e0', '#30363c'];
    for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { c.fillStyle = cols[(r() * cols.length) | 0]; c.fillRect(10 + i * 31, 10 + j * 29, 22, 18); }
  });
  tile('breaker', (w, h) => { // breaker strip with lit tags
    c.fillStyle = '#10161a'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 9; i++) { const bad = r() < 0.4; c.fillStyle = bad ? '#ff2a10' : '#30e080'; c.fillRect(18, 18 + i * 40, 26, 22); txt(`CB-${String(i + 1).padStart(2, '0')}`, 60, 37 + i * 40, 24, bad ? '#ff8a6a' : '#9fb4bd', 'left', 600); txt(bad ? 'TRIP' : 'OK', w - 14, 37 + i * 40, 24, bad ? '#ff5a3a' : '#7fe3a0', 'right'); }
  });
  tile('wide', (w, h) => { // ship systems overview for the long screens
    c.strokeStyle = '#1f4a56'; c.lineWidth = 1;
    for (let x = 0; x < w; x += 32) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
    for (let y = 0; y < h; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
    txt('ARM A3 \u00b7 ASSEMBLY GANTRY', 24, 52, 40, '#8fd3e0');
    txt('J1 OK   J2 OK   J3 STALL   J4 \u2014   J5 \u2014   J6 \u2014', 24, 110, 34, '#ff8a5a', 'left', 600);
    c.strokeStyle = '#e8891c'; c.lineWidth = 8; c.beginPath(); c.moveTo(120, 330); c.lineTo(240, 170); c.lineTo(420, 230); c.stroke();
    c.strokeStyle = '#ff3a1c'; c.setLineDash([12, 10]); c.beginPath(); c.moveTo(420, 230); c.lineTo(520, 330); c.stroke(); c.setLineDash([]);
    txt('SEVERED', 540, 340, 34, '#ff4a2a');
    txt('MANUAL OVERRIDE LOCKED', w - 24, h - 30, 30, '#ff5a3a', 'right');
  });
  return cv;
}

function drawSigns() {
  const cv = document.createElement('canvas');
  [cv.width, cv.height] = SIGN_ATLAS;
  const c = cv.getContext('2d');
  const r = rng(91);
  const INK = '#15181b', PAINT = '#e9e4d6', HAZ = '#f0a419', RED = '#c8261a';
  const txt = (s, x, y, size, color, align = 'center', weight = 700) => {
    c.font = `${weight} ${size}px ${STENCIL}`; c.fillStyle = color; c.textAlign = align; c.textBaseline = 'alphabetic'; c.fillText(s, x, y);
  };
  const chevrons = (x, y, w, h, step = 64) => {
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
    c.fillStyle = HAZ; c.fillRect(x, y, w, h); c.fillStyle = INK;
    for (let k = -h; k < w + h; k += step) { c.beginPath(); c.moveTo(x + k, y + h); c.lineTo(x + k + step / 2, y + h); c.lineTo(x + k + step / 2 + h, y); c.lineTo(x + k + h, y); c.fill(); }
    c.restore();
  };
  // soot, scratches and chipped paint over a tile, as a pass after the artwork
  const weather = (k, burn = 0.4, cx = 0.8, cy = 0.8) => {
    const [x, y, w, h] = SGN[k];
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); c.globalCompositeOperation = 'source-atop';
    const g = c.createRadialGradient(x + w * cx, y + h * cy, 0, x + w * cx, y + h * cy, Math.max(w, h) * 0.75);
    g.addColorStop(0, `rgba(12,8,5,${0.95 * burn + 0.05})`); g.addColorStop(0.45, `rgba(20,14,8,${0.55 * burn})`); g.addColorStop(1, 'rgba(20,14,8,0)');
    c.fillStyle = g; c.fillRect(x, y, w, h);
    for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(150,150,145,${0.2 + r() * 0.3})`; c.fillRect(x + r() * w, y + r() * h, 2 + r() * 10, 1 + r() * 3); }
    for (let i = 0; i < 14; i++) { c.strokeStyle = 'rgba(200,200,190,0.35)'; c.lineWidth = 1; c.beginPath(); const sx = x + r() * w, sy = y + r() * h; c.moveTo(sx, sy); c.lineTo(sx + (r() - 0.5) * 120, sy + (r() - 0.5) * 30); c.stroke(); }
    c.restore();
  };
  c.clearRect(0, 0, ...SIGN_ATLAS);
  // vacuum hazard: diamond pictogram of a figure falling through a gap into stars
  {
    const [x, y, w, h] = SGN.vacuum;
    c.fillStyle = PAINT; c.fillRect(x, y, w, h); chevrons(x, y, w, 56); chevrons(x, y + h - 56, w, 56);
    c.save(); c.translate(x + w / 2, y + 205); c.rotate(Math.PI / 4); c.fillStyle = HAZ; c.fillRect(-105, -105, 210, 210); c.lineWidth = 12; c.strokeStyle = INK; c.strokeRect(-105, -105, 210, 210); c.restore();
    c.fillStyle = INK; c.fillRect(x + w / 2 - 110, y + 230, 80, 20); c.fillRect(x + w / 2 + 30, y + 230, 80, 20); // deck lips
    for (let i = 0; i < 7; i++) { c.beginPath(); c.arc(x + w / 2 - 30 + r() * 60, y + 262 + r() * 30, 3, 0, 7); c.fill(); } // stars below
    c.beginPath(); c.arc(x + w / 2 + 6, y + 150, 13, 0, 7); c.fill();
    c.lineWidth = 11; c.lineCap = 'round'; c.strokeStyle = INK;
    c.beginPath(); c.moveTo(x + w / 2 + 2, y + 168); c.lineTo(x + w / 2 - 6, y + 210); c.moveTo(x + w / 2 - 6, y + 210); c.lineTo(x + w / 2 - 30, y + 226); c.moveTo(x + w / 2 - 6, y + 210); c.lineTo(x + w / 2 + 18, y + 230); c.moveTo(x + w / 2, y + 180); c.lineTo(x + w / 2 - 30, y + 165); c.moveTo(x + w / 2, y + 180); c.lineTo(x + w / 2 + 30, y + 172); c.stroke();
    txt('DANGER', x + w / 2, y + 368, 74, RED);
    txt('EXPOSED TO VACUUM', x + w / 2, y + 412, 38, INK);
    txt('NO FOOTING BEYOND THIS LINE', x + w / 2, y + 446, 26, INK, 'center', 600);
    weather('vacuum', 0.55, 0.15, 0.85);
  }
  // high-energy beam hazard
  {
    const [x, y, w, h] = SGN.beam;
    c.fillStyle = INK; c.fillRect(x, y, w, h); c.fillStyle = HAZ; c.fillRect(x + 14, y + 14, w - 28, h - 28);
    c.fillStyle = INK; c.beginPath(); c.moveTo(x + w / 2, y + 50); c.lineTo(x + w / 2 + 150, y + 300); c.lineTo(x + w / 2 - 150, y + 300); c.closePath(); c.fill();
    c.fillStyle = HAZ; c.beginPath(); c.moveTo(x + w / 2, y + 92); c.lineTo(x + w / 2 + 118, y + 282); c.lineTo(x + w / 2 - 118, y + 282); c.closePath(); c.fill();
    c.fillStyle = INK; c.fillRect(x + w / 2 - 90, y + 214, 180, 14); // beam line
    c.beginPath(); c.arc(x + w / 2 - 90, y + 221, 18, 0, 7); c.fill();
    for (let i = 0; i < 5; i++) { c.fillRect(x + w / 2 - 40 + i * 24, y + 180 - i * 6, 6, 26); }
    txt('HIGH-ENERGY BEAM', x + w / 2, y + 372, 50, INK);
    txt('DO NOT CROSS OR BLOCK', x + w / 2, y + 420, 34, INK, 'center', 600);
    txt('EMITTER E-02', x + w / 2, y + 462, 26, INK, 'center', 600);
    weather('beam', 0.25, 0.9, 0.1);
  }
  // exit arrows
  const arrow = (k, label, rot) => {
    const [x, y, w, h] = SGN[k];
    c.fillStyle = '#1b7a4c'; c.fillRect(x, y, w, h); c.strokeStyle = PAINT; c.lineWidth = 8; c.strokeRect(x + 10, y + 10, w - 20, h - 20);
    c.save(); c.translate(x + 120, y + h / 2); c.rotate(rot); c.fillStyle = PAINT;
    c.beginPath(); c.moveTo(70, 0); c.lineTo(5, -62); c.lineTo(5, -24); c.lineTo(-70, -24); c.lineTo(-70, 24); c.lineTo(5, 24); c.lineTo(5, 62); c.closePath(); c.fill(); c.restore();
    txt(label, x + 340, y + h / 2 + 34, 96, PAINT);
  };
  arrow('exit', 'EXIT', 0);
  weather('exit', 0.2, 0.1, 0.9);
  // instruction plates: one per step of the puzzle, each next to the thing it explains.
  // An arrow points at the subject (right = along the plate, up = towards its top edge).
  const pointer = (cx, cy, rot, col) => {
    c.save(); c.translate(cx, cy); c.rotate(rot); c.fillStyle = col;
    c.beginPath(); c.moveTo(58, 0); c.lineTo(4, -52); c.lineTo(4, -20); c.lineTo(-58, -20); c.lineTo(-58, 20); c.lineTo(4, 20); c.lineTo(4, 52); c.closePath(); c.fill(); c.restore();
  };
  const plate = (k, bg, fg, title, sub, dir) => {
    const [x, y, w, h] = SGN[k];
    c.fillStyle = bg; c.fillRect(x, y, w, h); c.strokeStyle = fg; c.lineWidth = 6; c.strokeRect(x + 10, y + 10, w - 20, h - 20);
    const right = dir === 'right', ax = right ? x + w - 82 : x + 82;
    pointer(ax, y + h / 2, right ? 0 : -H, fg);
    const tx = right ? x + 34 : x + 160;
    const fit = (str, yy, size, weight) => { c.font = `${weight} ${size}px ${STENCIL}`; c.fillStyle = fg; c.textAlign = 'left'; c.fillText(str, tx, yy, (right ? ax - 70 : x + w - 30) - tx); };
    fit(title, y + 122, 92, 700); fit(sub, y + 182, 36, 600);
    weather(k, 0.12, 0.2, 0.8);
  };
  plate('linkA', INK, PAINT, 'LINK PANEL', 'CATCH THE BEAM HERE', 'right');
  plate('linkB', INK, PAINT, 'LINK PANEL', 'BEAM OUT \u2192 RECEIVER', 'right');
  plate('linkW', INK, PAINT, 'LINK PANEL', 'PAINT COMES OUT HERE', 'up');
  plate('grate', INK, '#ff9a3a', 'PANEL BELOW', 'PAINT FALLS THROUGH', 'up');
  plate('run', '#ff8a1f', INK, 'RUN', 'ORANGE PAINT \u00b7 JUMP THE GAP', 'up');
  plate('bounce', '#2f8cff', '#f4f8ff', 'BOUNCE', 'BLUE PAINT \u00b7 UP TO THE LEDGE', 'up');
  plate('receiver', INK, HAZ, 'RECEIVER', 'BEAM HERE OPENS THE EXIT', 'up');
  // pit-rim chevron bands (two wear variants)
  chevrons(...SGN.chevron, 96); chevrons(...SGN.chevron2, 96);
  c.save(); c.globalCompositeOperation = 'destination-out';
  for (const k of ['chevron', 'chevron2']) { const [x, y, w, h] = SGN[k]; for (let i = 0; i < 420; i++) { c.globalAlpha = 0.3 + r() * 0.7; c.fillRect(x + r() * w, y + r() * h, 2 + r() * 18, 1 + r() * 6); } }
  c.restore();
  weather('chevron', 0.35, 0.5, 0.5);
  {
    const [x, y, w, h] = SGN.armTag;
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip(); chevrons(x, y, 90, h, 70); chevrons(x + w - 90, y, 90, h, 70); c.restore();
    txt('A3', x + 200, y + 190, 190, INK); txt('ASSEMBLY ARM', x + 400, y + 110, 44, INK); txt('SWL 1200 kg', x + 400, y + 170, 40, INK, 'center', 600);
    txt('KEEP CLEAR', x + 400, y + 220, 34, RED);
  }
  { // pinch-point stencil for the arm joints
    const [x, y, w, h] = SGN.pinch;
    c.fillStyle = HAZ; c.fillRect(x, y, w, h); c.strokeStyle = INK; c.lineWidth = 6; c.strokeRect(x + 6, y + 6, w - 12, h - 12);
    c.fillStyle = INK; c.beginPath(); c.moveTo(x + 62, y + 22); c.lineTo(x + 104, y + 104); c.lineTo(x + 20, y + 104); c.closePath(); c.fill();
    txt('!', x + 62, y + 98, 64, HAZ); txt('PINCH', x + 212, y + 62, 54, INK); txt('POINT', x + 212, y + 110, 46, INK);
    weather('pinch', 0.25, 0.9, 0.2);
  }
  { // oil streak: seeps from the left edge, runs and thins out to the right (alpha-tested)
    const [x, y, w, h] = SGN.grease;
    c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
    c.fillStyle = 'rgb(22,15,8)';
    for (const [cy, th, len] of [[h * 0.5, 34, 0.95], [h * 0.3, 14, 0.6], [h * 0.68, 10, 0.75]]) {
      c.beginPath(); c.moveTo(x, y + cy - th / 2);
      for (let k = 1; k <= 12; k++) { const t = k / 12, half = (th / 2) * (1 - 0.75 * t) + r() * 3; c.lineTo(x + t * w * len, y + cy - half + (r() - 0.5) * 4); }
      for (let k = 12; k >= 0; k--) { const t = k / 12, half = (th / 2) * (1 - 0.75 * t) + r() * 3; c.lineTo(x + t * w * len, y + cy + half + (r() - 0.5) * 4); }
      c.fill();
      c.beginPath(); c.arc(x + w * len, y + cy, th * 0.22, 0, Math.PI * 2); c.fill(); // bead at the drip tip
    }
    c.fillStyle = 'rgba(90,70,40,1)'; c.fillRect(x, y + h * 0.48, w * 0.5, 3); // sheen
    c.restore();
  }
  // lab name plates: white on dark enamel, room number right
  const nameplate = (k, name, num) => {
    const [x, y, w, h] = SGN[k];
    c.fillStyle = '#1d2226'; c.fillRect(x, y, w, h); c.strokeStyle = '#8a949c'; c.lineWidth = 4; c.strokeRect(x + 6, y + 6, w - 12, h - 12);
    c.font = `700 58px ${STENCIL}`; c.fillStyle = PAINT; c.textAlign = 'left'; c.fillText(name, x + 30, y + 86, w - 190);
    c.fillStyle = HAZ; c.fillRect(x + w - 150, y + 24, 2, h - 48);
    txt(num, x + w - 76, y + 84, 46, HAZ);
    weather(k, 0.08, 0.9, 0.2);
  };
  nameplate('labOptics', 'OPTICS', '2-04'); nameplate('labCoat', 'COATINGS', '2-05');
  nameplate('labHydro', 'HYDROPONICS', '2-02'); nameplate('labCtrl', 'TEST CONTROL', '2-01');
  { // a printed notice taped to the glass in a hurry
    const [x, y, w, h] = SGN.evac;
    c.fillStyle = '#e8e4d8'; c.fillRect(x + 20, y + 20, w - 40, h - 40);
    c.fillStyle = RED; c.fillRect(x + 20, y + 20, w - 40, 86);
    txt('EVACUATED', x + w / 2, y + 84, 54, '#fff4ee');
    const lines = ['ALL STAFF TO', 'MUSTER STATION 2-A', '', 'DO NOT RE-ENTER', 'UNTIL CLEARED BY', 'DECK CONTROL'];
    lines.forEach((l, i) => txt(l, x + w / 2, y + 150 + i * 32, 26, INK, 'center', 600));
    c.fillStyle = 'rgba(215,205,170,0.75)'; c.fillRect(x + 4, y + 8, 70, 26); c.fillRect(x + w - 74, y + 8, 70, 26); // tape
    c.fillStyle = 'rgba(30,20,10,0.25)'; c.fillRect(x + 40, y + h - 70, 160, 3); // a scrawled signature
  }
  { // stencil across the shut bulkhead
    const [x, y, w, h] = SGN.sealed;
    chevrons(x, y, w, 64, 80); chevrons(x, y + h - 64, w, 64, 80);
    c.fillStyle = 'rgba(16,18,20,0.92)'; c.fillRect(x, y + 64, w, h - 128);
    txt('DECK 2 SEALED', x + w / 2, y + 196, 120, '#f4f1e8');
    txt('PRESSURE LOSS \u00b7 BULKHEAD 2-B LOCKED', x + w / 2, y + 268, 40, HAZ, 'center', 600);
    weather('sealed', 0.2, 0.15, 0.2);
  }
  { // ship placard by the corridor mouth: the first hint this lab is aboard a ship
    const [x, y, w, h] = SGN.ship;
    c.fillStyle = '#c9ccc8'; c.fillRect(x, y, w, h); c.strokeStyle = INK; c.lineWidth = 5; c.strokeRect(x + 10, y + 10, w - 20, h - 20);
    txt('RSV HALDANE', x + w / 2, y + 88, 70, INK);
    txt('RESEARCH SECTION \u00b7 DECK 2 \u00b7 FRAME 41', x + w / 2, y + 148, 30, INK, 'center', 600);
    weather('ship', 0.15, 0.1, 0.9);
  }
  { // small deck/frame tag
    const [x, y, w, h] = SGN.deckTag;
    c.fillStyle = HAZ; c.fillRect(x, y, w, h); c.fillStyle = INK; c.fillRect(x + 12, y + 12, w - 24, h - 24);
    txt('D2 \u00b7 FR 41', x + w / 2, y + 120, 84, HAZ);
    weather('deckTag', 0.2, 0.8, 0.8);
  }
  return cv;
}

// ---------- the cell: a caged plasma canister, same 0.6 m body and pivot ----------
function dressCell(cell, size) {
  if (!cell) return null;
  const old = [...cell.children];
  const glow = old.find((c) => c.name === 'cell.core')?.material
    ?? new THREE.MeshStandardMaterial({ name: 'cellGlow', color: 0x101214, emissive: 0x5a1410, emissiveIntensity: 1.5 });
  for (const c of old) { cell.remove(c); c.geometry?.dispose(); }
  const s = size, h = s / 2;
  const mats = {
    shell: new THREE.MeshStandardMaterial({ name: 'cellShell', color: 0x2e3339, roughness: 0.38, metalness: 0.75 }),
    trim: new THREE.MeshStandardMaterial({ name: 'cellTrim', color: 0xd27a14, roughness: 0.45, metalness: 0.3 }),
    steel: new THREE.MeshStandardMaterial({ name: 'cellSteel', color: 0x9aa1a8, roughness: 0.25, metalness: 1 }),
    glass: new THREE.MeshStandardMaterial({ name: 'cellGlass', color: 0x9fd2ea, roughness: 0.06, metalness: 0.1, transparent: true, opacity: 0.28, depthWrite: false }),
  };
  const parts = { shell: [], trim: [], steel: [], glass: [], core: [] };
  const P = 0.075, post = 0.075; // plate thickness, corner post size
  // end plates with chamfered corners and a recessed centre, four corner posts
  for (const sy of [1, -1]) {
    parts.shell.push(xf(rbox(s, P, s, 0.022, 3), [0, sy * (h - P / 2), 0]));
    parts.trim.push(xf(rbox(s * 0.62, 0.012, s * 0.62, 0.005, 1), [0, sy * (h - 0.002), 0])); // hazard-orange inlay
    for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) parts.steel.push(xf(cyl(0.013, 0.013, 0.012, 10), [x * (h - 0.05), sy * h, z * (h - 0.05)])); // bolts
  }
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    parts.shell.push(xf(rbox(post, s - 2 * P + 0.01, post, 0.016, 2), [x * (h - post / 2), 0, z * (h - post / 2)]));
    parts.trim.push(xf(rbox(post + 0.006, 0.05, post + 0.006, 0.01, 1), [x * (h - post / 2), 0.1, z * (h - post / 2)]));
  }
  // guard bars across each face, over the glass
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    for (const y of [-0.085, 0.085]) parts.steel.push(xf(cyl(0.011, 0.011, s - post * 2, 10), [Math.sin(a) * (h - 0.03), y, Math.cos(a) * (h - 0.03)], [0, a, H]));
  }
  const gh = s - 2 * P; // glass tube between the plates, plasma core, collars
  parts.glass.push(cyl(0.19, 0.19, gh, 40, true));
  parts.core.push(cyl(0.065, 0.065, gh - 0.02, 24));
  for (let i = 0; i < 5; i++) parts.core.push(xf(new THREE.TorusGeometry(0.11, 0.008, 6, 32), [0, -gh / 2 + 0.06 + i * (gh - 0.12) / 4, 0], [H, 0, 0]));
  for (const y of [gh / 2 - 0.02, -gh / 2 + 0.02, 0]) parts.steel.push(xf(cyl(0.205, 0.205, y === 0 ? 0.022 : 0.04, 40), [0, y, 0]));
  // top: two terminals and a fold-down handle; bottom: skid feet
  for (const x of [-0.14, 0.14]) {
    parts.steel.push(xf(cyl(0.028, 0.034, 0.03, 16), [x, h + 0.012, 0.16]));
    parts.trim.push(xf(cyl(0.02, 0.02, 0.008, 16), [x, h + 0.03, 0.16]));
  }
  parts.steel.push(xf(new THREE.TorusGeometry(0.1, 0.012, 8, 20, Math.PI), [0, h - 0.004, -0.06], [0, 0, 0], [1, 0.32, 1]));
  for (const z of [-0.2, 0.2]) parts.shell.push(xf(rbox(s * 0.86, 0.018, 0.06, 0.008, 1), [0, -h + 0.0, z]));
  const out = { mats, meshes: [] };
  for (const [k, list] of Object.entries(parts)) {
    const g = mergeGeometries(list.map(clean));
    list.forEach((x) => x.dispose());
    const m = new THREE.Mesh(g, k === 'core' ? glow : mats[k]);
    m.name = `cell.${k}`;
    m.castShadow = k !== 'glass';
    m.receiveShadow = true;
    if (k === 'glass') m.renderOrder = 1;
    cell.add(m);
    out.meshes.push(m);
  }
  return out;
}

// ---------- the arm ----------
// Six-axis assembly arm on the east wall over the breach, slumped after the blast: shoulder
// dropped, forearm sheared at mid-length, wrist and gripper hanging off the break by their hoses
// over the pit. Built hanging along local -Y (J1 axis), pitching toward local +Z; the mount turns
// local -Y into the room (-x) and local +Z into world down. Angles are from the J1 axis.
export const ARM = { base: [10, 8.85, -7.95], yaw: 0, scale: 1.6, shoulder: 0.32, forearm: 0.95, down: H, L1: 2.5, Lb: 1.25 };

function buildArm(root, M, parts, B, signs) {
  const g = new THREE.Group();
  g.name = 'arm';
  g.position.fromArray(ARM.base);
  g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, -1, 0)))
    .premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ARM.yaw));
  g.scale.setScalar(ARM.scale);
  root.add(g);
  g.updateMatrixWorld(true);
  const W = g.matrixWorld.clone();
  const S = { add: (mat, geo, name) => B.add(mat, geo.applyMatrix4(W), name) }; // static: shared world buckets
  // ceiling mount and turntable (J1)
  S.add(M.steel, xf(rbox(1.3, 0.14, 1.3, 0.03), [0, -0.07, 0]), 'arm.mount');
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; S.add(M.dark, xf(cyl(0.035, 0.035, 0.06, 8), [Math.cos(a) * 0.56, -0.16, Math.sin(a) * 0.56]), 'arm.bolt'); }
  S.add(M.paint, new THREE.LatheGeometry([[0.001, -0.14], [0.56, -0.14], [0.56, -0.2], [0.5, -0.22], [0.5, -0.3], [0.54, -0.32], [0.54, -0.4], [0.46, -0.46], [0.001, -0.46]].map(([x, y]) => new THREE.Vector2(x, y)), 40), 'arm.j1');
  S.add(M.dark, xf(cyl(0.515, 0.515, 0.05, 40), [0, -0.26, 0]), 'arm.j1ring');
  // rotating carriage with the J2 motor, counterweight and a cable loop
  S.add(M.paint, xf(rbox(1.0, 0.62, 1.1, 0.1, 3), [0, -0.8, -0.05]), 'arm.carriage');
  S.add(M.dark, xf(rbox(0.7, 0.36, 0.5, 0.06), [0, -0.78, -0.72]), 'arm.counterweight');
  S.add(M.dark, xf(cyl(0.21, 0.21, 0.46, 24), [-0.66, -0.86, -0.2], [0, 0, H]), 'arm.j2motor');
  for (let i = 0; i < 6; i++) S.add(M.steel, xf(cyl(0.235, 0.235, 0.02, 24), [-0.5 - i * 0.06, -0.86, -0.2], [0, 0, H]), 'arm.fin');
  S.add(M.steel, xf(cyl(0.16, 0.16, 0.08, 20), [-0.93, -0.86, -0.2], [0, 0, H]), 'arm.j2cap');
  // shoulder hub (J2) and the upper arm, pitched forward and down
  const sh = new THREE.Vector3(0, -1.05, 0.05);
  S.add(M.paint, xf(cyl(0.4, 0.4, 1.08, 36), sh.toArray(), [0, 0, H]), 'arm.j2hub');
  for (const sx of [-1, 1]) S.add(M.dark, xf(cyl(0.3, 0.3, 0.04, 36), [sx * 0.56, sh.y, sh.z], [0, 0, H]), 'arm.j2cap');
  const up = new THREE.Matrix4().compose(sh, new THREE.Quaternion().setFromEuler(new THREE.Euler(-ARM.shoulder, 0, 0)), new THREE.Vector3(1, 1, 1));
  const inUp = (geo) => geo.applyMatrix4(up);
  S.add(M.paint, inUp(link(ARM.L1, 0.5, 0.6, 0.38, 0.46, 0.07)), 'arm.upper');
  for (const sx of [-1, 1]) S.add(M.dark, inUp(xf(rbox(0.03, ARM.L1 * 0.62, 0.34, 0.012), [sx * 0.235, -ARM.L1 * 0.5, 0])), 'arm.upperPocket');
  S.add(M.dark, inUp(xf(rbox(0.36, 0.06, 0.5, 0.02), [0, -0.3, 0])), 'arm.upperBand');
  // counterbalance cylinder: carriage back to the upper arm's rear face
  const cb0 = [0, -0.62, -0.6], cb1 = new THREE.Vector3(0, -0.85, -0.32).applyMatrix4(up).toArray();
  const mid = cb0.map((v, i) => v + (cb1[i] - v) * 0.55);
  S.add(M.dark, between(cb0, mid, 0.12, 0.12, 20), 'arm.cbBody');
  S.add(M.chrome, between(mid, cb1, 0.05, 0.05, 14), 'arm.cbRod');
  // elbow hub (J3) at the end of the upper arm
  const el = new THREE.Vector3(0, -ARM.L1, 0).applyMatrix4(up);
  S.add(M.paint, xf(cyl(0.3, 0.3, 0.62, 32), el.toArray(), [0, 0, H]), 'arm.j3hub');
  S.add(M.dark, xf(cyl(0.16, 0.16, 0.34, 20), [0.48, el.y, el.z], [0, 0, H]), 'arm.j3motor');
  // cable harness down the upper arm, clamped
  const harness = new THREE.CatmullRomCurve3([[-0.5, -0.5, -0.1], [-0.42, -1.0, 0.12], ...[0.6, 1.3, 2.0].map((d) => new THREE.Vector3(-0.32, -d, 0.05).applyMatrix4(up).toArray()), [-0.4, el.y + 0.1, el.z - 0.1]].map((p) => new THREE.Vector3(...p)));
  S.add(M.rubber, new THREE.TubeGeometry(harness, 40, 0.055, 8), 'arm.harness');
  S.add(M.rubber, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(harness.points.map((p) => p.clone().add(new THREE.Vector3(0.05, 0.04, 0.09)))), 40, 0.03, 6), 'arm.harness2');
  for (const d of [0.6, 0.9, 1.25, 1.6, 1.95]) {
    S.add(M.steel, inUp(xf(rbox(0.12, 0.06, 0.16, 0.01), [-0.3, -d, 0.05])), 'arm.clamp');
    S.add(M.dark, inUp(xf(cyl(0.014, 0.014, 0.05, 6), [-0.26, -d, 0.05], [0, 0, H])), 'arm.clampBolt');
  }
  // P-clips holding the harness to the carriage
  for (const z of [-0.3, 0.1]) S.add(M.steel, xf(new THREE.TorusGeometry(0.075, 0.014, 6, 14), [-0.52, -0.55, z], [H, 0, 0]), 'arm.pclip');
  // decals (sign atlas): hazard bands and pinch-point stencils on the carriage, counterweight and
  // upper link, and an oil streak. Plane X/Y/normal in arm-local axes.
  const decal = (tile, size, X, Y, pos, frame = null) => {
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...X), new THREE.Vector3(...Y), new THREE.Vector3(...X).cross(new THREE.Vector3(...Y))).setPosition(...pos);
    signs.push({ tile, size, m: frame ? W.clone().multiply(frame).multiply(m) : W.clone().multiply(m) });
  };
  for (const sx of [-1, 1]) {
    const fx = sx * 0.506, X = [0, -sx, 0], Y = [0, 0, -1]; // reads upright from the room (local +z is world down)
    decal('chevron', [0.42, 0.09], X, Y, [fx, -0.8, 0.42]);
    decal('pinch', [0.25, 0.1], X, Y, [sx * 0.356, -0.78, -0.72]);
  }
  // oil run down the start-deck side of the upper link, from the elbow seal (the link tapers to ~0.2 half-width here)
  decal('grease', [0.46, 0.13], [0, 0, 1], [0, 1, 0], [-0.205, -2.11, 0], up);
  // hazard band along the underside of the upper link (local +z of the up frame), following its taper
  { const za = 0.3 - 0.07 * (0.55 / ARM.L1), zb = 0.3 - 0.07 * (2.05 / ARM.L1), t = Math.atan2(za - zb, 1.5);
    const m = new THREE.Matrix4().makeRotationY(t).premultiply(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1)));
    m.setPosition(0, -1.3, (za + zb) / 2 + 0.008);
    signs.push({ tile: 'chevron2', size: [1.5, 0.14], m: W.clone().multiply(up).multiply(m) }); }
  // stencilled ID plates on both sides of the upper arm
  for (const sx of [-1, 1]) {
    const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -sx, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(sx, 0, 0)).setPosition(sx * 0.252, -1.25, 0);
    signs.push({ tile: 'armTag', size: [1.2, 0.3], m: W.clone().multiply(up).multiply(basis) });
  }

  // forearm (J3 onward): twitches about the elbow
  const fore = new THREE.Group();
  fore.name = 'arm.forearm';
  fore.position.copy(el);
  fore.rotation.x = -ARM.forearm;
  g.add(fore);
  fore.updateMatrixWorld(true);
  const F = bucketer(parts, fore.matrixWorld.clone());
  F.add(M.paint, xf(rbox(0.46, 0.6, 0.44, 0.08, 3), [0, 0.18, 0]), 'arm.foreHousing');
  for (let i = 0; i < 3; i++) F.add(M.dark, xf(cyl(0.07, 0.07, 0.24, 16), [-0.12 + i * 0.12, 0.56, -0.04]), 'arm.wristMotor');
  F.add(M.paint, link(ARM.Lb, 0.34, 0.36, 0.27, 0.29, 0.05), 'arm.fore');
  F.add(M.dark, xf(rbox(0.03, 0.7, 0.2, 0.01), [0.17, -0.55, 0]), 'arm.forePocket'); // moving groups use paint/dark/rubber only
  // the shear: jagged burnt petals around the stump, an exposed drive shaft, frayed wires
  const r = rng(5);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    F.add(M.dark, xf(new THREE.BoxGeometry(0.11, 0.12 + r() * 0.12, 0.02), [Math.cos(a) * 0.13, -ARM.Lb - 0.02, Math.sin(a) * 0.14], [Math.sin(a) * (0.5 + r() * 0.5), -a + H, Math.cos(a) * (0.5 + r() * 0.4)]), 'arm.petal');
  }
  F.add(M.dark, xf(cyl(0.045, 0.045, 0.34, 12), [0.03, -ARM.Lb - 0.1, 0.02], [0.2, 0, 0.15]), 'arm.shaft');
  F.add(M.dark, xf(cyl(0.11, 0.08, 0.06, 12), [0.03, -ARM.Lb + 0.02, 0.02]), 'arm.collar');
  F.add(M.amber, xf(new THREE.TorusGeometry(0.135, 0.012, 6, 24), [0, -ARM.Lb - 0.005, 0], [H, 0, 0.2]), 'arm.ember'); // still-hot shear edge
  F.flush(fore, 'arm.forearm', { sootFrame: fore.matrixWorld.clone() });

  // hanging wrist + gripper, swinging under the stump by its hoses
  const hang = new THREE.Group();
  hang.name = 'arm.hang';
  hang.position.set(0, -ARM.Lb - 0.05, 0);
  hang.rotation.x = ARM.forearm - ARM.down; // hangs straight down
  fore.add(hang);
  hang.updateMatrixWorld(true);
  const Hg = bucketer(parts, hang.matrixWorld.clone());
  for (const [x, z, k] of [[-0.07, 0.04, 0.06], [0.05, -0.05, 0.05], [0.0, 0.08, 0.035], [0.09, 0.03, 0.03]]) {
    const c = new THREE.CatmullRomCurve3([new THREE.Vector3(x * 0.6, 0.02, z * 0.6), new THREE.Vector3(x + 0.08, -0.33, z - 0.06), new THREE.Vector3(x * 0.5, -0.75, z * 0.5)]);
    Hg.add(M.rubber, new THREE.TubeGeometry(c, 20, k, 7), 'arm.hose');
  }
  const P = new THREE.Group(); // stub tilted so it hangs a little askew
  P.position.set(0, -0.72, 0);
  P.rotation.set(-0.05, 0.25, 0.6);
  const stub = link(0.62, 0.26, 0.28, 0.22, 0.24, 0.04);
  const pm = (geo) => geo.applyMatrix4(P.matrix.compose(P.position, P.quaternion.setFromEuler(P.rotation), P.scale));
  Hg.add(M.paint, pm(stub), 'arm.stub');
  Hg.add(M.dark, xf(new THREE.TorusGeometry(0.135, 0.022, 6, 18), [0.01, -0.36, 0.0], [H, 0, 0]), 'arm.hoseClamp'); // band clamp on the hose bundle
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; Hg.add(M.dark, pm(xf(new THREE.BoxGeometry(0.09, 0.1, 0.02), [Math.cos(a) * 0.11, 0.02, Math.sin(a) * 0.12], [-Math.sin(a) * 0.5, -a + H, 0])), 'arm.stubPetal'); }
  Hg.add(M.paint, pm(xf(cyl(0.14, 0.14, 0.3, 24), [0, -0.72, 0], [0, 0, H])), 'arm.j5');
  Hg.add(M.dark, pm(xf(cyl(0.1, 0.11, 0.1, 24), [0, -0.9, 0])), 'arm.j6');
  Hg.add(M.dark, pm(xf(rbox(0.36, 0.08, 0.16, 0.02), [0, -0.98, 0])), 'arm.gripBase');
  Hg.add(M.dark, pm(xf(rbox(0.05, 0.3, 0.1, 0.015), [-0.14, -1.16, 0], [0, 0, 0.12])), 'arm.finger');
  Hg.add(M.dark, pm(xf(rbox(0.05, 0.3, 0.1, 0.015), [0.15, -1.13, 0], [0, 0, -0.45])), 'arm.finger');
  Hg.flush(hang, 'arm.hang', { sootFrame: hang.matrixWorld.clone() });
  return { group: g, fore, hang };
}

// ---------- layout data ----------
// consoles: [x, y, z, yaw (0 = faces +z), width, damaged]. Back against the wall face.
export function consolePlacements() {
  // one control station, behind glass in the optics lab off the arrival corridor (sealed: no collision)
  return [[-8.38, 0, 22.3, H, 1.7, 0, 1]];
}
const CONSOLE_DEPTH = 0.72, CONSOLE_H = 1.8;

function yawBox([x, y, z, yaw], min, max) {
  const b = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max));
  return b.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z));
}
// Collision boxes for everything that stands in the walkable volume.
export function collisionBoxes() {
  const out = [];
  for (const c of consolePlacements()) {
    if (c[6]) continue; // behind glass: nobody reaches it
    const d = c[5] ? 0.1 : 0.03; // damaged ones are pulled out and leaning
    const b = yawBox(c, [-c[4] / 2 - d, 0, 0], [c[4] / 2 + d, CONSOLE_H, CONSOLE_DEPTH + (c[5] ? 0.3 : 0)]);
    out.push({ id: `prop.console${out.length}`, min: b.min.toArray().map((v) => +v.toFixed(2)), max: b.max.toArray().map((v) => +v.toFixed(2)) });
  }
  return out;
}

// Severed cables: anchor on a tear rim, hanging length, tip curl. A handful, only where the hull
// is open (the pit tear and the blown-out corner), so the damage reads as one event.
const CABLES = { 'roof.pit': 3, corner: 2 };
export function cablePlacements(level) {
  const out = [];
  const r = rng(21);
  for (const b of level.breaches.filter((x) => CABLES[x.kind === 'corner' ? 'corner' : x.id])) {
    const n = CABLES[b.kind === 'corner' ? 'corner' : b.id];
    let [x0, , z0] = b.min, [x1, , z1] = b.max;
    if (b.kind === 'corner') { x1 = Math.min(x1, 10); z0 = Math.max(z0, -20); } // the room's faces, not the hull's outer ones
    if (b.id === 'roof.pit') x0 = Math.max(x0, -4.5); // keep the sight lines to panel B clear
    const minTip = 6.2;
    for (let i = 0; i < n; i++) {
      // on the rim: pick an edge, step in 15 cm
      const e = i % 4, t = 0.15 + r() * 0.7, th = 0.5 + i * 0.55; // corner: just past the ceiling cut's arc
      const x = b.kind === 'corner' ? x1 - (x1 - x0) * 1.1 * Math.sin(th) : e < 2 ? x0 + (x1 - x0) * t : e === 2 ? x0 + 0.15 : x1 - 0.15;
      const z = b.kind === 'corner' ? z0 + (z1 - z0) * 1.1 * Math.cos(th) : e === 0 ? z0 + 0.15 : e === 1 ? z1 - 0.15 : z0 + (z1 - z0) * t;
      const len = Math.min(10 - minTip, 1.6 + r() * 3.6);
      out.push({ anchor: [x, 9.98, z], len, radius: 0.025 + r() * 0.03, lean: [(r() - 0.5) * 0.6, (r() - 0.5) * 0.6], phase: r() * 6.28, spark: i !== 1 });
    }
  }
  return out;
}
const SWAY = 0.07; // tip sway amplitude (m)

// Kit + sourced instanced pieces: [{model, node, position, rotation}] (euler XYZ)
export function kitPlacements(level) {
  const out = [];
  const put = (model, node, position, rotation = [0, 0, 0]) => out.push({ model, node, position, rotation });
  // industrial pipes along the long walls, two lines, broken where the blast sheared them: up the
  // leg on the lab block's face, then on in the north leg along the west wall
  const PIPE = 'modular_industrial_pipes_01_pipe02', SHORT = 'modular_industrial_pipes_01_pipe01', L = 1.96;
  const run = (x, y, zA, zB) => { for (let z = zA - L / 2; z - L / 2 >= zB - 0.01; z -= L) put('pipes', PIPE, [x, y, z], [H, 0, 0]); return zA - L * Math.floor((zA - zB + 0.01) / L); };
  const bx = (level.hall?.cut?.max[0] ?? -10) + 0.18;
  for (const [x, y] of [[bx, 8.85], [bx, 9.32]]) {
    const end = run(x, y, 11.95, -2.6);
    put('pipes', SHORT, [x + 0.02, y - 0.25, end - 0.38], [H + 0.62, 0, 0.05]); // sheared end drooping toward the pit
  }
  for (const [x, y] of [[-9.82, 8.85], [-9.82, 9.32]]) run(x, y, -10.2, -19.95);
  for (const [x, y] of [[9.82, 8.85], [9.82, 9.32]]) { // east: stops at the arm; the corner blew the rest away
    const end = run(x, y, 11.95, -8.5);
    put('pipes', SHORT, [x - 0.03, y - 0.2, end - 0.36], [H + 0.5, 0, -0.08]);
  }
  return out;
}

// Signs: [{tile, center, normal, up, size, tilt}] on wall/floor surfaces; tilt rotates in-plane
export function signPlacements() {
  const W = [1, 0, 0], E = [-1, 0, 0], N = [0, 0, 1], UP = [0, 1, 0], FLOOR = [0, 1, 0];
  const out = [];
  const put = (tile, center, normal, up, size, tilt = 0, gap = 0.02) => out.push({ tile, center, normal, up, size, tilt, gap });
  // the route, in order: beam → link panel A → link panel B → receiver → exit; paint: grate → W → run; bounce
  put('beam', [-1.98, 1.55, 5.0], W, UP, [0.62, 0.62]); // at the emitter, on the block's pier
  put('linkA', [9.98, 1.6, 0.75], E, UP, [1.0, 0.5]); // arrow → panel A (1.5 m clear of it)
  put('linkB', [-1.98, 3.7, -3.3], W, UP, [1.0, 0.5]); // the block's corner: arrow → round it to panel B, high over the pit
  put('receiver', [9.98, 3.3, -7], E, UP, [1.0, 0.5]); // under the receiver, arrow up at it
  put('grate', [3.3, 0.003, 8], FLOOR, [1, 0, 0], [1.2, 0.6], 0, 0); // beside the grate, arrow into it
  put('linkW', [3.6, 0.003, 1.55], FLOOR, [0, 0, 1], [1.2, 0.6], 0, 0); // in front of W, arrow at it
  put('run', [3.6, 0.003, 0.6], FLOOR, [0, 0, -1], [1.4, 0.7], 0, 0); // W's runway, arrow at the pit
  put('bounce', [0, 1.15, -13.98], N, UP, [1.4, 0.7]); // ledge face behind the blue pour, arrow up
  put('exit', [-2.6, 4.0, -19.98], N, UP, [1.0, 0.5]); // ledge, arrow → door
  put('vacuum', [-1.98, 1.5, -3.35], W, UP, [0.8, 0.8]); // the drop, both sides of the leg (west: on the block's corner)
  put('vacuum', [9.98, 1.7, -3.2], E, UP, [0.8, 0.8]);
  // the story: the deck's lab plates, evacuation notices, the shut bulkhead, the ship's name
  put('labOptics', [-1.96, 3.25, 15.3], W, UP, [1.2, 0.3]); // over each corridor glass wall
  put('labCoat', [1.96, 3.25, 15.3], E, UP, [1.2, 0.3]);
  put('labHydro', [-1.98, 3.3, 0.3], W, UP, [1.2, 0.3]); // over the cracked hydroponics glass
  put('labCtrl', [5.2, 5.4, -14.78], N, UP, [1.12, 0.28], 0, 0.004); // on TEST CONTROL's fascia
  put('evac', [-1.99, 1.45, 20.4], W, UP, [0.36, 0.36], 0.05, 0.012); // taped to the glass
  put('evac', [1.99, 1.5, 14.4], E, UP, [0.36, 0.36], -0.04, 0.012);
  put('sealed', [0, 1.55, 23.97], [0, 0, -1], UP, [2.2, 0.83], 0, 0.002); // over the shut door's leaves
  put('ship', [3.4, 2.7, 11.97], [0, 0, -1], UP, [1.2, 0.36]); // hall side of the corridor mouth
  put('deckTag', [1.99, 0.55, 22.6], E, UP, [0.4, 0.12], 0, 0.015);
  // the chevron band at both pit rims (2 cm back from the edge): the jump edge
  for (let x = -9; x < 10; x += 2) {
    if (x > -2) put(x % 4 ? 'chevron' : 'chevron2', [x, 0.003, -3.84], FLOOR, [0, 0, -1], [2, 0.28], 0, 0); // the leg's rim
    put(x % 4 ? 'chevron2' : 'chevron', [x, 0.003, -10.16], FLOOR, [0, 0, 1], [2, 0.28], 0, 0);
  }
  return out;
}

// Inset dots from the receiver to the door, Spillway's language: idle red, lit in sequence once the
// beam powers the exit. Along the east wall (past the window's torn zone, low under it), up the
// ledge face and across the ledge to the door. → [[x, y, z]], normals
export function beamTrailPoints(level) {
  const [, ry, rz] = level.receivers[0].position, d = level.door, dz = d.position[2] + d.depth / 2 + 0.45;
  const E = [-1, 0, 0], N = [0, 0, 1], U = [0, 1, 0], kick = 9.987; // the wall's kick plate stands 12 mm proud
  const legs = [
    [[10, ry, rz - 0.75], [10, ry, -8.6], E], [[10, ry, -8.6], [10, 0.2, -8.6], E], [[10, 0.2, -8.6], [10, 0.2, -10], E],
    [[kick, 0.2, -10.1], [kick, 0.2, -13.7], E], [[9.6, 0.2, -13.987], [9.6, 1.95, -13.987], N],
    [[9.6, 2.2, -14.35], [d.position[0], 2.2, -14.35], U], [[d.position[0], 2.2, -14.35], [d.position[0], 2.2, dz], U],
  ];
  const pts = [], normals = [];
  for (const [a, b, n] of legs) {
    const len = Math.hypot(...a.map((v, k) => b[k] - v)), steps = Math.max(1, Math.round(len / 0.45));
    for (let k = 0; k <= steps; k++) {
      const q = a.map((v, i) => v + ((b[i] - v) * k) / steps);
      if (pts.length && Math.hypot(...q.map((v, i) => v - pts.at(-1)[i])) < 0.2) continue; // corner dot once
      pts.push(q); normals.push(n);
    }
  }
  return { pts, normals };
}

// ---------- console model (local: wall at z=0, faces +z, floor y=0) ----------
function buildConsole(B, M, screens, [x, y, z, yaw, w, damaged], idx) {
  const lean = damaged ? 0.1 : 0, pull = damaged ? 0.12 : 0;
  const T = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(1, 1, 1))
    .multiply(new THREE.Matrix4().compose(new THREE.Vector3(0, 0, pull), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, lean, damaged ? 0.03 : 0)), new THREE.Vector3(1, 1, 1)));
  const at = (g) => g.applyMatrix4(T);
  const n = `console${idx}`;
  B.add(M.dark, at(xf(rbox(w - 0.1, 0.1, 0.5, 0.02), [0, 0.05, 0.32])), n);
  B.add(M.body, at(xf(rbox(w, 0.74, 0.62, 0.035, 2), [0, 0.47, 0.33])), n);
  for (let i = 0; i < 4; i++) B.add(M.dark, at(xf(rbox(w * 0.9, 0.012, 0.02, 0.004, 1), [0, 0.2 + i * 0.06, 0.645])), n); // vent slats
  B.add(M.body, at(xf(rbox(w, 0.07, 0.5, 0.02, 2), [0, 0.9, 0.45], [0.38, 0, 0])), n); // sloped desk
  B.add(M.dark, at(xf(rbox(w, 0.86, 0.14, 0.03, 2), [0, 1.3, 0.08])), n); // upright
  B.add(M.body, at(xf(rbox(w + 0.06, 0.06, 0.36, 0.02, 2), [0, 1.76, 0.17])), n); // hood
  for (const s of [-1, 1]) B.add(M.body, at(xf(rbox(0.06, 1.72, 0.66, 0.02, 2), [s * (w / 2 + 0.01), 0.86, 0.33])), n);
  B.add(M.amber, at(xf(rbox(w * 0.96, 0.015, 0.015, 0.004, 1), [0, 1.725, 0.345])), n); // hood light strip
  // screens: two monitors in the upright, a keypad and a small screen on the desk
  const sw = (w - 0.22) / 2;
  const tiles = ['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7'];
  for (const s of [-1, 1]) {
    B.add(M.dark, at(xf(rbox(sw + 0.06, 0.46, 0.05, 0.012), [s * (sw / 2 + 0.04), 1.34, 0.17], [-0.06, 0, 0])), n);
    const k = tiles[(idx * 2 + (s > 0)) % 8];
    screens.push({ tile: damaged && s > 0 ? 's7' : k, m: T.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(s * (sw / 2 + 0.04), 1.34, 0.197), new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.06, 0, 0)), new THREE.Vector3(1, 1, 1))), size: [sw, 0.4], mode: damaged ? 2 : (idx + (s > 0)) % 2 ? 1 : 0 });
  }
  screens.push({ tile: 'keys', m: T.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(-w * 0.18, 0.935, 0.46), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.38 - H, 0, 0)), new THREE.Vector3(1, 1, 1))), size: [w * 0.5, 0.125], mode: 3 });
  screens.push({ tile: idx % 2 ? 'breaker' : 's5', m: T.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(w * 0.3, 0.935, 0.46), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.38 - H, 0, 0)), new THREE.Vector3(1, 1, 1))), size: [0.3, 0.3], mode: 0 });
  return T;
}

// one quad per entry, UVs into the atlas tile, aScr = (mode, seed)
function quads(list, tiles, atlas, withMode, r) {
  const parts = list.map((e, i) => {
    const [tx, ty, tw, th] = tiles[e.tile];
    const g = new THREE.PlaneGeometry(e.size[0], e.size[1]);
    const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, (tx + uv.getX(k) * tw) / atlas[0], 1 - (ty + (1 - uv.getY(k)) * th) / atlas[1]);
    if (withMode) g.setAttribute('aScr', new THREE.Float32BufferAttribute(new Float32Array(uv.count * 2).map((_, k) => (k % 2 ? r() * 50 : e.mode ?? 0)), 2));
    g.applyMatrix4(e.m);
    return g;
  });
  return parts;
}
function planeMatrix({ center, normal, up, tilt = 0, gap = 0 }, size) {
  const n = new THREE.Vector3(...normal), u = new THREE.Vector3(...up).applyAxisAngle(n, tilt), rr = new THREE.Vector3().crossVectors(u, n);
  const c = new THREE.Vector3(...center).addScaledVector(n, gap);
  // a tilted sign hangs off its upper-left screw: pivot there
  if (tilt) { const corner = new THREE.Vector3().addScaledVector(rr, -size[0] / 2).addScaledVector(u, size[1] / 2); const straight = new THREE.Vector3().addScaledVector(new THREE.Vector3().crossVectors(new THREE.Vector3(...up), n), -size[0] / 2).addScaledVector(new THREE.Vector3(...up), size[1] / 2); c.add(straight).sub(corner); }
  return new THREE.Matrix4().makeBasis(rr, u, n).setPosition(c);
}

// ---------- main ----------
export function createBreachProps(scene, level, { renderer, low = false, materials, chamber, loadModel, loadTexture } = {}) {
  const root = new THREE.Group();
  root.name = 'breachProps';
  scene.add(root);
  const parts = [];
  const texLoader = hasDOM ? new THREE.TextureLoader() : null;
  const M = createMats(loadTexture === undefined ? (hasDOM ? (u) => texLoader.load(u) : null) : loadTexture);
  const owned = [...Object.values(M)];
  for (const m of Object.values(M)) for (const v of Object.values(m)) if (v?.isTexture && !owned.includes(v)) owned.push(v);
  const r = rng(1234);
  const uniforms = { uTime: { value: 0 } };

  // --- static original props, merged per material in world space ---
  const B = bucketer(parts);
  const screens = [];
  consolePlacements().forEach((c, i) => buildConsole(B, M, screens, c, i));
  // pipe brackets: wall plate + saddle under each pipe line, every 2 m
  for (const sx of [-1, 1]) for (let z = 11; z > -20; z -= 2) {
    if ((sx < 0 && z < -2.6 && z > -10.2) || (sx > 0 && z < -8.5)) continue;
    const x = sx < 0 && z > -4 ? -1.92 : sx * 9.92; // west: on the lab block's face up the leg
    B.add(M.steel, xf(rbox(0.06, 0.75, 0.14, 0.01), [x + sx * 0.02, 9.08, z]), 'bracket');
    for (const y of [8.72, 9.19]) B.add(M.dark, xf(rbox(0.26, 0.03, 0.1, 0.008), [x - sx * 0.1, y, z]), 'bracket');
  }
  // emergency beacon housing on the north wall, left of the exit
  const BEACON = new THREE.Vector3(-3.6, 6.6, -19.7);
  B.add(M.dark, xf(rbox(0.3, 0.12, 0.34, 0.02), [BEACON.x, BEACON.y - 0.16, -19.83]), 'beacon');
  B.add(M.steel, xf(cyl(0.15, 0.16, 0.08, 24), [BEACON.x, BEACON.y - 0.07, BEACON.z]), 'beacon');
  B.add(M.steel, xf(cyl(0.155, 0.155, 0.03, 24), [BEACON.x, BEACON.y + 0.2, BEACON.z]), 'beacon');
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + 0.4; B.add(M.dark, xf(cyl(0.008, 0.008, 0.26, 6), [BEACON.x + Math.cos(a) * 0.15, BEACON.y + 0.07, BEACON.z + Math.sin(a) * 0.15]), 'beacon'); }
  const armSigns = [];
  const arm = buildArm(root, M, parts, B, armSigns);
  B.flush(root, 'props');

  // --- screens (one draw, flicker in the shader) ---
  const screenCanvas = hasDOM ? drawScreens() : null;
  const screenTex = screenCanvas ? new THREE.CanvasTexture(screenCanvas) : null;
  if (screenTex) Object.assign(screenTex, { colorSpace: THREE.SRGBColorSpace, anisotropy: 8 });
  const screenMat = new THREE.MeshBasicMaterial({ name: 'screens', map: screenTex, color: screenTex ? 0xffffff : 0x3ac6e0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  screenMat.onBeforeCompile = (s) => {
    s.uniforms.uTime = uniforms.uTime;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aScr;\nvarying vec2 vScr;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvScr = aScr;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
uniform float uTime; varying vec2 vScr;
float hs(float n) { return fract(sin(n) * 43758.5453); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
  float sb = 1.0 + 0.04 * sin(uTime * 13.0 + vScr.y * 7.0);
  if (vScr.x > 0.5 && vScr.x < 1.5) { // failing: dropouts in bursts
    float k = floor(uTime * 14.0 + vScr.y * 31.0);
    float burst = step(0.72, hs(floor(uTime * 0.6 + vScr.y) * 3.1 + vScr.y));
    sb *= mix(1.0, step(0.4, hs(k + vScr.y)) * 0.9 + 0.1, burst);
  } else if (vScr.x > 1.5 && vScr.x < 2.5) { // shorted: strobing, rolling bar
    sb *= 0.25 + 0.75 * step(0.5, hs(floor(uTime * 20.0) + vScr.y));
  } else if (vScr.x > 2.5) sb *= 0.88 + 0.12 * sin(uTime * 2.4 + vScr.y);
#ifdef USE_MAP
  sb *= 0.9 + 0.1 * sin(vMapUv.y * 1400.0 - uTime * 6.0); // scanlines
#endif
  diffuseColor.rgb *= sb * 1.5;`);
  };
  screenMat.customProgramCacheKey = () => 'breach-screens';
  const screenGeo = mergeGeometries(quads(screens, SCR, [2048, 1024], true, r));
  const screenMesh = new THREE.Mesh(screenGeo, screenMat);
  screenMesh.name = 'props.screens';
  root.add(screenMesh);
  screens.forEach((e) => { const g = new THREE.PlaneGeometry(...e.size).applyMatrix4(e.m); g.computeBoundingBox(); parts.push({ name: 'screen', box: g.boundingBox.clone() }); g.dispose(); });
  owned.push(screenMat, screenGeo, screenTex);

  // --- signage (one draw) ---
  const signTex = hasDOM ? new THREE.CanvasTexture(drawSigns()) : null;
  if (signTex) Object.assign(signTex, { colorSpace: THREE.SRGBColorSpace, anisotropy: 8 });
  const signMat = new THREE.MeshStandardMaterial({ name: 'signs', map: signTex, color: signTex ? 0xd8d8d8 : 0xe0a020, emissiveMap: signTex, emissive: signTex ? 0x2a2a2a : 0, roughness: 0.78, metalness: 0.05, alphaTest: 0.5, transparent: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const signs = [...signPlacements().map((s) => ({ ...s, m: planeMatrix(s, s.size) })), ...armSigns];
  const signGeo = mergeGeometries(quads(signs, SGN, SIGN_ATLAS, false));
  const signMesh = new THREE.Mesh(signGeo, signMat);
  signMesh.name = 'props.signs';
  signMesh.receiveShadow = true;
  root.add(signMesh);
  signs.forEach((e) => { const g = new THREE.PlaneGeometry(...e.size).applyMatrix4(e.m); g.computeBoundingBox(); parts.push({ name: `sign.${e.tile}`, box: g.boundingBox.clone(), decal: true }); g.dispose(); });
  owned.push(signMat, signGeo, signTex);

  // --- severed cables: one mesh, sway in the vertex shader, copper ends by vertex colour ---
  const cables = cablePlacements(level);
  const cableGeos = [];
  const tips = cables.map((c, i) => {
    const [ax, ay, az] = c.anchor;
    const pts = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6, d = c.len * t;
      pts.push(new THREE.Vector3(ax + c.lean[0] * t * t + (k === 6 ? 0.08 : 0), ay - d * (1 - 0.06 * t), az + c.lean[1] * t * t + (k === 6 ? 0.06 : 0)));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = clean(new THREE.TubeGeometry(curve, 28, c.radius, 6));
    const frayed = [];
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      frayed.push(clean(between(pts[6].toArray(), [pts[6].x + Math.cos(a) * 0.06, pts[6].y - 0.06 - r() * 0.08, pts[6].z + Math.sin(a) * 0.06], 0.004, 0.004, 4)));
    }
    for (const [g, copper] of [[tube, 0], ...frayed.map((f) => [f, 1])]) {
      const p = g.attributes.position, sway = new Float32Array(p.count * 2), col = new Float32Array(p.count * 3);
      for (let v = 0; v < p.count; v++) {
        const t = Math.min(1, (ay - p.getY(v)) / c.len);
        sway[v * 2] = t * t; sway[v * 2 + 1] = c.phase;
        col.set(copper ? [0.85, 0.45, 0.2] : [0.07, 0.07, 0.075], v * 3);
      }
      g.setAttribute('aSway', new THREE.BufferAttribute(sway, 2));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.computeBoundingBox();
      parts.push({ name: 'cable', box: g.boundingBox.clone().expandByScalar(SWAY) });
      cableGeos.push(g);
    }
    return { rest: pts[6].clone(), phase: c.phase, spark: c.spark, pos: new THREE.Vector3(), next: 1 + r() * 4 + i * 0.3 };
  });
  const cableGeo = mergeGeometries(cableGeos);
  cableGeos.forEach((g) => g.dispose());
  const cableMat = new THREE.MeshStandardMaterial({ name: 'cables', vertexColors: true, roughness: 0.72, metalness: 0.15 });
  cableMat.onBeforeCompile = (s) => {
    s.uniforms.uTime = uniforms.uTime;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aSway;\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  transformed.x += aSway.x * ${SWAY.toFixed(3)} * sin(uTime * 1.3 + aSway.y);
  transformed.z += aSway.x * ${SWAY.toFixed(3)} * cos(uTime * 1.1 + aSway.y * 1.7);`);
  };
  cableMat.customProgramCacheKey = () => 'breach-cables';
  const cableMesh = new THREE.Mesh(cableGeo, cableMat);
  cableMesh.name = 'props.cables';
  root.add(cableMesh);
  owned.push(cableGeo, cableMat);

  // --- sparks + arcs: one LineSegments buffer, streaks along velocity ---
  const NS = low ? 90 : 280, NA = low ? 2 : 5, ARC_SEG = 9;
  const NV = (NS + NA * ARC_SEG) * 2;
  const sPos = new Float32Array(NV * 3), sCol = new Float32Array(NV * 3);
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage));
  sparkGeo.setAttribute('color', new THREE.BufferAttribute(sCol, 3).setUsage(THREE.DynamicDrawUsage));
  sparkGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 5, -4), 30);
  const sparkMat = new THREE.LineBasicMaterial({ name: 'sparks', vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const sparkMesh = new THREE.LineSegments(sparkGeo, sparkMat);
  sparkMesh.name = 'props.sparks';
  sparkMesh.frustumCulled = false;
  root.add(sparkMesh);
  owned.push(sparkGeo, sparkMat);
  const P = { x: new Float32Array(NS), y: new Float32Array(NS), z: new Float32Array(NS), vx: new Float32Array(NS), vy: new Float32Array(NS), vz: new Float32Array(NS), age: new Float32Array(NS).fill(9), life: new Float32Array(NS).fill(1), floor: new Float32Array(NS) };
  const arcs = Array.from({ length: NA }, () => ({ age: 9, life: 0.1, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 }));
  let head = 0;
  const floorAt = (z) => (z < -14 ? 2.2 : z < -10 ? 0 : z < -4 ? -40 : 0);
  function burst(x, y, z, n, speed = 3.2) {
    for (let i = 0; i < n; i++) {
      const k = head; head = (head + 1) % NS;
      const a = Math.random() * Math.PI * 2, s = speed * (0.3 + Math.random());
      P.x[k] = x; P.y[k] = y; P.z[k] = z;
      P.vx[k] = Math.cos(a) * s * 0.6; P.vz[k] = Math.sin(a) * s * 0.6; P.vy[k] = (Math.random() - 0.65) * s;
      P.age[k] = 0; P.life[k] = 0.35 + Math.random() * 0.7; P.floor[k] = floorAt(z);
    }
    for (let i = 0; i < arcs.length; i++) { // one arc per burst, if one is free
      const a = arcs[i];
      if (a.age <= a.life) continue;
      a.age = 0; a.life = 0.06 + Math.random() * 0.08; a.x = x; a.y = y; a.z = z;
      a.dx = (Math.random() - 0.5) * 0.7; a.dy = -0.25 - Math.random() * 0.5; a.dz = (Math.random() - 0.5) * 0.7;
      break;
    }
  }

  // --- lights (2): rotating amber beacon, blue-white flash at the start-deck tear ---
  const beaconHead = new THREE.Group();
  beaconHead.name = 'beacon.head';
  beaconHead.position.copy(BEACON);
  root.add(beaconHead);
  const lensMat = new THREE.MeshBasicMaterial({ name: 'beaconLens', color: 0xff9a2a, transparent: true, opacity: 0.85, toneMapped: false });
  const lens = new THREE.Mesh(xf(new THREE.CylinderGeometry(0.13, 0.15, 0.24, 24), [0, 0.07, 0]), lensMat);
  lens.name = 'beacon.lens';
  beaconHead.add(lens);
  const coneMat = new THREE.MeshBasicMaterial({ name: 'beaconCone', color: 0xff8a20, transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const coneGeo = new THREE.CylinderGeometry(0.1, 1.5, 7, 24, 1, true).rotateZ(H).translate(3.5, 0, 0); // along +x
  const cone = new THREE.Mesh(coneGeo, coneMat);
  cone.name = 'beacon.cone';
  cone.position.y = 0.07;
  beaconHead.add(cone);
  // A point light carried round in the beam's direction, not a SpotLight: a spot adds a shader
  // variant to every lit material (and failed program validation on ANGLE/Metal here).
  const spot = new THREE.PointLight(0xff8a1c, low ? 30 : 45, 16, 1.6);
  spot.name = 'beacon.light';
  const LAMP = BEACON.clone().add(new THREE.Vector3(0, 0.07, 0));
  root.add(spot);
  const FLASH_AT = new THREE.Vector3(-3, 7.5, -7); // over the pit tear
  const flash = new THREE.PointLight(0xa8c8ff, 0, 12, 2);
  flash.name = 'sparks.light';
  flash.position.copy(FLASH_AT);
  root.add(flash);
  owned.push(lensMat, coneMat, coneGeo, lens.geometry);
  parts.push({ name: 'beacon', box: new THREE.Box3().setFromCenterAndSize(BEACON, new THREE.Vector3(0.4, 0.6, 0.4)) });

  // --- beam hints: dot trail receiver → door, and a ring round the receiver that pulses until powered ---
  const route = beamTrailPoints(level);
  const trail = buildTrail(route.pts, { trim: materials?.trim ?? M.steel }, route.normals);
  root.add(trail.group);
  const ringMat = new THREE.MeshBasicMaterial({ name: 'receiverRing', color: 0xffa03a, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 0.95, 48).rotateY(-H), ringMat);
  ring.name = 'receiver.ring';
  ring.position.fromArray(level.receivers[0].position).setX(9.97);
  root.add(ring);
  owned.push(ringMat, ring.geometry, trail.group.children[0].material, ...trail.group.children.flatMap((m) => [m.geometry, m.material]));
  const RING_IDLE = new THREE.Color(0xffa03a), RING_ON = new THREE.Color(0x38ffc8);

  // --- the cell ---
  const cell = dressCell(chamber?.cellMesh, level.cell?.size ?? 0.6);
  if (cell) owned.push(...Object.values(cell.mats), ...cell.meshes.map((m) => m.geometry));

  // --- sourced/kit instanced pieces (async) ---
  const kit = kitPlacements(level);
  const loader = loadModel === undefined ? (url) => new GLTFLoader().loadAsync(url) : loadModel;
  const kitMeshes = [];
  const URL = PROP_MODELS;
  const ready = loader ? Promise.all([...Map.groupBy(kit, (p) => p.model)].map(([model, list]) =>
    loadDressing(root, list, () => loader(URL[model])).then((ms) => {
      for (const m of ms) { m.name = `props.kit.${model}`; kitMeshes.push(m); }
    }))).then(() => {}) : Promise.resolve();

  // --- update: no allocation ---
  const tmp = new THREE.Vector3(), camDir = new THREE.Vector3();
  let last = -1, swing = 0, swingV = 0, prevCycle = -1, flashE = 0;
  function update(state, frame, camera) {
    const t = frame?.time ?? 0;
    const dt = last < 0 ? 0 : Math.min(0.05, Math.max(0, t - last));
    last = t;
    uniforms.uTime.value = t % 1000;
    const powered = !!state?.powered;
    stepTrail(trail, powered, frame?.dt ?? dt);
    ringMat.color.copy(powered ? RING_ON : RING_IDLE);
    ringMat.opacity = powered ? 0.9 : 0.35 + 0.6 * (0.5 + 0.5 * Math.sin(t * 2.6)); // slow breathing: "beam goes here"
    // stuck J3 servo: strains up, gives out, drops and settles, every ~7 s (a slow tell, not a twitch)
    const P0 = 7.3, cyc = Math.floor(t / P0), lt = t - cyc * P0, seed = hash3(cyc, 1, 2);
    let tw = 0;
    if (lt < 0.9) tw += (0.025 + 0.025 * seed) * Math.min(1, lt / 0.9) * (0.75 + 0.25 * Math.sin(lt * 70)) * (1 - 0.3 * (Math.sin(lt * 23) > 0.6));
    else if (lt < 1.3) tw += 0.01 * Math.exp(-(lt - 0.9) * 12) * Math.sin(lt * 140);
    arm.fore.rotation.x = -ARM.forearm - tw;
    if (lt >= 0.9 && prevCycle !== cyc) { // dropped: kick the hanging stub, spit sparks
      prevCycle = cyc;
      swingV += 0.45 + seed * 0.25;
      arm.hang.getWorldPosition(tmp);
      burst(tmp.x, tmp.y, tmp.z, low ? 4 : 9, 2.6);
    }
    swingV += (-6 * swing - 0.5 * swingV) * dt;
    swing += swingV * dt;
    arm.hang.rotation.x = ARM.forearm - ARM.down + tw + swing;
    arm.hang.rotation.z = 0.05 * Math.sin(t * 0.9);
    // cable tips: same sway as the shader, bursts on a random schedule
    for (let i = 0; i < tips.length; i++) { // index loops: no iterators per frame
      const c = tips[i];
      c.pos.set(c.rest.x + SWAY * Math.sin(t * 1.3 + c.phase), c.rest.y, c.rest.z + SWAY * Math.cos(t * 1.1 + c.phase * 1.7));
      if (c.spark && t > c.next) {
        burst(c.pos.x, c.pos.y, c.pos.z, low ? 5 : 8 + ((Math.random() * 14) | 0));
        c.next = t + 3 + Math.random() * (Math.random() < 0.25 ? 1 : 7); // the odd double, mostly long gaps
        if (Math.abs(c.pos.x - FLASH_AT.x) < 3.5 && Math.abs(c.pos.z - FLASH_AT.z) < 3.5) flashE = 1;
      }
    }
    flashE = Math.max(0, flashE - dt * 9);
    flash.intensity = 40 * flashE * flashE;
    // integrate sparks, write streaks
    let v = 0;
    for (let k = 0; k < NS; k++) {
      const o = v * 3; v += 2;
      if (P.age[k] >= P.life[k]) { sCol.fill(0, o, o + 6); continue; }
      P.age[k] += dt;
      P.vy[k] -= 9.8 * dt;
      P.x[k] += P.vx[k] * dt; P.y[k] += P.vy[k] * dt; P.z[k] += P.vz[k] * dt;
      if (P.y[k] < P.floor[k]) { P.y[k] = P.floor[k]; P.vy[k] *= -0.3; P.vx[k] *= 0.5; P.vz[k] *= 0.5; }
      const f = 1 - P.age[k] / P.life[k], L = 0.035;
      sPos[o] = P.x[k]; sPos[o + 1] = P.y[k]; sPos[o + 2] = P.z[k];
      sPos[o + 3] = P.x[k] - P.vx[k] * L; sPos[o + 4] = P.y[k] - P.vy[k] * L; sPos[o + 5] = P.z[k] - P.vz[k] * L;
      const hot = f * f;
      sCol[o] = 2.2 * f; sCol[o + 1] = 1.5 * hot + 0.3 * f; sCol[o + 2] = 0.9 * hot * hot;
      sCol[o + 3] = 0.9 * f; sCol[o + 4] = 0.3 * hot; sCol[o + 5] = 0;
    }
    for (let i = 0; i < arcs.length; i++) { // jagged blue-white bolt, re-jittered every frame while alive
      const a = arcs[i];
      a.age += dt;
      const on = a.age < a.life;
      let px = a.x, py = a.y, pz = a.z;
      for (let s = 0; s < ARC_SEG; s++) {
        const o = v * 3; v += 2;
        if (!on) { sCol.fill(0, o, o + 6); continue; }
        const q = (s + 1) / ARC_SEG, j = s === ARC_SEG - 1 ? 0 : 0.07;
        const nx = a.x + a.dx * q + (Math.random() - 0.5) * j, ny = a.y + a.dy * q + (Math.random() - 0.5) * j, nz = a.z + a.dz * q + (Math.random() - 0.5) * j;
        sPos[o] = px; sPos[o + 1] = py; sPos[o + 2] = pz; sPos[o + 3] = nx; sPos[o + 4] = ny; sPos[o + 5] = nz;
        sCol[o] = sCol[o + 3] = 1.4; sCol[o + 1] = sCol[o + 4] = 1.7; sCol[o + 2] = sCol[o + 5] = 2.6;
        px = nx; py = ny; pz = nz;
      }
    }
    sparkGeo.attributes.position.needsUpdate = true;
    sparkGeo.attributes.color.needsUpdate = true;
    // beacon: 40 rpm, aimed slightly down; lens flares when it sweeps the camera
    const a = t * 4.2;
    const dx = Math.cos(a), dz = Math.sin(a);
    beaconHead.rotation.y = -a;
    const reach = 1.6 * Math.max(0, dz + 0.3); // swings out when the beam faces the room, hugs the wall otherwise
    spot.position.set(LAMP.x + dx * reach, LAMP.y - 0.35 * reach, LAMP.z + 0.25 + dz * reach);
    cone.visible = dz > -0.2; // pointing into the wall: no shaft
    cone.rotation.z = -0.21;
    if (camera) {
      camDir.copy(camera.position).sub(LAMP).normalize();
      const face = Math.max(0, dx * camDir.x + dz * camDir.z);
      lensMat.color.setRGB(1 + 4 * face ** 8, 0.55 + 2 * face ** 8, 0.12 + face ** 8);
    }
  }

  function stats() {
    let draws = 0, tris = 0;
    root.traverse((o) => {
      if (!o.isMesh && !o.isLineSegments) return;
      draws++;
      if (o.isMesh) tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
    });
    for (const m of cell?.meshes ?? []) { draws++; tris += m.geometry.attributes.position.count / 3; }
    let lights = 0;
    root.traverse((o) => { if (o.isLight) lights++; });
    return { draws, tris: Math.round(tris), lights };
  }

  return {
    root, ready, parts, collision: collisionBoxes(), update, stats, kitMeshes,
    dispose() {
      scene.remove(root);
      const seen = new Set(owned.filter(Boolean));
      root.traverse((o) => { if (o.geometry && !o.isInstancedMesh) seen.add(o.geometry); });
      for (const x of seen) x.dispose?.();
      for (const m of kitMeshes) { m.geometry.dispose(); [m.material].flat().forEach((x) => { for (const v of Object.values(x)) if (v?.isTexture) v.dispose(); x.dispose(); }); m.dispose?.(); }
      spot.dispose(); flash.dispose();
    },
  };
}
