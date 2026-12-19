import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { floorGlow } from '../fx/floorGlow.js';

// Launch pads (level.launchers, Breach: one on the landing that throws you back over the pit).
// The dish is four concentric steel tiers set flush in the deck: lens core, two coil rings and the
// outer hazard ring with its rim and coil heads. A launch pops them up one by one, core first, into
// a stepped cone (each tier's steel collar slides out of the deck), holds, then drops them back
// outer first, each settling with a small bounce. Coil rings ripple outward at rest; chevrons on
// the floor sweep toward the throw; a faint lift column stands over it. A launch lights each seam
// as its tier pops and holds it, then everything fades once: one flare per launch, never a strobe.
// Reduced motion: no ripple, no sweep, no idle column, no bounce. Emissive only: no lights.
// At rest everything on the deck stays under 5 cm (walkable air).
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

export function createLaunchPads(scene, level, { materials = {}, low = false, glow: bloom = false } = {}) {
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

  // a flat annulus of the dish face, its UVs planar over the whole dish so the texture lines up
  const faceRing = (r0, r1, R) => {
    const g = r0 > 0 ? new THREE.RingGeometry(r0, r1, seg, 1) : new THREE.CircleGeometry(r1, seg);
    const pos = g.attributes.position, uv = g.attributes.uv;
    for (let k = 0; k < pos.count; k++) uv.setXY(k, pos.getX(k) / (2 * R) + 0.5, pos.getY(k) / (2 * R) + 0.5);
    return own(g.rotateX(-Math.PI / 2));
  };
  const POP = [0.62, 0.46, 0.3, 0.14]; // how high each tier stands at full pop, core first

  const pads = defs.map((def) => {
    const g = new THREE.Group();
    g.name = `launch.${def.id}`;
    g.position.fromArray(def.position);
    root.add(g);
    const R = def.radius + 0.2; // the dish runs a little past the trigger radius
    const edge = R + 0.15; // outside the rim
    const dir = new THREE.Vector2(def.target[0] - def.position[0], def.target[2] - def.position[2]).normalize();
    const rig = new THREE.Group(); // +z local = toward the target
    rig.rotation.y = Math.atan2(dir.x, dir.y);
    g.add(rig);

    // ---- the tiers: [inner, outer] radius; each has its face, a steel collar down into the deck,
    // a bevel at its outer lip and a glowing seam at its inner edge ----
    const bounds = [[0, 0.2], [0.2, 0.45], [0.45, 0.7], [0.7, R]];
    const tiers = bounds.map(([r0, r1], k) => {
      const tier = new THREE.Group();
      tier.name = `launch.tier${k}`;
      rig.add(tier);
      const top = new THREE.Mesh(faceRing(r0, r1, R).translate(0, 0.004, 0), face);
      top.receiveShadow = true;
      tier.add(top);
      const collar = [new THREE.CylinderGeometry(r1, r1, POP[k] + 0.1, seg, 1, true).translate(0, -(POP[k] + 0.1) / 2, 0),
        new THREE.TorusGeometry(r1 - 0.012, 0.014, 6, seg).rotateX(Math.PI / 2).translate(0, 0.006, 0)];
      if (k === 3) { // outer tier: the rim lip, four coil heads, screws
        collar.push(new THREE.LatheGeometry([[R - 0.02, 0.004], [R + 0.02, 0.03], [R + 0.07, 0.04], [R + 0.12, 0.03], [R + 0.15, 0.002], [R + 0.15, -0.3]].map(([r, y]) => new THREE.Vector2(r, y)), seg));
      }
      const m = merged(collar, steel, `launch.collar${k}`);
      m.castShadow = true;
      tier.add(m);
      let seam = null;
      if (k > 0) { // the seam light where this tier meets the one inside it
        seam = glow(`launchSeam${k}`, COIL);
        tier.add(new THREE.Mesh(own(new THREE.TorusGeometry(r0 + 0.012, 0.014, 6, seg).rotateX(Math.PI / 2).translate(0, 0.012, 0)), seam));
      }
      return { group: tier, seam };
    });
    const heads = [], tips = [], screws = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4, x = Math.sin(a) * (R + 0.06), z = Math.cos(a) * (R + 0.06);
      heads.push(new THREE.CylinderGeometry(0.075, 0.09, 0.045, 16).translate(x, 0.0225, z));
      tips.push(new THREE.CylinderGeometry(0.04, 0.04, 0.006, 16).translate(x, 0.047, z));
    }
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; screws.push(new THREE.CylinderGeometry(0.012, 0.012, 0.006, 6).translate(Math.sin(a) * (R + 0.07), 0.041, Math.cos(a) * (R + 0.07))); }
    tiers[3].group.add(merged([...heads, ...screws], dark, 'launch.heads'));
    const tipMat = glow('launchTips', COIL);
    tiers[3].group.add(merged(tips, tipMat, 'launch.tips'));
    const lensMat = glow('launchLens', COIL);
    tiers[0].group.add(new THREE.Mesh(own(new THREE.CylinderGeometry(0.11, 0.13, 0.02, 32).translate(0, 0.01, 0)), lensMat),
      new THREE.Mesh(own(new THREE.TorusGeometry(0.135, 0.012, 6, 32).rotateX(Math.PI / 2).translate(0, 0.016, 0)), steel));

    const pad = { def, tiers, lensMat, tipMat, chevs: null, colMat: null, column: null, flare: 0, since: Infinity };
    // chevrons on the floor, from the rim toward the throw
    pad.chevs = [0, 1, 2].map((k) => {
      const mat = glow(`launchChevron${k}`, CHEVRON);
      const shape = new THREE.Shape([[-0.22, 0], [0, -0.2], [0.22, 0], [0.22, 0.08], [0, -0.12], [-0.22, 0.08]].map(([x, y]) => new THREE.Vector2(x, y)));
      Object.assign(mat, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const m = new THREE.Mesh(own(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2).translate(0, 0.005, edge + 0.3 + k * 0.2)), mat);
      m.name = `launch.chevron${k}`;
      rig.add(m);
      return mat;
    });
    // label plate past the chevrons, read facing the pad (the way you arrive over the pit)
    const plate = new THREE.Mesh(own(new THREE.PlaneGeometry(0.9, 0.28).rotateX(-Math.PI / 2).translate(0, 0.004, edge + 0.95)), plateMat);
    plate.name = 'launch.plate';
    rig.add(plate);
    // lift column: an open additive tube over the dish
    pad.colMat = own(new THREE.MeshBasicMaterial({ name: 'launchColumn', map: colTex, color: COIL.clone(), transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    pad.column = new THREE.Mesh(own(new THREE.CylinderGeometry(R * 0.7, R * 0.82, 2.6, seg, 1, true).translate(0, 1.3, 0)), pad.colMat);
    pad.column.name = 'launch.column';
    pad.column.renderOrder = 2;
    g.add(pad.column);
    if (bloom) { // Overload: the seam rings and the chevrons bloom on the deck, pulsing with them
      const seams = [];
      rig.traverse((o) => { if (o.isMesh && (o.material === tipMat || tiers.some((t) => t.seam && o.material === t.seam))) seams.push(o); });
      for (const fx of [
        floorGlow(rig, seams, tipMat.emissive, { power: () => tipMat.emissiveIntensity / 2.2 }),
        floorGlow(rig, rig.children.filter((o) => o.name.startsWith('launch.chevron')), pad.chevs[0].emissive, { power: () => Math.max(...pad.chevs.map((m) => m.emissiveIntensity)) / 1.6 }),
      ]) if (fx) owned.push(fx);
    }
    return pad;
  });

  // Tier k pops at 0.07k s (0.09 s up, a touch past and back), all hold to 0.55 s, then they drop
  // outer first, 0.08 s apart, each landing with a small bounce. Calm: no overshoot or bounce.
  const OUT = 0.07, RISE = 0.09, HOLD = 0.55, IN = 0.08, FALL = 0.5;
  function height(k, s) {
    const up = (s - OUT * k) / RISE;
    if (up <= 0) return 0;
    const down = (s - HOLD - IN * (3 - k)) / FALL;
    if (down <= 0) {
      const u = Math.min(up, 1), c = 1.7; // ease-out-back
      return POP[k] * (calm ? 1 - (1 - u) ** 3 : 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2);
    }
    if (down >= 1) return 0;
    if (calm) return POP[k] * (1 - down) ** 2;
    // drop under gravity to the deck in the first 45%, then two shrinking bounces
    const d = down;
    if (d < 0.45) return POP[k] * (1 - (d / 0.45) ** 2);
    const b = d < 0.8 ? [(d - 0.45) / 0.35, 0.12] : [(d - 0.8) / 0.2, 0.04];
    return POP[k] * b[1] * 4 * b[0] * (1 - b[0]);
  }

  let t = 0;
  function update(state, frame) {
    const dt = Math.min(Math.max(frame?.dt || 0, 0), 0.1);
    t += dt;
    for (const e of frame?.events ?? []) if (e.kind === 'launch') { const p = pads.find((x) => x.def.id === e.sourceId); if (p) { p.flare = 1; p.since = 0; } }
    for (const p of pads) {
      p.since += dt;
      if (p.since < 2) p.tiers.forEach((tier, k) => { tier.group.position.y = height(k, p.since); });
      if (p.since > HOLD) p.flare = Math.max(0, p.flare - dt / 0.6); // lit through the hold, then one fade
      const f = p.flare * p.flare;
      // at rest: a slow ripple outward through the coils (1 cycle in 1.6 s), the chevrons in turn
      // seams: at rest a slow ripple outward (1 cycle in 1.6 s); a launch lights each as its tier
      // pops and holds it (lit stays lit), and the flare fades them all together
      p.tiers.forEach((tier, k) => { if (!tier.seam) return; const lit = p.since >= OUT * k ? f : 0;
        tier.seam.emissiveIntensity = (calm ? 1.1 : 0.7 + 0.9 * Math.max(0, Math.sin((t / 1.6 - (k - 1) / 3) * Math.PI * 2))) + 5 * lit; });
      p.lensMat.emissiveIntensity = (calm ? 1.4 : 1.2 + 0.5 * Math.sin(t * Math.PI * 2 / 1.6)) + 6 * f;
      p.tipMat.emissiveIntensity = 1.4 + 3 * f;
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
