import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';
import { MODELS } from './dressing.js';
import { createSentries } from './sentry.js';
import { DUCT } from '../level4.js';

// Chamber 4's reinforcement ducts (level.reinforce, src/sim/index.js) and the robots they hold.
// Each duct is built from the sourced CC0 kit (Poly Haven "Modular Airduct Rectangular 01",
// docs/asset-ledger.md): a riser drops from an elbow in the wall onto a floor-level return box
// (the boot) whose grille faces the room. All three are battered (dents, a sprung joint, soot);
// the empty one has lost its grille to one hinge and sparks. Draws: the kit's two finishes, merged
// for all ducts, plus one instanced draw for the grilles (and a points draw while sparks fly).
// Warning: the armed grilles rattle, sparks spit (≤ 2.5 bursts a second, small, no flashes) and
// the waking robot's amber eye shows through the slats. Burst: the grille blows off and lands.
const N = 'modular_airduct_rectangular_01_';
const SPARKS = 48, G = 9.8, WHITE = new THREE.Color(1, 1, 1), GALV = new THREE.Color(1.3, 1.36, 1.45);
// Duct-local frame: x along the wall, y up, z out of the wall (wall face z = 0).
// The kit runs along +z with its section in x (0.664 m) and y (0.512 m, inside 0.6 x 0.45).
const BOOT = { sx: 2.36, sy: 2.93, z0: -0.1 }, RISER = { sx: 1.62, sy: 1.78, sz: 1.1 };
const GRILLE = { sx: 2.56, sy: 3.05, sz: 1.4 };

const basis = (ex, ey, ez, s, p) => new THREE.Matrix4().makeBasis(new THREE.Vector3(...ex).multiplyScalar(s[0]),
  new THREE.Vector3(...ey).multiplyScalar(s[1]), new THREE.Vector3(...ez).multiplyScalar(s[2])).setPosition(...p);
const UP = [[1, 0, 0], [0, 0, -1], [0, 1, 0]], OUT = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

// The kit pieces each duct is made of, in duct-local space: [node, matrix, damage key].
export function ductPieces(broken) {
  const out = [];
  const bootLen = DUCT.depth - BOOT.z0 - 0.02;
  out.push([N + 'double_01', basis(...OUT, [BOOT.sx, BOOT.sy, bootLen / 1.2], [0, 0.256 * BOOT.sy, BOOT.z0]), 'boot']);
  const rz = DUCT.riser[1] / 2;
  const riserLen = 3 * 1.2 * RISER.sz, y0 = 0.512 * BOOT.sy - 0.02;
  // the empty duct's riser has sprung at its foot: kicked out and over a few degrees
  const lean = broken ? new THREE.Matrix4().makeRotationZ(0.045).premultiply(new THREE.Matrix4().makeRotationX(0.035)).setPosition(0.02, -0.04, 0.02) : new THREE.Matrix4();
  for (const k of [0, 1, 2]) out.push([N + 'double_01', basis(...UP, [RISER.sx, RISER.sy, RISER.sz], [0, y0 + k * riserLen / 3, rz]).premultiply(k ? new THREE.Matrix4() : lean), 'riser']);
  out.push([N + 'bend_01', basis(...UP, [RISER.sx, RISER.sy, RISER.sz], [0, y0 + riserLen, rz]), 'bend']);
  // angle brackets bolted to the wall either side of the riser
  for (const y of [y0 + 0.45, y0 + riserLen * 2 / 3 - 0.4]) for (const x of [-1, 1]) {
    out.push([N + 'brace_01', basis([0, 0, x], [x, 0, 0], [0, 1, 0], [rz * 2 / 0.68, 1.5, 1.8], [x * (0.332 * RISER.sx + 0.012), y, rz]).premultiply(y < 2.5 ? lean : new THREE.Matrix4()), 'brace']);
  }
  return out;
}

