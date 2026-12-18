import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { boxUV } from './index.js';

// B's hinged slab and the arm that swings it (level.swing, Breach). The slab is white (host) on
// both faces in a steel frame, hung on a hinge drum in the corner of the west wall and the block.
// A corner-mounted arm drives it: a motor housing coaxial with the hinge (so the arm turns
// rigidly with the slab), an upper link out to an elbow, a forearm down to a gripper clamped on the
// slab's top edge, a hose loop and a status ring (white at rest, amber swinging, green swung).
// State is the sim's snapshot.swingFraction (0 at rest on the block .. 1 on the west wall).
// Emissive materials only: no lights.
// createSwing(scene, level, { materials, low }) → { root, ready, update(state), dispose }

const REST = new THREE.Color(0xdfe8ee), MOVING = new THREE.Color(0xffb02e), SWUNG = new THREE.Color(0x3dffa2);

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
const hazard = () => canvasTexture(256, 64, (g, w, h) => {
  g.fillStyle = '#16171a'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#e8a71c';
  for (let x = -h; x < w + h; x += 48) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 24, h); g.lineTo(x + 24 + h, 0); g.lineTo(x + h, 0); g.fill(); }
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '20,20,22' : '120,110,90'},${0.15 + Math.random() * 0.3})`;
    g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 5, 1 + Math.random() * 2);
  }
});
const tagTexture = (parking) => canvasTexture(512, 192, (g, w, h) => {
  g.fillStyle = '#e9e6dc'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#1d1f23';
  g.fillRect(0, 0, 150, h);
  g.fillStyle = '#e9e6dc'; g.textAlign = 'center';
  g.font = 'bold 120px "DIN Alternate", "Arial Narrow", Arial, sans-serif'; g.fillText(parking ? 'F' : 'B', 75, 140);
  g.fillStyle = '#1d1f23'; g.textAlign = 'left';
  g.font = 'bold 44px "DIN Alternate", "Arial Narrow", Arial, sans-serif'; g.fillText(parking ? 'SWING ARM S3' : 'SWING ARM S2', 175, 78);
  g.font = 'bold 26px "DIN Alternate", "Arial Narrow", Arial, sans-serif'; g.fillText(parking ? 'BEAM INTERLOCK' : 'TURNS LINK PANEL B', 175, 122);
  g.fillText(parking ? 'POWER ON → PARK' : 'CELL ON PAD → RECEIVER', 175, 156);
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(90,80,60,${Math.random() * 0.2})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
});

export function createSwing(scene, level, { materials = {}, low = false } = {}) {
  const root = new THREE.Group();
  root.name = 'swing';
  const def = level.swing, rest = def && level.hosts.find((h) => h.id === def.hosts[0]);
  const owned = [];
  const own = (x) => (owned.push(x), x);
  if (!rest) return { root, ready: Promise.resolve(), update() {}, dispose() {} };
  scene.add(root);

  // ---- materials
  const tinted = (base, name, color, metalness, roughness, tile) => {
    const m = own(base?.clone() ?? new THREE.MeshStandardMaterial());
    Object.assign(m, { name, metalness, roughness });
    m.color.set(color);
    m.userData.tile = tile;
    return m;
  };
  const steel = tinted(materials.machine, 'swingSteel', 0x9aa1a9, 0.6, 0.5, 3);
  // the arm's enamel: glossy safety orange under a clear coat
  const paint = own(new THREE.MeshPhysicalMaterial({ name: 'swingPaint', color: 0xe2701a, roughness: 0.38, metalness: 0.05, clearcoat: 0.9, clearcoatRoughness: 0.18 }));
  const white = materials.host ?? own(new THREE.MeshStandardMaterial({ name: 'swingHost', color: 0xfafaf8, roughness: 1 }));
  const dark = own(new THREE.MeshStandardMaterial({ name: 'swingDark', color: 0x1b1d21, roughness: 0.55, metalness: 0.6 }));
  const rubber = own(new THREE.MeshStandardMaterial({ name: 'swingHose', color: 0x101114, roughness: 0.85 }));
  const hz = own(hazard());
  if (hz) hz.wrapS = hz.wrapT = THREE.RepeatWrapping;
  const stripe = own(new THREE.MeshStandardMaterial({ name: 'swingHazard', map: hz, color: hz ? 0xffffff : 0xd8a020, roughness: 0.7, metalness: 0.15 }));
  const tagTex = own(tagTexture(def.needsPower));
  const tagMat = own(new THREE.MeshStandardMaterial({ name: 'swingTag', map: tagTex, color: tagTex ? 0xffffff : 0xe9e6dc, roughness: 0.75 }));
  const lamp = own(new THREE.MeshStandardMaterial({ name: 'swingLamp', color: 0x111111, emissive: REST.clone(), emissiveIntensity: 1.8 }));

  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const rbox = (w, h, d, r, x, y, z) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2) * 0.999).translate(x, y, z);
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const cyl = (r0, r1, h, n, x, y, z) => new THREE.CylinderGeometry(r0, r1, h, low ? Math.max(8, n >> 1) : n).translate(x, y, z);
  const between = (a, b, r, n = 12) => { // a rod from a to b
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
    return new THREE.CylinderGeometry(r, r, d.length(), n).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate(...A.clone().add(B).multiplyScalar(0.5).toArray());
  };
  const mesh = (geos, mat, name) => {
    const g = own(mergeGeometries(geos.map((x) => (x.index ? x.toNonIndexed() : x))));
    geos.forEach((x) => x.dispose());
    if (mat.userData.tile) boxUV(g, mat.userData.tile);
    const m = new THREE.Mesh(g, mat);
    m.name = name; m.castShadow = m.receiveShadow = true;
    return m;
  };

  // ---- frames. root: the hinge axis (x, z) at the slab's mid height. leaf: turns with the slab;
  // in its own frame the slab runs along +x from the hinge, faces at z = ±t/2 (-z: the rest face).
  const [hx, hz0] = def.hinge, t = def.t, [y0, y1] = def.y, H = y1 - y0, L = rest.width, ym = (y0 + y1) / 2;
  root.position.set(hx, ym, hz0);
  const leaf = new THREE.Group();
  leaf.name = 'swing.leaf';
  root.add(leaf);
  const a0 = t / 2, a1 = a0 + L, ac = (a0 + a1) / 2; // slab along x

  // slab: white host faces on both sides, a steel frame round three edges, knuckles on the hinge side
  const faces = [box(L, H, 0.004, ac, 0, -t / 2 + 0.002), box(L, H, 0.004, ac, 0, t / 2 - 0.002)];
  leaf.add(mesh(faces, white, 'swing.faces'));
  const frame = [
    rbox(L + 0.05, 0.08, t + 0.03, 0.015, ac, H / 2 + 0.03, 0), rbox(L + 0.05, 0.08, t + 0.03, 0.015, ac, -H / 2 - 0.03, 0), // top, bottom rails
    rbox(0.08, H + 0.14, t + 0.03, 0.015, a1 + 0.03, 0, 0), // free edge
    box(L - 0.02, H - 0.02, t - 0.012, ac, 0, 0), // core
  ];
  for (let i = 0; i < 4; i++) frame.push(cyl(0.07, 0.07, 0.34, 20, 0, -H / 2 + 0.3 + (i * (H - 0.6)) / 3, 0)); // knuckles
  for (let i = 0; i < 4; i++) frame.push(box(0.14, 0.18, t - 0.02, 0.07, -H / 2 + 0.3 + (i * (H - 0.6)) / 3, 0)); // knuckle straps
  leaf.add(mesh(frame, steel, 'swing.frame'));
  const bolts = [];
  for (const s of [-1, 1]) for (let i = 0; i < 7; i++) for (const ry of [H / 2 + 0.03, -H / 2 - 0.03])
    bolts.push(new THREE.CylinderGeometry(0.014, 0.016, 0.02, 8).rotateX(Math.PI / 2).translate(a0 + 0.15 + (i * (L - 0.3)) / 6, ry, s * (t / 2 + 0.024)));
  leaf.add(mesh(bolts, dark, 'swing.bolts'));
  // hazard flash down the free edge, both faces
  for (const s of [-1, 1]) {
    const edge = new THREE.Mesh(own(new THREE.PlaneGeometry(H + 0.1, 0.07)), stripe);
    edge.rotation.set(0, s < 0 ? Math.PI : 0, Math.PI / 2);
    edge.position.set(a1 + 0.03, 0, s * (t / 2 + 0.017));
    leaf.add(edge);
  }
  if (hz) hz.repeat.set((H + 0.1) / 0.3, 1);

  // hinge drum (fixed): a steel post the knuckles turn on, capped top and bottom
  const drum = [cyl(0.045, 0.045, H + 0.5, 16, 0, 0, 0), cyl(0.11, 0.11, 0.08, 24, 0, -H / 2 - 0.3, 0)];
  root.add(mesh(drum, steel, 'swing.drum'));
  root.add(mesh([cyl(0.12, 0.12, 0.03, 24, 0, -H / 2 - 0.355, 0)], dark, 'swing.drumCap'));

  // ---- the arm. Base (fixed): a corner bracket bolted to both walls above the slab, the J1
  // stator hung under its deck on the hinge axis. The rest turns with the slab: rotor, shoulder
  // (J2), a boxed upper link out over the slab, elbow (J3) with a hydraulic ram across it, a
  // forearm down to the wrist and a gripper whose fingers clamp the slab's top rail.
  const top = H / 2 + 0.15; // just above the slab's top rail
  const plate = 0.08, deckY = top + 1.8;
  const base = [
    rbox(0.86, 1.5, plate, 0.025, 0.36, top + 1.1, t / 2 - plate / 2), // on the block face (root z +t/2)
    rbox(plate, 1.5, 0.86, 0.025, -t / 2 + plate / 2, top + 1.1, -0.36), // on the west wall (root x -t/2)
    rbox(0.86, 0.14, 0.86, 0.03, 0.36, deckY, -0.36), // deck
  ];
  base.push(rbox(0.1, 0.9, 0.1, 0.02, 0.7, top + 1.3, -0.02), rbox(0.1, 0.9, 0.1, 0.02, -0.02, top + 1.3, -0.7)); // gussets at the plates' outer edges
  root.add(mesh(base, steel, 'swing.base'));
  const baseDark = [];
  for (const y of [top + 0.5, top + 1.7]) for (const k of [0.12, 0.6]) {
    baseDark.push(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 8).rotateX(Math.PI / 2).translate(k, y, -0.005));
    baseDark.push(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 8).rotateZ(Math.PI / 2).translate(0.005, y, -k));
  }
  root.add(mesh(baseDark, dark, 'swing.baseBolts'));
  const lathe = (pts, mat, name) => mesh([new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), low ? 24 : 48)], mat, name);
  root.add(lathe([[0.001, deckY - 0.07], [0.4, deckY - 0.07], [0.42, deckY - 0.12], [0.42, deckY - 0.42], [0.38, deckY - 0.48], [0.001, deckY - 0.48]], paint, 'swing.j1'));
  root.add(mesh([cyl(0.425, 0.425, 0.035, 48, 0, deckY - 0.2, 0), cyl(0.425, 0.425, 0.035, 48, 0, deckY - 0.32, 0)], dark, 'swing.j1bands'));
  const ring = new THREE.Mesh(own(new THREE.TorusGeometry(0.38, 0.022, 8, low ? 24 : 48).rotateX(Math.PI / 2).translate(0, deckY - 0.5, 0)), lamp);
  ring.name = 'swing.status';
  root.add(ring);

  const arm = new THREE.Group();
  arm.name = 'swing.arm';
  leaf.add(arm);
  const j2 = [0.5, deckY - 0.72, 0], elbow = [ac + 0.12, deckY - 0.95, 0], wrist = [ac + 0.12, top + 0.3, 0];
  const beam = (a, b, w, d, r = 0.05) => { // a boxed link from a to b in the leaf's x-y plane
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    return rbox(len, w, d, r, 0, 0, 0).rotateZ(Math.atan2(dy, dx)).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0);
  };
  const shell = [
    rbox(0.62, 0.34, 0.5, 0.08, 0.22, deckY - 0.68, 0), // shoulder housing on the rotor
    beam(j2, elbow, 0.3, 0.26, 0.07), // upper link
    beam(elbow, wrist, 0.24, 0.2, 0.06), // forearm
    rbox(0.5, 0.12, 0.42, 0.03, wrist[0], wrist[1] - 0.14, 0), // gripper palm
  ];
  arm.add(mesh(shell, paint, 'swing.shell'));
  const joint = (r, len, p, n = 32) => cyl(r, r, len, n, 0, 0, 0).rotateX(Math.PI / 2).translate(...p); // axis along z
  const mech = [
    cyl(0.36, 0.36, 0.16, 48, 0, deckY - 0.6, 0), // rotor
    joint(0.22, 0.5, j2), joint(0.2, 0.42, elbow), joint(0.12, 0.32, wrist),
  ];
  for (const s of [-1, 1]) mech.push(rbox(0.36, 0.44, 0.05, 0.012, wrist[0], top - 0.08, s * (t / 2 + 0.05))); // fingers either side of the rail
  arm.add(mesh(mech, steel, 'swing.mech'));
  const trim = [];
  for (const [p, r] of [[j2, 0.16], [elbow, 0.15], [wrist, 0.08]]) for (const s of [-1, 1]) trim.push(joint(r, 0.02, [p[0], p[1], p[2] + s * (r === 0.16 ? 0.26 : r === 0.15 ? 0.22 : 0.17)]));
  for (const s of [-1, 1]) for (const [dx, dy] of [[-0.1, -0.12], [0.1, -0.12], [-0.1, 0.06], [0.1, 0.06]]) trim.push(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 8).rotateX(Math.PI / 2).translate(wrist[0] + dx, top - 0.08 + dy, s * (t / 2 + 0.08)));
  // hydraulic ram across the elbow: barrel on the upper link, rod into the forearm
  const ramA = [j2[0] + 0.45, j2[1] - 0.2, 0.17], ramB = [elbow[0] - 0.08, elbow[1] - 0.55, 0.13];
  const mid = ramA.map((v, k) => v + (ramB[k] - v) * 0.55);
  trim.push(between(ramA, mid, 0.06, 16), joint(0.05, 0.08, ramA), joint(0.04, 0.08, ramB));
  arm.add(mesh(trim, dark, 'swing.trim'));
  arm.add(mesh([between(mid, ramB, 0.028, 12)], steel, 'swing.ramRod'));
  // rubber boots over J2 and the elbow, and two hose runs looping past the joints
  const boots = [joint(0.235, 0.12, j2), joint(0.215, 0.1, elbow)];
  const hoseA = new THREE.CatmullRomCurve3([[0.35, deckY - 0.88, -0.2], [0.9, deckY - 1.05, -0.2], [elbow[0] - 0.3, elbow[1] - 0.22, -0.19], [elbow[0] + 0.2, elbow[1] - 0.3, -0.16], [wrist[0] + 0.16, wrist[1] + 0.1, -0.12]].map((p) => new THREE.Vector3(...p)));
  const hoseB = new THREE.CatmullRomCurve3([[0.35, deckY - 0.88, 0.2], [0.85, deckY - 1.12, 0.2], [elbow[0] - 0.3, elbow[1] - 0.26, 0.2], [elbow[0] + 0.22, elbow[1] - 0.36, 0.17], [wrist[0] + 0.16, wrist[1] + 0.12, 0.12]].map((p) => new THREE.Vector3(...p)));
  boots.push(new THREE.TubeGeometry(hoseA, low ? 16 : 48, 0.026, 8), new THREE.TubeGeometry(hoseB, low ? 16 : 48, 0.022, 8));
  arm.add(mesh(boots, rubber, 'swing.rubber'));
  // tag on the upper link's flank, rest-face side (and again on the other)
  for (const s of [-1, 1]) {
    const tag = new THREE.Mesh(own(new THREE.PlaneGeometry(0.66, 0.25)), tagMat);
    const k = 0.45, at = j2.map((v, i) => v + (elbow[i] - v) * k);
    tag.position.set(at[0], at[1], s * 0.132);
    tag.rotation.set(0, s < 0 ? Math.PI : 0, s * Math.atan2(elbow[1] - j2[1], elbow[0] - j2[0]));
    arm.add(tag);
  }

  const hid = def.hiddenFrom, inBox = (p) => p.every((x, k) => x >= hid.min[k] && x <= hid.max[k]);
  let shown = -1;
  function update(state) {
    root.visible = !(hid && state?.eye && inBox(state.eye.position));
    const f = state?.swingFraction ?? 0;
    leaf.rotation.y = (Math.PI / 2) * smooth(0, 1, f);
    const k = f <= 0 ? 0 : f >= 1 ? 2 : 1;
    if (k !== shown) { shown = k; lamp.emissive.copy(k === 0 ? REST : k === 1 ? MOVING : SWUNG); lamp.emissiveIntensity = k === 0 ? 1.2 : 2.4; }
  }
  update({ swingFraction: 0 });

  return {
    root, ready: Promise.resolve(), update,
    dispose() { scene.remove(root); for (const x of owned) x?.dispose?.(); },
  };
}
