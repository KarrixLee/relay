import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Launch pads (level.launchers, Breach: one on the landing that throws you back over the pit).
// The dish sits flush over a well; under it an orange two-link arm and a heavy coil spring set it.
// A launch punches the dish up and tipped toward the throw, then the spring rings it back down.
// The dish is a mag-launch face: steel rim, a radial hazard ring, three coil rings that ripple outward
// at rest, four coil heads on the rim, a lens at the core, chevrons on the floor sweeping toward
// where it throws, and a faint lift column. A 'launch' event fires a single flare (rings, core,
// column), so it can never flash faster than once a launch. Reduced motion: no ripple, no sweep,
// no idle column. Emissive materials only: no lights. At rest everything on the deck stays under 5 cm (walkable air).
// createLaunchPads(scene, level, { materials, low }) → { root, ready, update(state, frame), dispose }

const COIL = new THREE.Color(0x9fe8ff), CHEVRON = new THREE.Color(0xffb02e);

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
// the dish face seen from above (planar UVs on a disc): radial hazard wedges in an outer band,
// a dark knurled plate inside, worn
const dishFace = () => canvasTexture(512, 512, (g, w) => {
  const c = w / 2, R = c, band0 = R * 0.8, band1 = R * 0.93;
  g.fillStyle = '#17191c'; g.fillRect(0, 0, w, w);
  for (let i = 0; i < 40; i++) {
    const a0 = (i / 40) * Math.PI * 2, a1 = a0 + Math.PI / 40;
    g.fillStyle = i % 2 ? '#e8a71c' : '#121314';
    g.beginPath(); g.arc(c, c, band1, a0, a1); g.arc(c, c, band0, a1, a0, true); g.closePath(); g.fill();
  }
  g.strokeStyle = 'rgba(255,255,255,0.05)';
  for (let x = -w; x < w * 2; x += 9) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + w, w); g.stroke(); g.beginPath(); g.moveTo(x, w); g.lineTo(x + w, 0); g.stroke(); }
  g.fillStyle = '#17191c'; g.beginPath(); g.arc(c, c, band0 - 2, 0, Math.PI * 2); g.globalAlpha = 0.55; g.fill(); g.globalAlpha = 1;
  for (let i = 0; i < 900; i++) { // scuffs and boot wear, heaviest on the band
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * R;
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '160,150,120'},${0.08 + Math.random() * 0.2})`;
    g.fillRect(c + Math.cos(a) * r, c + Math.sin(a) * r, 1 + Math.random() * 4, 1 + Math.random() * 2);
  }
});
const plateTexture = () => canvasTexture(512, 160, (g, w, h) => {
  g.fillStyle = '#d9d6cc'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#1d1f23'; g.lineWidth = 6; g.strokeRect(8, 8, w - 16, h - 16);
  g.fillStyle = '#1d1f23'; g.textAlign = 'center';
  g.font = 'bold 56px "DIN Alternate", "Arial Narrow", Arial, sans-serif'; g.fillText('LAUNCH  \u25b2', w / 2, 76);
  g.font = 'bold 26px "DIN Alternate", "Arial Narrow", Arial, sans-serif'; g.fillText('ONE WAY \u00b7 BACK TO DECK 02', w / 2, 122);
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(80,70,50,${Math.random() * 0.2})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
});
// lift column: bright at the dish, fading up, with soft vertical streaks
const columnTexture = () => canvasTexture(64, 256, (g, w, h) => {
  const grad = g.createLinearGradient(0, h, 0, 0);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.35, 'rgba(255,255,255,0.35)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 18; i++) { g.fillStyle = `rgba(0,0,0,${0.2 + Math.random() * 0.4})`; g.fillRect(Math.random() * w, 0, 1 + Math.random() * 3, h); }
});

export function createLaunchPads(scene, level, { materials = {}, low = false } = {}) {
  const root = new THREE.Group();
  root.name = 'launchPads';
  const defs = level.launchers ?? [];
  const owned = [];
  const own = (x) => (owned.push(x), x);
  if (!defs.length) return { root, ready: Promise.resolve(), update() {}, dispose() {} };
  scene.add(root);
  const calm = low || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const seg = low ? 32 : 64;

  const steel = own(materials.machine?.clone() ?? new THREE.MeshStandardMaterial());
  Object.assign(steel, { name: 'launchSteel', metalness: 0.6, roughness: 0.45 });
  steel.color.set(0xa3aab2);
  const paint = own(new THREE.MeshPhysicalMaterial({ name: 'launchPaint', color: 0xe2701a, roughness: 0.38, metalness: 0.05, clearcoat: 0.9, clearcoatRoughness: 0.18 })); // the arm's enamel (as the swing arm's)
  const dark = own(new THREE.MeshStandardMaterial({ name: 'launchDark', color: 0x1b1d21, roughness: 0.55, metalness: 0.6 }));
  const faceTex = own(dishFace());
  const face = own(new THREE.MeshStandardMaterial({ name: 'launchFace', map: faceTex, color: faceTex ? 0xffffff : 0x202226, roughness: 0.7, metalness: 0.3,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const plateTex = own(plateTexture());
  const plateMat = own(new THREE.MeshStandardMaterial({ name: 'launchPlate', map: plateTex, color: plateTex ? 0xffffff : 0xd9d6cc, roughness: 0.8,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const glow = (name, color) => own(new THREE.MeshStandardMaterial({ name, color: 0x0b0c0e, emissive: color.clone(), emissiveIntensity: 1, roughness: 0.3 }));
  const colTex = own(columnTexture());
  const merged = (geos, mat, name) => {
    const g = own(mergeGeometries(geos.map((x) => (x.index ? x.toNonIndexed() : x))));
    geos.forEach((x) => x.dispose());
    const m = new THREE.Mesh(g, mat);
    m.name = name; m.receiveShadow = true;
    return m;
  };

  // a link from a to b: unit-length geometry along +y, stretched and turned each frame
  const linkMesh = (w, d, mat) => {
    const m = new THREE.Mesh(own(new THREE.BoxGeometry(w, 1, d).translate(0, 0.5, 0)), mat);
    m.castShadow = true;
    return m;
  };
  const UP = new THREE.Vector3(0, 1, 0), va = new THREE.Vector3(), vb = new THREE.Vector3();
  const wristAt = new THREE.Vector3(), kneeAt = new THREE.Vector3(), ramEnd = new THREE.Vector3();
  const setLink = (m, a, b) => {
    vb.subVectors(b, a); const len = vb.length();
    m.position.copy(a); m.scale.set(1, len, 1); m.quaternion.setFromUnitVectors(UP, vb.divideScalar(len));
  };
  const jointGeo = (r, len) => own(new THREE.CylinderGeometry(r, r, len, 24).rotateZ(Math.PI / 2)); // axis along x

  const pads = defs.map((def) => {
    const g = new THREE.Group();
    g.name = `launch.${def.id}`;
    g.position.fromArray(def.position);
    root.add(g);
    const R = def.radius + 0.2; // the dish runs a little past the trigger radius
    const [HW, D] = def.well ?? [R + 0.2, 1.1];
    const dir = new THREE.Vector2(def.target[0] - def.position[0], def.target[2] - def.position[2]).normalize();
    const heading = Math.atan2(dir.x, dir.y); // rotation about y taking +z to the throw direction
    // rig: everything that faces the throw (+z local = toward the target)
    const rig = new THREE.Group();
    rig.rotation.y = heading;
    g.add(rig);

    // ---- the well: collar flush on the deck, a lit band and a bolted base plate down in it ----
    const collar = [];
    for (const s of [-1, 1]) {
      collar.push(new THREE.BoxGeometry(2 * HW + 0.24, 0.012, 0.12).translate(0, 0.006, s * (HW + 0.06)));
      collar.push(new THREE.BoxGeometry(0.12, 0.012, 2 * HW).translate(s * (HW + 0.06), 0.006, 0));
    }
    g.add(merged(collar, steel, 'launch.collar'));
    const band = [];
    for (const s of [-1, 1]) {
      band.push(new THREE.BoxGeometry(2 * HW - 0.04, 0.03, 0.01).translate(0, -0.32, s * (HW - 0.006)));
      band.push(new THREE.BoxGeometry(0.01, 0.03, 2 * HW - 0.04).translate(s * (HW - 0.006), -0.32, 0));
    }
    const bandMat = glow('launchWell', COIL);
    g.add(merged(band, bandMat, 'launch.wellBand'));
    // liner: steel walls with vertical ribs, and a floor, so the well reads as machinery
    const liner = [new THREE.BoxGeometry(2 * HW, 0.02, 2 * HW).translate(0, -D + 0.01, 0)];
    for (const s of [-1, 1]) {
      liner.push(new THREE.BoxGeometry(2 * HW, D, 0.08).translate(0, -D / 2, s * (HW - 0.04)), new THREE.BoxGeometry(0.08, D, 2 * HW).translate(s * (HW - 0.04), -D / 2, 0)); // 8 cm: over the hull's cut dressing
      for (const k of [-0.6, 0, 0.6]) liner.push(new THREE.BoxGeometry(0.06, D - 0.05, 0.05).translate(k * HW, -D / 2, s * (HW - 0.1)), new THREE.BoxGeometry(0.05, D - 0.05, 0.06).translate(s * (HW - 0.1), -D / 2, k * HW));
    }
    g.add(merged(liner, steel, 'launch.liner'));
    g.add(merged([new THREE.BoxGeometry(1.3, 0.06, 1.5).translate(0, -D + 0.05, -0.15)], dark, 'launch.basePlate'));

    // ---- the dish (moves): face, rim, coil heads, coil rings, lens, and a dark body under it ----
    const dish = new THREE.Group();
    dish.name = 'launch.dish';
    rig.add(dish);
    const disc = new THREE.Mesh(own(new THREE.CircleGeometry(R, seg).rotateX(-Math.PI / 2).translate(0, 0.004, 0)), face);
    disc.name = 'launch.face'; disc.receiveShadow = true;
    dish.add(disc);
    const lip = new THREE.LatheGeometry([[R - 0.02, 0.004], [R + 0.02, 0.03], [R + 0.07, 0.04], [R + 0.12, 0.03], [R + 0.15, 0.002], [R + 0.15, -0.12], [0.001, -0.12]].map(([r, y]) => new THREE.Vector2(r, y)), seg);
    const ribs = [];
    for (let i = 0; i < 8; i++) ribs.push(new THREE.BoxGeometry(0.035, 0.014, 0.42).translate(0, 0.01, 0.42).rotateY((i / 8) * Math.PI * 2 + Math.PI / 8));
    dish.add(merged([lip, ...ribs], steel, 'launch.rim'));
    const heads = [], tips = [], screws = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4, x = Math.sin(a) * (R + 0.06), z = Math.cos(a) * (R + 0.06);
      heads.push(new THREE.CylinderGeometry(0.075, 0.09, 0.045, 16).translate(x, 0.0225, z));
      tips.push(new THREE.CylinderGeometry(0.04, 0.04, 0.006, 16).translate(x, 0.047, z));
    }
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; screws.push(new THREE.CylinderGeometry(0.012, 0.012, 0.006, 6).translate(Math.sin(a) * (R + 0.07), 0.041, Math.cos(a) * (R + 0.07))); }
    // under the dish: a cross of steel ribs and the wrist socket the arm drives
    const under = [new THREE.BoxGeometry(2 * R, 0.08, 0.14).translate(0, -0.16, 0), new THREE.BoxGeometry(0.14, 0.08, 2 * R).translate(0, -0.16, 0),
      new THREE.CylinderGeometry(0.2, 0.24, 0.1, 24).translate(0, -0.2, 0)];
    dish.add(merged([...heads, ...screws, ...under], dark, 'launch.heads'));
    const tipMat = glow('launchTips', COIL);
    dish.add(merged(tips, tipMat, 'launch.tips'));
    const rings = [0.22, 0.42, 0.62].map((r, k) => {
      const mat = glow(`launchCoil${k}`, COIL);
      const ring = new THREE.Mesh(own(new THREE.TorusGeometry(r * (R / 0.95), 0.014, 6, seg).rotateX(Math.PI / 2).translate(0, 0.014, 0)), mat);
      ring.name = `launch.coil${k}`;
      dish.add(ring);
      return mat;
    });
    const lensMat = glow('launchLens', COIL);
    dish.add(new THREE.Mesh(own(new THREE.CylinderGeometry(0.11, 0.13, 0.02, 32).translate(0, 0.01, 0)), lensMat),
      new THREE.Mesh(own(new THREE.TorusGeometry(0.135, 0.012, 6, 32).rotateX(Math.PI / 2).translate(0, 0.016, 0)), steel));

    // ---- the spring: a heavy coil from the base plate to the dish's socket, stretched each frame ----
    const turns = 6, coil = new THREE.Curve();
    coil.getPoint = (u, out = new THREE.Vector3()) => out.set(Math.cos(u * turns * Math.PI * 2) * 0.3, u, Math.sin(u * turns * Math.PI * 2) * 0.3);
    const spring = new THREE.Mesh(own(new THREE.TubeGeometry(coil, low ? 120 : 240, 0.035, 8)), steel);
    spring.name = 'launch.spring'; spring.castShadow = true;
    rig.add(spring);

    // ---- the arm: orange enamel, two boxed links on a hub behind the spring, folding as it sets ----
    const base = new THREE.Vector3(0, -D + 0.28, -0.62);
    const hub = merged([new THREE.CylinderGeometry(0.2, 0.24, 0.22, 24).translate(0, -D + 0.11, -0.62), new THREE.BoxGeometry(0.5, 0.06, 0.5).translate(0, -D + 0.09, -0.62)], dark, 'launch.hub');
    rig.add(hub);
    const L1 = 0.8, L2 = 0.8;
    const upper = linkMesh(0.2, 0.22, paint), fore = linkMesh(0.16, 0.18, paint);
    upper.name = 'launch.armUpper'; fore.name = 'launch.armFore';
    const shoulder = new THREE.Mesh(jointGeo(0.16, 0.36), steel), knee = new THREE.Mesh(jointGeo(0.13, 0.3), steel), wrist = new THREE.Mesh(jointGeo(0.1, 0.26), steel);
    const ram = linkMesh(0.07, 0.07, dark), rod = linkMesh(0.035, 0.035, steel); // a damper from the hub to the knee
    shoulder.position.copy(base);
    rig.add(upper, fore, shoulder, knee, wrist, ram, rod);

    const pad = { def, rings, lensMat, tipMat, bandMat, chevs: null, colMat: null, column: null, flare: 0, since: Infinity, dish, spring, upper, fore, knee, wrist, ram, rod, base, L1, L2, D };

    // chevrons on the floor, from the well toward the throw
    pad.chevs = [0, 1, 2].map((k) => {
      const mat = glow(`launchChevron${k}`, CHEVRON);
      const shape = new THREE.Shape([[-0.22, 0], [0, -0.2], [0.22, 0], [0.22, 0.08], [0, -0.12], [-0.22, 0.08]].map(([x, y]) => new THREE.Vector2(x, y)));
      Object.assign(mat, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const m = new THREE.Mesh(own(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2).translate(0, 0.005, HW + 0.3 + k * 0.2)), mat);
      m.name = `launch.chevron${k}`;
      rig.add(m);
      return mat;
    });
    // label plate past the chevrons, read facing the pad (the way you arrive over the pit)
    const plate = new THREE.Mesh(own(new THREE.PlaneGeometry(0.9, 0.28).rotateX(-Math.PI / 2).translate(0, 0.004, HW + 0.95)), plateMat);
    plate.name = 'launch.plate';
    rig.add(plate);
    // lift column: an open additive tube over the dish
    pad.colMat = own(new THREE.MeshBasicMaterial({ name: 'launchColumn', map: colTex, color: COIL.clone(), transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    pad.column = new THREE.Mesh(own(new THREE.CylinderGeometry(R * 0.7, R * 0.82, 2.6, seg, 1, true).translate(0, 1.3, 0)), pad.colMat);
    pad.column.name = 'launch.column';
    pad.column.renderOrder = 2;
    g.add(pad.column);
    pose(pad, 0);
    return pad;
  });

  // The punch: out in 0.1 s, held 0.15 s, then the spring rings down (calm: eases down, no ring).
  function extension(s) {
    if (s < 0.1) return 1 - (1 - s / 0.1) ** 3;
    if (s < 0.25) return 1;
    const u = s - 0.25;
    return calm ? Math.max(0, 1 - u / 0.8) ** 2 : Math.max(-0.06, Math.exp(-u * 4.5) * Math.cos(u * 8));
  }
  function pose(p, e) {
    const lift = 0.55 * e, tilt = 0.32 * Math.max(0, e);
    p.dish.position.set(0, lift, 0);
    p.dish.rotation.x = tilt; // +x rotation dips the far (+z) edge: the face turns toward the throw
    wristAt.set(0, lift - 0.25, 0);
    // two-link IK in the y-z plane: the knee folds up and back (away from the throw)
    va.subVectors(wristAt, p.base); const d = Math.min(va.length(), p.L1 + p.L2 - 1e-3);
    const a = Math.acos((p.L1 * p.L1 + d * d - p.L2 * p.L2) / (2 * p.L1 * d)), base = Math.atan2(va.y, va.z);
    kneeAt.set(0, p.base.y + Math.sin(base + a) * p.L1, p.base.z + Math.cos(base + a) * p.L1);
    setLink(p.upper, p.base, kneeAt); setLink(p.fore, kneeAt, wristAt);
    p.knee.position.copy(kneeAt); p.wrist.position.copy(wristAt);
    const ramBase = vb.set(0, -p.D + 0.25, 0.4).clone();
    ramEnd.lerpVectors(ramBase, kneeAt, 0.55);
    setLink(p.ram, ramBase, ramEnd); setLink(p.rod, ramEnd, kneeAt);
    p.spring.position.set(0, -p.D + 0.06, 0);
    p.spring.scale.y = Math.max(0.2, lift - 0.25 - (-p.D + 0.06));
  }

  let t = 0;
  function update(state, frame) {
    const dt = Math.min(Math.max(frame?.dt || 0, 0), 0.1);
    t += dt;
    for (const e of frame?.events ?? []) if (e.kind === 'launch') { const p = pads.find((x) => x.def.id === e.sourceId); if (p) { p.flare = 1; p.since = 0; } }
    for (const p of pads) {
      p.since += dt;
      if (p.since < 3) pose(p, extension(p.since));
      p.flare = Math.max(0, p.flare - dt / 0.6);
      const f = p.flare * p.flare;
      // at rest: a slow ripple outward through the coils (1 cycle in 1.6 s), the chevrons in turn
      p.rings.forEach((m, k) => { m.emissiveIntensity = (calm ? 1.1 : 0.7 + 0.9 * Math.max(0, Math.sin((t / 1.6 - k / 3) * Math.PI * 2))) + 5 * f; });
      p.lensMat.emissiveIntensity = (calm ? 1.4 : 1.2 + 0.5 * Math.sin(t * Math.PI * 2 / 1.6)) + 6 * f;
      p.tipMat.emissiveIntensity = 1.4 + 3 * f;
      p.bandMat.emissiveIntensity = 0.9 + 2 * f;
      p.chevs.forEach((m, k) => { m.emissiveIntensity = calm ? 1.2 : 0.35 + 1.6 * Math.max(0, Math.cos((t / 1.2 - k / 3) * Math.PI * 2)) ** 3; });
      p.colMat.opacity = (calm ? 0 : 0.05 + 0.02 * Math.sin(t * 2.1)) + 0.4 * f;
      p.column.visible = p.colMat.opacity > 0.004;
      p.column.scale.y = 1 + 0.25 * p.flare;
    }
  }
  update(null, { dt: 0 });

  return {
    root, ready: Promise.resolve(), update,
    dispose() { scene.remove(root); for (const x of owned) x?.dispose?.(); },
  };
}
