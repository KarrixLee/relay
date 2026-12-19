import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';
import { MODELS } from './dressing.js';
import { createSentries } from './sentry.js';
import { DUCT } from '../level4.js';

// Chamber 4's reinforcement ducts (level.reinforce, src/sim/index.js) and the robots they hold.
// Built from the sourced CC0 kit (Poly Haven "Modular Airduct Rectangular 01", docs/asset-ledger.md):
// a trunk comes out of the wall through a collar, hung from the ceiling on two rod-and-strap
// trapezes, and its last section has torn along the top and hangs off its bottom seam (DUCT.sag),
// the sheet bent through the tear. Inside, a closed sleeve darkens from grimy metal at the torn
// mouth to black deep in the trunk, so nothing behind shows through. Draws: the kit's two finishes
// and the sleeve, merged for both ducts (and a points draw while sparks fly). No lights.
// Warning: the hanging sections rattle and creak, sparks spit from the tears (≤ 2.5 a second, small,
// no flashes) and the waking robot's amber eye shows in the trunk. Burst: the section jolts down
// another DUCT.jolt and the robot drives out and drops (the sim's dropPath).
const N = 'modular_airduct_rectangular_01_';
const SPARKS = 48, G = 9.8, GALV = new THREE.Color(1.3, 1.36, 1.45);
const { floor: F, w: W, h: H, run: R, end: E, sag: SAG, jolt: JOLT } = DUCT;
// The kit's sections run along +z: sheet 0.6 x 0.44 inside the flanges (0.66 x 0.52), 0.6 m a module.
const S = [W / 0.6, H / 0.44, R / 1.8], MID = F + H / 2;
const BEND = [0.04, 0.34]; // the bend runs this far past the seam: the flanges stay flat
// Duct-local frame: x along the wall, y up, z into the room (wall face z = 0). The hinge: the bottom
// seam (y F, z R). bent(): a point's share of the sag, by how far past the seam it is.
const share = (z) => { const k = Math.min(1, Math.max(0, (z - R - BEND[0]) / (BEND[1] - BEND[0]))); return k * k * (3 - 2 * k); };

const basis = (s, p) => new THREE.Matrix4().makeScale(...s).setPosition(...p);

// The kit pieces of one duct, duct-local: [node, matrix, swings]. `top`: the ceiling's height.
export function ductPieces(top = 12) {
  const out = [];
  out.push([N + 'connector_01', basis([S[0] * 1.07, S[1] * 1.07, 1], [0, MID, -0.06]), false]); // wall collar
  out.push([N + 'tripple_01', basis(S, [0, MID, 0]), false]);
  out.push([N + 'double_01', basis(S, [0, MID, R]), true]);
  // two trapezes: a strap under the trunk on threaded rods up to the ceiling
  for (const z of [0.75, R - 0.32]) {
    out.push([N + 'brace_01', basis([S[0] * 1.2, 2.5, 2.5], [0, F - 0.17, z]), false]);
    for (const x of [-1, 1]) out.push(['rod', basis([1, top - F + 0.2, 1], [x * 0.37 * S[0], F - 0.17, z]), false]);
  }
  return out;
}

