import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { boxUV } from './index.js';

// An armoured two-leaf shutter over one host panel (level.shutter, Breach: over A). Its state is
// the sim's snapshot.shutterFraction (0 shut .. 1 open): the leaves unlock with a small jolt, then
// slide apart along top and bottom rails onto the wall beside the panel. A header lamp shows red
// (locked), amber (moving), green (open). Emissive materials only: no lights.
// createShutter(scene, level, { materials }) → { root, ready, update(state, frame), dispose }

const LOCKED = new THREE.Color(0xff2b1c), MOVING = new THREE.Color(0xffb02e), OPEN = new THREE.Color(0x3dffa2);

function canvasTexture(w, h, draw) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
// worn diagonal hazard stripes
const hazard = () => canvasTexture(256, 64, (g, w, h) => {
  g.fillStyle = '#16171a'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#e8a71c';
  for (let x = -h; x < w + h; x += 48) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 24, h); g.lineTo(x + 24 + h, 0); g.lineTo(x + h, 0); g.fill(); }
  for (let i = 0; i < 260; i++) { // scuffs
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '20,20,22' : '120,110,90'},${0.15 + Math.random() * 0.3})`;
    g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 5, 1 + Math.random() * 2);
  }
});
// stencilled label plate
const label = (text, sub) => canvasTexture(512, 128, (g, w, h) => {
  g.fillStyle = '#c9ccd0'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#2a2c30'; g.lineWidth = 6; g.strokeRect(8, 8, w - 16, h - 16);
  g.fillStyle = '#1d1f23'; g.textAlign = 'center';
  g.font = 'bold 54px "DIN Alternate", "Arial Narrow", Arial, sans-serif'; g.fillText(text, w / 2, 70);
  g.font = 'bold 22px "DIN Alternate", "Arial Narrow", Arial, sans-serif'; g.fillText(sub, w / 2, 104);
  for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(90,80,60,${Math.random() * 0.18})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
});

export function createShutter(scene, level, { materials = {} } = {}) {
  const root = new THREE.Group();
  root.name = 'shutter';
  const def = level.shutter, host = def && level.hosts.find((h) => h.id === def.host);
  const owned = [];
  const own = (x) => (owned.push(x), x);
  if (!host) return { root, ready: Promise.resolve(), update() {}, dispose() {} };
  scene.add(root);

  // host frame: x = right, y = up, z = out of the panel
  const r = new THREE.Vector3(...host.right), u = new THREE.Vector3(...host.up), n = new THREE.Vector3(...host.normal);
  root.matrixAutoUpdate = false;
  root.matrix.makeBasis(r, u, n).setPosition(...host.center);
  const W = host.width, H = host.height, floor = -H / 2;

  const metal = own(materials.machine?.clone() ?? new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.8 }));
  metal.name = 'shutterFrame';
  metal.color.set(0x9aa1a9); metal.metalness = 0.55; metal.roughness = 0.6;
  const leafMat = own(materials.machine?.clone() ?? new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.7 }));
  leafMat.name = 'shutterLeaf';
  leafMat.color.set(0xd2d7dc); leafMat.metalness = 0.35; leafMat.roughness = 0.55;
  const dark = own(new THREE.MeshStandardMaterial({ name: 'shutterDark', color: 0x1b1d21, roughness: 0.6, metalness: 0.6 }));
  const hz = own(hazard());
  if (hz) { hz.wrapS = hz.wrapT = THREE.RepeatWrapping; }
  const stripe = own(new THREE.MeshStandardMaterial({ name: 'shutterHazard', map: hz, color: hz ? 0xffffff : 0xd8a020, roughness: 0.7, metalness: 0.15 }));
  const plateTex = own(label(`LINK PANEL ${host.id}`, 'SHUTTER · OPENS WITH CELL ON PAD'));
  const plate = own(new THREE.MeshStandardMaterial({ name: 'shutterLabel', map: plateTex, color: plateTex ? 0xffffff : 0xc9ccd0, roughness: 0.8 }));
  const lamp = own(new THREE.MeshStandardMaterial({ name: 'shutterLamp', color: 0x111111, emissive: LOCKED.clone(), emissiveIntensity: 2.4 }));

  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const mesh = (geos, mat, name, tile = 1) => {
    const g = own(boxUV(mergeGeometries(geos.map((x) => x.index ? x.toNonIndexed() : x)), tile));
    geos.forEach((x) => x.dispose());
    const m = new THREE.Mesh(g, mat);
    m.name = name; m.castShadow = m.receiveShadow = true;
    return m;
  };

  // ---- fixed: jambs, a deep header, rails the leaves run on, sill, lamp, label, hazard band
  const travel = W / 2 + 0.12, hy = H / 2 + 0.3;
  const frame = [
    box(0.2, H + 0.6, 0.05, -W / 2 - 0.1, 0.3, 0.025), box(0.2, H + 0.6, 0.05, W / 2 + 0.1, 0.3, 0.025), // jambs, flush
    box(W + 2 * travel + 0.5, 0.5, 0.3, 0, hy + 0.05, 0.15), // header
    box(W + 2 * travel + 0.3, 0.06, 0.08, 0, H / 2 + 0.07, 0.11), // top rail
    box(W + 2 * travel + 0.3, 0.05, 0.07, 0, floor + 0.025, 0.105), // sill rail
  ];
  for (const s of [-1, 1]) for (const y of [floor + 0.12, H / 2 - 0.1]) frame.push(box(0.07, 0.12, 0.06, s * (W / 2 + travel + 0.12), y, 0.15)); // end stops
  root.add(mesh(frame, metal, 'shutter.frame', 3));
  const darks = [box(W + 2 * travel + 0.5, 0.04, 0.26, 0, hy - 0.21, 0.15)]; // shadow line under the header
  for (let i = 0; i < 9; i++) darks.push(new THREE.CylinderGeometry(0.018, 0.018, 0.02, 10).rotateX(Math.PI / 2).translate(-((W + 2 * travel) / 2) + 0.1 + i * ((W + 2 * travel - 0.2) / 8), hy + 0.24, 0.305)); // header bolts
  root.add(mesh(darks, dark, 'shutter.trim'));
  const band = new THREE.Mesh(own(new THREE.PlaneGeometry(W + 2 * travel + 0.5, 0.14)), stripe);
  band.position.set(0, hy - 0.12, 0.302);
  if (hz) { hz.repeat.set((W + 2 * travel + 0.5) / 0.55, 1); }
  const tag = new THREE.Mesh(own(new THREE.PlaneGeometry(1.3, 0.32)), plate);
  tag.position.set(-0.35, hy + 0.08, 0.302);
  const lampBar = new THREE.Mesh(own(new THREE.BoxGeometry(0.6, 0.07, 0.03)), lamp);
  lampBar.position.set(0.85, hy + 0.08, 0.31);
  const lampHood = new THREE.Mesh(own(new THREE.BoxGeometry(0.68, 0.025, 0.07)), dark);
  lampHood.position.set(0.85, hy + 0.13, 0.32);
  root.add(band, tag, lampBar, lampHood);

  // ---- leaves: a plated slab with horizontal ribs, corner bolts, hazard chevrons on the meeting edge
  const lw = W / 2 + 0.06, lh = H + 0.06, ly = floor + lh / 2 + 0.005;
  const leaves = [-1, 1].map((s) => {
    const g = new THREE.Group();
    g.name = `shutter.leaf.${s < 0 ? 'left' : 'right'}`;
    const cx = (s * lw) / 2;
    const body = [new RoundedBoxGeometry(lw, lh, 0.1, 2, 0.018).translate(cx, ly, 0.11)];
    for (let i = 1; i <= 5; i++) body.push(new RoundedBoxGeometry(lw - 0.22, 0.07, 0.03, 1, 0.01).translate(cx + s * 0.04, floor + (i * lh) / 6, 0.172));
    g.add(mesh(body, leafMat, `${g.name}.body`, 3));
    const bolts = [];
    for (const bx of [cx - lw / 2 + 0.07, cx + lw / 2 - 0.07]) for (const by of [floor + 0.08, floor + lh - 0.08]) bolts.push(new THREE.CylinderGeometry(0.022, 0.026, 0.025, 8).rotateX(Math.PI / 2).translate(bx, by, 0.17));
    bolts.push(box(0.03, lh - 0.1, 0.02, s * 0.215, ly, 0.17)); // dark seam beside the chevrons
    g.add(mesh(bolts, dark, `${g.name}.trim`));
    const chev = new THREE.Mesh(own(new THREE.PlaneGeometry(0.2, lh - 0.1)), stripe);
    chev.position.set(s * 0.1, ly, 0.1615);
    chev.rotation.z = Math.PI / 2;
    chev.scale.set((lh - 0.1) / 0.2, 0.2 / (lh - 0.1), 1);
    g.add(chev);
    g.userData.side = s;
    root.add(g);
    return g;
  });
  // the meeting edges glow faintly with the lamp colour while locked
  const seamGlow = new THREE.Mesh(own(new THREE.BoxGeometry(0.012, lh - 0.2, 0.01)), lamp);
  seamGlow.position.set(0, ly, 0.17);
  root.add(seamGlow);

  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const hid = def.hiddenFrom, inBox = (p) => p.every((x, k) => x >= hid.min[k] && x <= hid.max[k]);
  function update(state) {
    root.visible = !(hid && state?.eye && inBox(state.eye.position));
    const f = state?.shutterFraction ?? 0;
    const unlock = smooth(0, 0.12, f), slide = smooth(0.12, 1, f);
    for (const g of leaves) g.position.set(g.userData.side * slide * travel, 0, 0.015 * unlock * (1 - slide));
    lamp.emissive.copy(f <= 0 ? LOCKED : f >= 1 ? OPEN : MOVING);
    seamGlow.visible = slide < 0.02;
  }
  update({ shutterFraction: 0 });
  root.updateMatrixWorld(true);

  return {
    root, ready: Promise.resolve(), update,
    dispose() { scene.remove(root); for (const x of owned) x?.dispose?.(); },
  };
}