// Smooth dents and creases pressed into a merged duct (duct-local space), plus soot in a colour
// attribute (a plume above the grille, grime low down). Dents push along the face normal.
function batter(g, broken, seed) {
  const p = g.attributes.position, n = g.attributes.normal, c = new Float32Array(p.count * 3);
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const dents = [];
  const H = 0.256 * BOOT.sy * 2, W = 0.332 * BOOT.sx;
  // boot: a kick on its front top edge, one on a cheek; riser: a couple of knocks
  dents.push({ c: [W * (rnd() - 0.5), H, DUCT.depth - 0.1], r: 0.55, d: broken ? 0.16 : 0.09 });
  dents.push({ c: [W * (rnd() < 0.5 ? -1 : 1), H * (0.3 + 0.3 * rnd()), 0.5 + 0.5 * rnd()], r: 0.45, d: 0.07 });
  dents.push({ c: [0.3 * (rnd() - 0.5), H + 0.8 + 1.4 * rnd(), DUCT.riser[1]], r: 0.4, d: 0.06 });
  if (broken) dents.push({ c: [-W, 0.25, DUCT.depth], r: 0.6, d: 0.2 });
  const v = new THREE.Vector3(), nn = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); nn.fromBufferAttribute(n, i);
    for (const d of dents) {
      const k = Math.max(0, 1 - ((v.x - d.c[0]) ** 2 + (v.y - d.c[1]) ** 2 + (v.z - d.c[2]) ** 2) / (d.r * d.r));
      if (k > 0) v.addScaledVector(nn, -d.d * k * k);
    }
    p.setXYZ(i, v.x, v.y, v.z);
    // soot: a plume from the grille up the faces that look into the room, and grime toward the floor
    const front = Math.max(0, Math.min(1, (nn.z - 0.3) / 0.4));
    const plume = Math.max(0, 1 - Math.abs(v.x) / (0.45 + 0.12 * v.y)) * Math.exp(-Math.max(0, v.y - 1.2) * (broken ? 0.45 : 0.9)) * front;
    const low = Math.max(0, 1 - v.y / 0.35) * 0.35;
    const k = 1 - Math.min(0.85, (broken ? 1.1 : 0.85) * plume + low);
    c[i * 3] = k; c[i * 3 + 1] = k * 0.98; c[i * 3 + 2] = k * 0.96;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.computeVertexNormals();
}

// Drop the triangles sunk in the wall (duct-local z < 0): flange backs and the elbow's far end.
function buried(g) {
  const p = g.attributes.position, idx = g.index.array, keep = [];
  for (let i = 0; i < idx.length; i += 3) {
    if (p.getZ(idx[i]) < -0.01 && p.getZ(idx[i + 1]) < -0.01 && p.getZ(idx[i + 2]) < -0.01) continue;
    keep.push(idx[i], idx[i + 1], idx[i + 2]);
  }
  g.setIndex(keep);
  return g;
}

/**
 * createDucts(root, level, { low, calm, load }) → { ready, sentries, update(snapshot, dt), fx(snapshot, frame, camera), dispose() }
 * load(url) → a glTF ({ scene }); the default fetches the kit; null skips it (tests: robots and grilles' state only).
 */