// Dents along the face normal, then soot in a colour attribute: grime underneath, a scorched,
// near-black tear across the top of the bend (the sheet stretched through it reads as torn open) and
// smoke round the mouth. Duct-local, before the sag.
function batter(g, swings, seed) {
  const p = g.attributes.position, n = g.attributes.normal, c = new Float32Array(p.count * 3);
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const X = W / 2, dents = swings
    ? [{ c: [X * (rnd() < 0.5 ? -1 : 1), F + 0.3, R + 0.25], r: 0.45, d: 0.12 }, { c: [-X, F + 0.8, R + E - 0.2], r: 0.4, d: 0.1 },
      { c: [0.2 * (rnd() - 0.5), F + H, R + E - 0.1], r: 0.5, d: 0.14 }, { c: [X, F + 0.15, R + E], r: 0.35, d: 0.12 }]
    : [{ c: [X, F + 0.4 + 0.5 * rnd(), 0.6 + 0.8 * rnd()], r: 0.4, d: 0.06 }, { c: [0.3 * (rnd() - 0.5), F, R - 0.5], r: 0.45, d: 0.05 }];
  const v = new THREE.Vector3(), nn = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); nn.fromBufferAttribute(n, i);
    for (const d of dents) {
      const k = Math.max(0, 1 - ((v.x - d.c[0]) ** 2 + (v.y - d.c[1]) ** 2 + (v.z - d.c[2]) ** 2) / (d.r * d.r));
      if (k > 0) v.addScaledVector(nn, -d.d * k * k);
    }
    p.setXYZ(i, v.x, v.y, v.z);
    const under = Math.max(0, -nn.y) * 0.25;
    // the tear: across the top and down the upper sides, ragged, where the sheet has stretched
    const ragged = 0.08 * Math.sin(v.x * 23 + seed) + 0.05 * Math.sin(v.x * 57);
    // a wedge: the full gap across the top, narrowing to nothing 40% of the way down the sides
    const open = 0.2 * Math.min(1, Math.max(0, ((v.y - F) / H - 0.4) / 0.6)) * (nn.y > 0.5 ? 1 : 0.8);
    const tear = Math.min(1, Math.max(0, (open - Math.abs(v.z - (R + 0.19 + ragged))) / 0.05));
    const smoke = swings ? Math.max(0, 1 - (R + E - v.z) / 0.6) * 0.45 : 0;
    const k = Math.max(0.06, 1 - Math.min(0.94, under + 0.92 * tear + smoke));
    c[i * 3] = k; c[i * 3 + 1] = k * 0.97; c[i * 3 + 2] = k * 0.95;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.computeVertexNormals();
}

// Turn the swinging part about the hinge (duct-local, +x): each point by `a` times its share.
function sag(pos, nrm, a) {
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) - F, z = pos.getZ(i) - R, t = a * share(pos.getZ(i)), c = Math.cos(t), s = Math.sin(t);
    pos.setXYZ(i, pos.getX(i), F + y * c - z * s, R + y * s + z * c);
    if (nrm) { const ny = nrm.getY(i), nz = nrm.getZ(i); nrm.setXYZ(i, nrm.getX(i), ny * c - nz * s, ny * s + nz * c); }
  }
}
const shares = (g) => Float32Array.from({ length: g.attributes.position.count }, (_, i) => share(g.attributes.position.getZ(i)));

// The inner sleeve, facing in: four walls along z (0.1 m rings so it bends) and a cap at the wall.
// Colour: grimy at the mouth, black within a metre.
function sleeve(z0, z1, cap) {
  const x = W / 2 - 0.015, y0 = F + 0.015, y1 = F + H - 0.015;
  const ring = [[-x, y0], [x, y0], [x, y1], [-x, y1], [-x, y0]];
  const pos = [], col = [], idx = [];
  const steps = Math.max(1, Math.round((z1 - z0) / 0.1));
  // grimy at the mouth (streaked round the walls), black within a metre
  const shade = (z, around) => {
    const k = (0.015 + 0.13 * Math.exp(-(R + E - z) / 0.3)) * (0.8 + 0.2 * Math.sin(around * 9.1 + z * 3) * Math.sin(around * 3.7));
    return [k, k * 0.96, k * 0.92];
  };
  for (let j = 0; j <= steps; j++) {
    const z = z0 + ((z1 - z0) * j) / steps;
    let around = 0;
    for (let k = 0; k < ring.length; k++) {
      if (k) around += Math.hypot(ring[k][0] - ring[k - 1][0], ring[k][1] - ring[k - 1][1]);
      pos.push(ring[k][0], ring[k][1], z); col.push(...shade(z, around));
    }
  }
  const per = ring.length;
  for (let j = 0; j < steps; j++) for (let k = 0; k < per - 1; k++) {
    const a = j * per + k, b = a + 1, c = a + per, d = c + 1;
    idx.push(a, c, b, b, c, d); // wound to face the inside
  }
  if (cap) { // the far end, just off the wall
    const o = pos.length / 3;
    for (const [px, py] of ring.slice(0, 4)) { pos.push(px, py, z0); col.push(...shade(z0, 0)); }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

// Drop the triangles sunk in the wall (duct-local z < 0) and the kit's faces inside the duct (the
// sheet's turned-in lips at the seams, the flanges' inner faces): the sleeve is the inside. The torn
// mouth keeps its lip.
function buried(g) {
  const p = g.attributes.position, idx = g.index.array, keep = [], X = W / 2 - 0.01;
  const sunk = (i) => p.getZ(i) < -0.01;
  const inside = (i) => Math.abs(p.getX(i)) < X && p.getY(i) > F + 0.01 && p.getY(i) < F + H - 0.01 && p.getZ(i) < R + E - 0.08;
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]];
    if ((sunk(a) && sunk(b) && sunk(c)) || inside(a) || inside(b) || inside(c)) continue; // walls lie on the box, never inside it
    keep.push(idx[i], idx[i + 1], idx[i + 2]);
  }
  g.setIndex(keep);
  return g;
}

/**
 * createDucts(root, level, { low, calm, load }) → { ready, sentries, update(snapshot, dt), fx(snapshot, frame, camera), dispose() }
 * load(url) → a glTF ({ scene }); the default fetches the kit; null skips it (tests: robots only).
 */
export function createDucts(root, level, { low = false, calm = false, load } = {}) {
  const ducts = level.reinforce?.ducts ?? [];
  const group = new THREE.Group();
  group.name = 'ducts';
  root.add(group);
  const owned = [];
  // each duct's frame: duct-local → world (a turn about y and the wall point under the duct)
  const frames = ducts.map((d) => {
    const m = new THREE.Matrix4().makeRotationY(Math.atan2(d.normal[0], d.normal[2]));
    return m.setPosition(d.hinge[0] - d.normal[0] * R, 0, d.hinge[2] - d.normal[2] * R);
  });
  const ceiling = (d) => Math.min(...(level.solids ?? []).filter((s) => s.surface === 'ceiling' && d.hinge[0] >= s.min[0] && d.hinge[0] <= s.max[0]
    && d.hinge[2] >= s.min[2] && d.hinge[2] <= s.max[2] && s.min[1] > F).map((s) => s.min[1]), 12);
  // robots: no spotlights (no new lights in this room); hidden until their duct wakes them
  const sentries = createSentries(level, { low, calm, spots: false });
  group.add(sentries.root);
  const armed = ducts.map((d) => sentries.nodes.find((n) => n.id === d.robot) ?? null);

  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
  const sparkMat = new THREE.PointsMaterial({ name: 'duct.sparks', color: new THREE.Color(1.7, 1.15, 0.55), size: 0.03, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const sparks = new THREE.Points(sparkGeo, sparkMat);
  sparks.frustumCulled = false; // shown for the load-time shader compile; the first update hides it
  sparks.name = 'duct.sparks';
  group.add(sparks);
  owned.push(sparkGeo, sparkMat);
  const sparkVel = new Float32Array(SPARKS * 3);
  let sparkLife = 0, sparkT = 0, sparkNext = 1.5, t = 0, cam = null;

  // the swinging sections: per mesh, the tail of its buffers ([from, count] per duct), each vertex's
  // share of the sag and the built pose
  const swing = []; // { mesh, ranges: [[from, count]], share: Float32Array, base, baseN }
  const extra = ducts.map(() => ({ now: 0, shown: 0, burst: -1 })); // sag past DUCT.sag, rad

  const kit = load === null ? null : load ? load(MODELS.ducts) : new GLTFLoader().loadAsync(MODELS.ducts);
  const ready = Promise.resolve(kit).then((gltf) => {
    if (!gltf) return;
    if (disposed) return gltf.scene.traverse((o) => { o.geometry?.dispose(); for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) o.material?.[k]?.dispose(); o.material?.dispose?.(); });
    const nodeParts = new Map();
    const partsOf = (name) => {
      if (nodeParts.has(name)) return nodeParts.get(name);
      const node = gltf.scene.getObjectByName(name), list = [];
      node.position.set(0, 0, 0);
      node.updateMatrixWorld(true);
      const inv = new THREE.Matrix4().copy(node.parent?.matrixWorld ?? new THREE.Matrix4()).invert();
      node.traverse((o) => { if (o.isMesh) list.push([o.geometry, o.material, new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)]); });
      nodeParts.set(name, list);
      return list;
    };
    // plain float position / normal / uv only, so the kit's pieces and the rods merge
    const flat = (g) => {
      for (const k of Object.keys(g.attributes)) {
        const at = g.attributes[k];
        if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
        else { const a = new Float32Array(at.count * at.itemSize); for (let i = 0; i < at.count; i++) for (let j = 0; j < at.itemSize; j++) a[i * at.itemSize + j] = at.getComponent(i, j); g.setAttribute(k, new THREE.BufferAttribute(a, at.itemSize)); }
      }
      return g;
    };
    const sheetMat = partsOf(N + 'double_01').find((x) => /parts02/.test(x[1].name))[1];
    const flangeMat = partsOf(N + 'double_01').find((x) => /parts01/.test(x[1].name))[1];
    const rod = new THREE.BoxGeometry(0.024, 1, 0.024).translate(0, 0.5, 0);
    // per material: [fixed parts of every duct..., swinging parts of every duct...]
    const byMat = new Map([[sheetMat, [[], []]], [flangeMat, [[], []]], ['sleeve', [[], []]]]);
    const toWorld = (g, i) => g.applyMatrix4(frames[i]);
    ducts.forEach((d, i) => {
      for (const swings of [false, true]) {
        const perMat = new Map();
        for (const [name, m, sw] of ductPieces(ceiling(d))) {
          if (sw !== swings) continue;
          const parts = name === 'rod' ? [[rod, flangeMat, new THREE.Matrix4()]] : partsOf(name);
          for (const [geo, mat, local] of parts) {
            const g = flat(geo.clone()).applyMatrix4(new THREE.Matrix4().multiplyMatrices(m, local));
            if (!perMat.has(mat)) perMat.set(mat, []);
            perMat.get(mat).push(g.index ? g : g.setIndex([...Array(g.attributes.position.count).keys()]));
          }
        }
        for (const [mat, list] of perMat) {
          let g = buried(mergeGeometries(list));
          for (const x of list) x.dispose();
          if (mat === sheetMat) { // the kit's sheet panels are single quads: split them so they dent and bend
            const fine = new TessellateModifier(0.16, 8).modify(g);
            g.dispose();
            g = mergeVertices(fine);
            fine.dispose();
          }
          batter(g, swings, 101 + i * 37);
          if (swings) { g.userData.share = shares(g); sag(g.attributes.position, g.attributes.normal, SAG); }
          byMat.get(mat)[swings ? 1 : 0].push(toWorld(g, i));
        }
        const sl = sleeve(swings ? R : 0.02, swings ? R + E : R, !swings);
        if (swings) { sl.userData.share = shares(sl); sag(sl.attributes.position, null, SAG); }
        byMat.get('sleeve')[swings ? 1 : 0].push(toWorld(sl, i));
      }
    });
    rod.dispose();
    for (const [mat, [fixed, swung]] of byMat) {
      let m;
      if (mat === 'sleeve') m = new THREE.MeshBasicMaterial({ name: 'duct.sleeve', vertexColors: true });
      else {
        m = mat.clone();
        // the kit's materials are two-sided; the sleeve covers the inside, so they stay that way
        m.vertexColors = true;
        m.color.multiply(GALV); // the kit's sheet reads brown under this room's cold light: lift it to galvanised
        m.name = 'duct.' + mat.name;
      }
      const all = [...fixed, ...swung];
      const geo = mergeGeometries(all);
      let at = fixed.reduce((n, g) => n + g.attributes.position.count, 0);
      const ranges = swung.map((g) => { const r = [at, g.attributes.position.count]; at += r[1]; return r; });
      const w = new Float32Array(at);
      swung.forEach((g, k) => w.set(g.userData.share, ranges[k][0]));
      for (const x of all) x.dispose();
      const mesh = new THREE.Mesh(geo, m);
      mesh.name = m.name;
      mesh.receiveShadow = mat !== 'sleeve';
      group.add(mesh);
      owned.push(geo, m);
      swing.push({ mesh, ranges, share: w, base: geo.attributes.position.clone(), baseN: geo.attributes.normal?.clone() ?? null });
    }
    for (const x of [...nodeParts.values()].flat()) x[0].dispose();
    // the kit's own textures and materials are only referenced through the clones
    for (const mat of new Set([...nodeParts.values()].flat().map((x) => x[1]))) owned.push(mat, ...['map', 'normalMap', 'roughnessMap', 'metalnessMap'].map((k) => mat[k]).filter(Boolean));
  });
  let disposed = false;

  // Re-pose duct i's swinging section: `a` rad past its built sag (world space, about its hinge).
  const hinge = new THREE.Vector3(), axis = new THREE.Vector3(), q = new THREE.Quaternion(), v3 = new THREE.Vector3();
  function repose(i, a) {
    hinge.set(0, F, R).applyMatrix4(frames[i]);
    axis.setFromMatrixColumn(frames[i], 0);
    for (const { mesh, ranges, share: w, base, baseN } of swing) {
      const pos = mesh.geometry.attributes.position, nrm = mesh.geometry.attributes.normal, [from, count] = ranges[i];
      for (let k = from; k < from + count; k++) {
        q.setFromAxisAngle(axis, a * w[k]);
        v3.fromBufferAttribute(base, k).sub(hinge).applyQuaternion(q).add(hinge);
        pos.setXYZ(k, v3.x, v3.y, v3.z);
        if (baseN) { v3.fromBufferAttribute(baseN, k).applyQuaternion(q); nrm.setXYZ(k, v3.x, v3.y, v3.z); }
      }
      pos.addUpdateRange(from * 3, count * 3); pos.needsUpdate = true;
      if (baseN) { nrm.addUpdateRange(from * 3, count * 3); nrm.needsUpdate = true; }
    }
  }

  // a point on duct i's torn section (duct-local, before the sag) where it hangs now
  const local = new THREE.Vector3();
  function onSection(i, x, y, z) {
    const a = (SAG + extra[i].shown) * share(z), c = Math.cos(a), s = Math.sin(a);
    return local.set(x, F + (y - F) * c - (z - R) * s, R + (y - F) * s + (z - R) * c).applyMatrix4(frames[i]);
  }
  // a short spray of sparks from a world point, thrown out along the duct's normal
  function spray(i, p, n = SPARKS, speed = 2) {
    const dir = ducts[i].normal, pos = sparkGeo.attributes.position;
    let s = (Math.floor(t * 1000) * 48271 + i * 911) % 2147483647 || 1;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
    for (let k = 0; k < n; k++) {
      pos.setXYZ(k, p.x, p.y, p.z);
      sparkVel[k * 3] = dir[0] * speed * (0.6 + rnd()) + rnd() * 1.6;
      sparkVel[k * 3 + 1] = 0.3 + rnd() * 2;
      sparkVel[k * 3 + 2] = dir[2] * speed * (0.6 + rnd()) + rnd() * 1.6;
    }
    for (let k = n; k < SPARKS; k++) pos.setXYZ(k, p.x, -50, p.z); // unused this time: out of sight
    pos.needsUpdate = true;
    sparkLife = 0.6;
    sparks.visible = !low;
  }
  function stepSparks(dt) {
    if (!sparks.visible) return;
    sparkLife -= dt;
    if (sparkLife <= 0) { sparks.visible = false; return; }
    const pos = sparkGeo.attributes.position;
    for (let k = 0; k < SPARKS; k++) {
      sparkVel[k * 3 + 1] -= G * dt;
      let y = pos.getY(k) + sparkVel[k * 3 + 1] * dt;
      if (y < 0.01 && y > -10) { y = 0.01; sparkVel[k * 3 + 1] *= -0.3; sparkVel[k * 3] *= 0.6; sparkVel[k * 3 + 2] *= 0.6; }
      pos.setXYZ(k, pos.getX(k) + sparkVel[k * 3] * dt, y, pos.getZ(k) + sparkVel[k * 3 + 2] * dt);
    }
    pos.needsUpdate = true;
    sparkMat.opacity = Math.min(1, sparkLife / 0.3);
  }

  return {
    ready, sentries,
    update(snap, dt = 0) {
      t += dt;
      const r = snap?.reinforce, phase = r?.phase ?? 'idle', open = r?.open ?? [];
      for (let i = 0; i < ducts.length; i++) {
        const x = extra[i], isOpen = open.includes(ducts[i].id);
        if (isOpen && x.burst < 0) x.burst = 0;
        if (!isOpen) x.burst = -1; // a death or reset: the wave is back in the ducts
        if (x.burst >= 0) { // the jolt: down another JOLT with a ringing bounce, then still
          x.burst += dt;
          const u = x.burst;
          x.now = u > 1.2 ? JOLT : JOLT * (1 - Math.exp(-u / 0.05) * Math.cos(u * 26) * (calm ? 0 : 1));
        } else if (phase === 'warning' && armed[i] && !calm) { // rattling and creaking lower
          x.now = 0.012 * Math.sin(t * 31 + i) * (0.6 + 0.4 * Math.sin(t * 7.3)) + 0.02 * Math.min(1, r.t);
        } else x.now = 0;
        if (Math.abs(x.now - x.shown) > 1e-5 && swing.length) { x.shown = x.now; repose(i, x.now); }
        if (armed[i]) armed[i].wake = phase === 'warning' && !isOpen;
      }
      sentries.update(snap?.robots, dt, cam);
      // sparks: now and then from a tear; from both armed ducts' tears while they rattle
      sparkT += dt;
      if (sparkT >= sparkNext && !calm && ducts.length) {
        sparkT = 0;
        const warn = phase === 'warning';
        const i = warn ? Math.max(0, ducts.findIndex((d, k) => armed[k] && !open.includes(d.id) && (k + Math.floor(t * 2.3)) % 2 === 0))
          : Math.floor(t * 7.7) % ducts.length;
        spray(i, onSection(i, 0.45 * Math.sin(t * 13), F + H, R + 0.2), warn ? 28 : 16, warn ? 1.4 : 0.8);
        sparkNext = warn ? 0.4 + 0.15 * Math.abs(Math.sin(t * 3.1)) : 2.2 + 2.5 * Math.abs(Math.sin(t * 0.7));
      }
      stepSparks(dt);
    },
    fx(snap, frame, camera) {
      cam = camera; // the next update's bolts face it
      for (const e of frame?.events ?? []) {
        if (e.kind === 'zap') sentries.zap(e);
        else if (e.kind === 'ductBurst' && !calm) {
          const i = ducts.findIndex((d) => d.id === e.sourceId);
          if (i >= 0) { spray(i, onSection(i, 0, F + 0.1, R + E), SPARKS, 2.6); sparkT = 0; }
        }
      }
    },
    dispose() {
      disposed = true;
      group.removeFromParent();
      sentries.dispose();
      for (const x of owned) x.dispose?.();
    },
  };
}