export function createDucts(root, level, { low = false, calm = false, load } = {}) {
  const ducts = level.reinforce?.ducts ?? [];
  const group = new THREE.Group();
  group.name = 'ducts';
  root.add(group);
  const owned = [];
  const frames = ducts.map((d) => {
    const m = new THREE.Matrix4().makeRotationY(Math.atan2(d.normal[0], d.normal[2]));
    return m.setPosition(d.mouth[0] - d.normal[0] * DUCT.depth, 0, d.mouth[2] - d.normal[2] * DUCT.depth);
  });
  // robots: no spotlights (no new lights in this room); hidden until their duct wakes them
  const sentries = createSentries(level, { low, calm, spots: false });
  group.add(sentries.root);
  const armed = ducts.map((d) => sentries.nodes.find((n) => n.id === d.robot) ?? null);

  // grilles: one instance per duct; sparks: one shared points cloud
  let grilles = null;
  const grille = ducts.map((d, i) => ({ off: !d.robot, t: -1, p: new THREE.Vector3(), v: new THREE.Vector3(), spin: new THREE.Vector3(), rot: new THREE.Euler(0, 0, 0, 'YXZ'), rest: false, seed: 1 + i * 7919 }));
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
  const sparkMat = new THREE.PointsMaterial({ name: 'duct.sparks', color: new THREE.Color(1.7, 1.15, 0.55), size: 0.03, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const sparks = new THREE.Points(sparkGeo, sparkMat);
  sparks.frustumCulled = false; // shown for the load-time shader compile; the first update hides it
  sparks.name = 'duct.sparks';
  group.add(sparks);
  owned.push(sparkGeo, sparkMat);
  const sparkVel = new Float32Array(SPARKS * 3);
  let sparkLife = 0, sparkT = 0, sparkNext = 1.5, t = 0, phase = 'idle', cam = null;

  const kit = load === null ? null : load ? load(MODELS.ducts) : new GLTFLoader().loadAsync(MODELS.ducts);
  const ready = Promise.resolve(kit).then((gltf) => {
    if (!gltf) return;
    if (disposed) return gltf.scene.traverse((o) => { o.geometry?.dispose(); for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) o.material?.[k]?.dispose(); o.material?.dispose?.(); });
    const byMat = new Map();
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
    const flat = (g) => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); return g; };
    ducts.forEach((d, i) => {
      const broken = !d.robot, perDuct = new Map();
      for (const [name, m] of ductPieces(broken)) {
        for (const [geo, mat, local] of partsOf(name)) {
          const g = flat(geo.clone()).applyMatrix4(new THREE.Matrix4().multiplyMatrices(m, local));
          if (!perDuct.has(mat)) perDuct.set(mat, []);
          perDuct.get(mat).push(g);
        }
      }
      for (const [mat, list] of perDuct) {
        let g = mergeGeometries(list);
        for (const x of list) x.dispose();
        // the kit's sheet panels are single quads: split them (~0.14 m) so dents can bend them
        g = buried(g);
        if (/parts02/.test(mat.name)) {
          const fine = new TessellateModifier(0.24, 8).modify(g);
          g.dispose();
          g = mergeVertices(fine);
          fine.dispose();
        }
        batter(g, broken, 101 + i * 37);
        g.applyMatrix4(frames[i]);
        if (!byMat.has(mat)) byMat.set(mat, []);
        byMat.get(mat).push(g);
      }
    });
    for (const [mat, list] of byMat) {
      const m = mat.clone();
      m.vertexColors = true;
      m.color.multiply(GALV); // the kit's sheet reads brown under this room's cold light: lift it to galvanised
      m.name = 'duct.' + mat.name;
      const mesh = new THREE.Mesh(mergeGeometries(list), m);
      for (const x of list) x.dispose();
      mesh.name = m.name;
      mesh.receiveShadow = true;
      group.add(mesh);
      owned.push(mesh.geometry, m);
    }
    // grilles: the kit's louvred vent, stretched to the boot's mouth
    const [[vg, vm, vl]] = partsOf(N + 'vent_01');
    const g = flat(vg.clone()).applyMatrix4(new THREE.Matrix4().multiplyMatrices(basis(...OUT, [GRILLE.sx, GRILLE.sy, GRILLE.sz], [0, 0, 0]), vl));
    g.computeBoundingBox();
    g.translate(0, -g.boundingBox.min.y, -g.boundingBox.min.z); // hinge line: bottom back edge
    grilles = new THREE.InstancedMesh(g, vm, ducts.length);
    grilles.name = 'duct.grilles';
    grilles.frustumCulled = false;
    for (let i = 0; i < ducts.length; i++) grilles.setColorAt(i, WHITE);
    group.add(grilles);
    owned.push(g);
    for (const x of [...nodeParts.values()].flat()) { x[0].dispose(); }
    // the kit's own textures and materials are only referenced through the clones
    for (const mat of new Set([...nodeParts.values()].flat().map((x) => x[1]))) owned.push(...['map', 'normalMap', 'roughnessMap', 'metalnessMap'].map((k) => mat[k]).filter(Boolean));
    owned.push(vm);
    place();
  });
  let disposed = false;

  const warm = new THREE.Color(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), v3 = new THREE.Vector3(), tmp = new THREE.Matrix4();
  // grille i in duct-local space: shut (rattling by `shake`), hanging (the empty duct), or flying
  const MOUTH_Y = 0.1, HALF_W = 0.276 * GRILLE.sx, GRILLE_H = 0.42 * GRILLE.sy;
  // glow: the waking robot's amber eye lighting the slats from behind (0..1)
  function place(shake = 0, glow = 0) {
    if (!grilles) return;
    for (let i = 0; i < ducts.length; i++) {
      const s = grille[i];
      if (s.t >= 0) {
        q.setFromEuler(s.rot);
        m4.compose(s.p, q, one).premultiply(frames[i]);
      } else if (s.off) {
        // the top hinge has torn out: it hangs off the left edge, swung out and sagging onto the floor
        e.set(0, -1.05, -0.11, 'YXZ');
        m4.compose(v3.set(-HALF_W, MOUTH_Y + GRILLE_H, DUCT.depth - 0.05), q.setFromEuler(e), one);
        m4.multiply(tmp.makeTranslation(HALF_W, -GRILLE_H, 0)).premultiply(frames[i]);
      } else {
        const k = armed[i] ? shake : 0;
        e.set(-0.04 + k * Math.sin(t * 53 + i) * 0.04, k * Math.sin(t * 41 + i * 2) * 0.02, 0.012 * (i % 2 ? 1 : -1), 'XYZ');
        m4.compose(v3.set(k * Math.sin(t * 37 + i) * 0.012, MOUTH_Y + k * Math.abs(Math.sin(t * 61)) * 0.02, DUCT.depth - 0.07), q.setFromEuler(e), one).premultiply(frames[i]);
      }
      grilles.setMatrixAt(i, m4);
      const g = armed[i] && s.t < 0 ? glow : 0;
      grilles.setColorAt(i, warm.setRGB(1 + 1.6 * g, 1 + 0.5 * g, 1 - 0.3 * g));
    }
    grilles.instanceMatrix.needsUpdate = true;
    grilles.instanceColor.needsUpdate = true;
  }
  // a short spray of sparks from a duct-local point, thrown out along +z
  function spray(i, x, y, z, n = SPARKS, speed = 2) {
    v3.set(x, y, z).applyMatrix4(frames[i]);
    const dir = ducts[i].normal, pos = sparkGeo.attributes.position;
    let s = (Math.floor(t * 1000) * 48271 + i * 911) % 2147483647 || 1;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
    for (let k = 0; k < n; k++) {
      pos.setXYZ(k, v3.x, v3.y, v3.z);
      sparkVel[k * 3] = dir[0] * speed * (0.6 + rnd()) + rnd() * 1.6;
      sparkVel[k * 3 + 1] = 0.8 + rnd() * 2;
      sparkVel[k * 3 + 2] = dir[2] * speed * (0.6 + rnd()) + rnd() * 1.6;
    }
    pos.needsUpdate = true;
    sparkLife = 0.55;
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
      if (y < 0.01) { y = 0.01; sparkVel[k * 3 + 1] *= -0.3; sparkVel[k * 3] *= 0.6; sparkVel[k * 3 + 2] *= 0.6; }
      pos.setXYZ(k, pos.getX(k) + sparkVel[k * 3] * dt, y, pos.getZ(k) + sparkVel[k * 3 + 2] * dt);
    }
    pos.needsUpdate = true;
    sparkMat.opacity = Math.min(1, sparkLife / 0.3);
  }
  function blow(i) {
    const s = grille[i];
    s.t = 0; s.rest = false;
    s.p.set(0, MOUTH_Y, DUCT.depth - 0.07);
    s.rot.set(-0.04, 0, 0);
    s.v.set(((s.seed % 7) - 3) * 0.25, 2.6, 4.2);
    s.spin.set(-7, ((s.seed % 5) - 2) * 1.2, ((s.seed % 3) - 1) * 2);
  }
  function fly(s, dt) {
    if (s.rest) return;
    s.t += dt;
    s.v.y -= G * dt;
    s.p.addScaledVector(s.v, dt);
    s.rot.x += s.spin.x * dt; s.rot.y += s.spin.y * dt; s.rot.z += s.spin.z * dt;
    if (s.p.y <= 0.03 && s.v.y < 0) {
      // lands flat, face up, and skids to a stop
      s.p.y = 0.03; s.v.y = 0; s.v.x *= 0.5; s.v.z *= 0.5;
      s.rot.x = -Math.PI / 2; s.rot.z = 0; s.spin.set(0, s.spin.y * 0.3, 0);
      if (s.v.lengthSq() < 0.04) s.rest = true;
      s.v.multiplyScalar(Math.max(0, 1 - 6 * dt));
    }
  }

  return {
    ready, sentries,
    update(snap, dt = 0) {
      t += dt;
      const r = snap?.reinforce;
      phase = r?.phase ?? 'idle';
      const open = r?.open ?? [];
      for (let i = 0; i < ducts.length; i++) {
        const s = grille[i], isOpen = open.includes(ducts[i].id);
        if (isOpen && s.t < 0) blow(i);
        if (!isOpen && s.t >= 0) s.t = -1; // a death or reset: the wave is back behind shut grilles
        if (s.t >= 0) fly(s, dt);
        if (armed[i]) armed[i].wake = phase === 'warning' && !isOpen;
      }
      sentries.update(snap?.robots, dt, cam);
      // the slats pulse warm twice a second (calm: a steady glow, no rattle)
      const warn = phase === 'warning';
      place(warn && !calm ? 1 : 0, warn ? (calm ? 0.6 : 0.35 + 0.65 * Math.max(0, Math.sin(t * Math.PI * 4))) : 0);
      // sparks: the empty duct spits now and then; armed ones while they rattle
      sparkT += dt;
      if (sparkT >= sparkNext && !calm) {
        sparkT = 0;
        if (phase === 'warning') {
          const i = ducts.findIndex((d, k) => armed[k] && !open.includes(d.id));
          if (i >= 0) spray(i, 0.5 * Math.sin(t * 13), 1.2 + 0.2 * Math.sin(t * 7), DUCT.depth + 0.02, 28, 1.6);
          sparkNext = 0.4 + 0.15 * Math.abs(Math.sin(t * 3.1));
        } else {
          const i = ducts.findIndex((d) => !d.robot);
          if (i >= 0) spray(i, -0.6, 0.3 + 0.9 * Math.abs(Math.sin(t)), DUCT.depth + 0.02, 20, 1.2);
          sparkNext = 2.2 + 2.5 * Math.abs(Math.sin(t * 0.7));
        }
      }
      stepSparks(dt);
    },
    fx(snap, frame, camera) {
      cam = camera; // the next update's bolts face it
      for (const e of frame?.events ?? []) {
        if (e.kind === 'zap') sentries.zap(e);
        else if (e.kind === 'ductBurst' && !calm) {
          const i = ducts.findIndex((d) => d.id === e.sourceId);
          if (i >= 0) { spray(i, 0, 0.7, DUCT.depth + 0.05, SPARKS, 3); sparkT = 0; }
        }
      }
    },
    dispose() {
      disposed = true;
      group.removeFromParent();
      sentries.dispose();
      grilles?.dispose();
      for (const x of owned) x.dispose?.();
    },
  };
}
