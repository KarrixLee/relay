import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createMaterials, MATERIAL_SPECS } from './materials.js';
import { createProps, PAD_SOCKET, DOOR_SLOT } from './props.js';

// Visual shell rules. Every panel front face sits exactly on a solid face; seams are recesses.
export const PANEL_DEPTH = 0.05; // panel thickness; the dark backing box sits this far behind
const SEAM = 0.014; // joint width between panels
const BEVEL = 0.008;
const TRIM_BAND = 0.1; // contrasting border around every host
const PANEL_SIZE = { host: 2, wall: 2, trim: 1, deck: 1, trench: 2, ceiling: 2.5 };
const EPS = 1e-6;

// ---------- pure helpers (exported for tests) ----------

// Split rect `a` by rect `b` → {inside, outside[]}. Rects are [u0, u1, v0, v1].
export function splitRect(a, b) {
  const i = [Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.min(a[3], b[3])];
  if (i[0] >= i[1] - EPS || i[2] >= i[3] - EPS) return { inside: null, outside: [a] };
  const out = [
    [a[0], a[1], a[2], i[2]], // below
    [a[0], a[1], i[3], a[3]], // above
    [a[0], i[0], i[2], i[3]], // left
    [i[1], a[1], i[2], i[3]], // right
  ].filter((r) => r[1] - r[0] > EPS && r[3] - r[2] > EPS);
  return { inside: i, outside: out };
}

// Replace each face's planar UVs with metres / tile, using the dominant normal axis.
export function boxUV(geometry, tile) {
  const p = geometry.attributes.position, n = geometry.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const a = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))];
    const k = a[0] > a[1] && a[0] > a[2] ? 0 : a[1] > a[2] ? 1 : 2;
    const c = [p.getX(i), p.getY(i), p.getZ(i)];
    uv[i * 2] = c[(k + 1) % 3] / tile;
    uv[i * 2 + 1] = c[(k + 2) % 3] / tile;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

const inside = (p, s, pad = 0) => p.every((v, k) => v > s.min[k] + pad && v < s.max[k] - pad);

// Faces of each solid that face open space, split into role regions (host, trim band, cutouts).
export function shellRegions(level) {
  const lo = [0, 1, 2].map((k) => Math.min(...level.solids.map((s) => s.min[k])));
  const hi = [0, 1, 2].map((k) => Math.max(...level.solids.map((s) => s.max[k])));
  const regions = [];
  for (const solid of level.solids) {
    for (let a = 0; a < 3; a++) {
      for (const sign of [-1, 1]) {
        const u = (a + 1) % 3, v = (a + 2) % 3;
        const plane = sign > 0 ? solid.max[a] : solid.min[a];
        const probe = [0, 1, 2].map((k) => (k === a ? plane + sign * 0.01 : (solid.min[k] + solid.max[k]) / 2));
        if (probe.some((x, k) => x < lo[k] || x > hi[k])) continue;
        if (level.solids.some((o) => o !== solid && inside(probe, o))) continue;
        const role = solid.surface === 'deck' ? (a === 1 && sign > 0 ? 'deck' : 'trench') : solid.surface;
        let pending = [{ rect: [solid.min[u], solid.max[u], solid.min[v], solid.max[v]], role }];
        // carve rect out of the not-yet-assigned regions; null role leaves a hole (cutout)
        const pendingCut = (rect, newRole) => {
          const next = [];
          for (const r of pending) {
            if (r.final) { next.push(r); continue; }
            const { inside: i, outside } = splitRect(r.rect, rect);
            next.push(...outside.map((o) => ({ rect: o, role: r.role })));
            if (i && newRole) next.push({ rect: i, role: newRole, final: true });
          }
          pending = next;
        };
        for (const h of level.hosts.filter((h) => h.solid === solid.id && h.normal[a] === sign)) {
          const ext = (k) => (Math.abs(h.right[k]) * h.width + Math.abs(h.up[k]) * h.height) / 2;
          const hr = [h.center[u] - ext(u), h.center[u] + ext(u), h.center[v] - ext(v), h.center[v] + ext(v)];
          pendingCut(hr, 'host');
          pendingCut([hr[0] - TRIM_BAND, hr[1] + TRIM_BAND, hr[2] - TRIM_BAND, hr[3] + TRIM_BAND], 'trim');
        }
        const pad = level.pad.position;
        if (a === 1 && sign > 0 && Math.abs(plane - pad[1]) < 1e-3) {
          const h = PAD_SOCKET / 2;
          pendingCut([pad[2] - h, pad[2] + h, pad[0] - h, pad[0] + h], null); // u=z, v=x on Y faces
        }
        const d = level.door;
        const jambX = [d.position[0] - d.width / 2, d.position[0] + d.width / 2];
        const facesOpening = a === 0 && jambX.some((x, i) => Math.abs(plane - x) < 1e-3 && sign === (i === 0 ? 1 : -1));
        if (facesOpening) pendingCut([d.position[1], d.position[1] + d.height, d.position[2] - DOOR_SLOT / 2, d.position[2] + DOOR_SLOT / 2], null);
        for (const r of pending) regions.push({ solid: solid.id, axis: a, sign, plane, rect: r.rect, role: r.role });
      }
    }
  }
  return regions;
}

// Evenly tile a region into panels: {role, center[3], size[3]}.
export function tilePanels(region) {
  const { axis: a, sign, plane, rect, role } = region;
  const u = (a + 1) % 3, v = (a + 2) % 3;
  const t = PANEL_SIZE[role] ?? 2;
  const nu = Math.max(1, Math.round((rect[1] - rect[0]) / t));
  const nv = Math.max(1, Math.round((rect[3] - rect[2]) / t));
  const du = (rect[1] - rect[0]) / nu, dv = (rect[3] - rect[2]) / nv;
  const panels = [];
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const center = [0, 0, 0], size = [0, 0, 0];
      center[a] = plane - (sign * PANEL_DEPTH) / 2;
      center[u] = rect[0] + du * (i + 0.5);
      center[v] = rect[2] + dv * (j + 0.5);
      size[a] = PANEL_DEPTH;
      size[u] = Math.max(du - SEAM, 0.002);
      size[v] = Math.max(dv - SEAM, 0.002);
      panels.push({ role, center, size });
    }
  }
  return panels;
}

// ---------- scene construction ----------

function buildShell(level, mats, root, disposables) {
  const groups = new Map();
  for (const region of shellRegions(level)) {
    for (const p of tilePanels(region)) {
      const key = `${p.role}|${p.size.map((x) => x.toFixed(3)).join('|')}`;
      if (!groups.has(key)) groups.set(key, { ...p, centers: [] });
      groups.get(key).centers.push(p.center);
    }
  }
  const m4 = new THREE.Matrix4();
  for (const g of groups.values()) {
    const r = Math.min(BEVEL, ...g.size.map((s) => s / 2.5));
    const geo = boxUV(new RoundedBoxGeometry(...g.size, 1, r), MATERIAL_SPECS[g.role].tile);
    const mesh = new THREE.InstancedMesh(geo, mats[g.role], g.centers.length);
    g.centers.forEach((c, i) => mesh.setMatrixAt(i, m4.makeTranslation(...c)));
    mesh.name = `shell.${g.role}`;
    mesh.userData.shell = g.role;
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
    disposables.push(geo);
  }
  // dark backing behind the seams: each solid shrunk by the panel depth
  for (const s of level.solids) {
    const size = s.min.map((v, k) => Math.max(s.max[k] - v - 2 * PANEL_DEPTH, 0.001));
    const geo = new THREE.BoxGeometry(...size);
    const mesh = new THREE.Mesh(geo, mats.seam);
    mesh.position.set(...s.min.map((v, k) => (v + s.max[k]) / 2));
    mesh.name = `backing.${s.id}`;
    mesh.userData.shell = 'seam';
    mesh.receiveShadow = true;
    root.add(mesh);
    disposables.push(geo);
  }
}

function decor(root, mesh, name) {
  mesh.name = name;
  mesh.userData.decor = true;
  mesh.castShadow = mesh.receiveShadow = true;
  root.add(mesh);
  return mesh;
}

// Overhead luminous bay broken by ribs, sized from the room's ceiling solid.
function buildCeiling(level, mats, root, disposables) {
  const c = level.solids.find((s) => s.id === 'ceiling');
  if (!c) return;
  const y = c.min[1], x0 = -7.9, x1 = 7.9, z0 = -9.9, z1 = 10.9;
  const ribGeo = boxUV(new RoundedBoxGeometry(x1 - x0, 0.6, 0.3, 2, 0.02), 1);
  const lightMat = new THREE.MeshStandardMaterial({ name: 'ceilingLight', color: 0xffffff, emissive: 0xf4f7ff, emissiveIntensity: 2.2 });
  disposables.push(ribGeo, lightMat);
  const step = 3;
  const n = Math.floor((z1 - z0) / step);
  for (let i = 0; i <= n; i++) {
    const z = z0 + 0.15 + ((z1 - z0 - 0.3) * i) / n;
    decor(root, new THREE.Mesh(ribGeo, mats.machine), `ceiling.rib${i}`).position.set(0, y - 0.3, z);
    if (i < n) {
      const gap = (z1 - z0 - 0.3) / n - 0.3;
      const geo = new THREE.BoxGeometry(x1 - x0 - 1.2, 0.04, gap - 0.5);
      disposables.push(geo);
      const l = decor(root, new THREE.Mesh(geo, lightMat), `ceiling.light${i}`);
      l.castShadow = false;
      l.position.set(0, y - 0.03, z + 0.15 + gap / 2);
    }
  }
}

// Inset service pipes and brackets along both trench walls, inside the hazard volume.
function buildTrench(level, mats, root, disposables) {
  const hz = level.triggers.find((t) => t.kind === 'hazard');
  if (!hz) return null;
  const [x0, , z0] = hz.min, [x1, , z1] = hz.max;
  const pipeGeo = new THREE.CylinderGeometry(0.11, 0.11, x1 - x0 - 0.1, 20);
  pipeGeo.rotateZ(Math.PI / 2);
  const bracketGeo = boxUV(new RoundedBoxGeometry(0.12, 0.9, 0.34, 2, 0.01), 1);
  disposables.push(pipeGeo, bracketGeo);
  for (const [side, z] of [[1, z1 - 0.2], [-1, z0 + 0.2]]) {
    for (const [i, y] of [[0, -0.75], [1, -1.15]]) {
      decor(root, new THREE.Mesh(pipeGeo, mats.machine), `trench.pipe${side > 0 ? 'S' : 'N'}${i}`).position.set((x0 + x1) / 2, y, z);
    }
    for (let x = x0 + 1; x < x1; x += 2) {
      decor(root, new THREE.Mesh(bracketGeo, mats.trim), `trench.bracket`).position.set(x, -0.95, z + side * 0.03);
    }
  }
  // water: separate transparent pass (renderOrder) so portal compositing can treat it apart
  const waterY = hz.max[1];
  const waterGeo = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = new THREE.MeshStandardMaterial({ name: 'water', color: 0x0b2229, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.9, depthWrite: false });
  disposables.push(waterGeo, waterMat);
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.name = 'trench.water';
  water.userData.pass = 'water';
  water.renderOrder = 1;
  water.receiveShadow = true;
  water.position.set((x0 + x1) / 2, waterY, (z0 + z1) / 2);
  root.add(water);
  return water;
}

function buildLights(level, root) {
  const lights = [];
  const add = (l, name) => { l.name = name; root.add(l); lights.push(l); return l; };
  add(new THREE.HemisphereLight(0xe6edf5, 0x3a3d42, 2.2), 'light.bounce');
  const key = add(new THREE.DirectionalLight(0xf6f8ff, 3.2), 'light.overhead');
  key.position.set(3, 24, 5);
  key.target.position.set(0, 0, -1);
  root.add(key.target);
  key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 50 });
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  const service = add(new THREE.PointLight(0x86b4ff, 18, 14, 2), 'light.trench');
  service.position.set(0, -0.6, -1);
  const spot = (pos, target, name) => {
    const s = add(new THREE.SpotLight(0xfff1dc, 60, 12, 0.45, 0.7, 2), name);
    s.position.set(...pos);
    s.target.position.set(...target);
    root.add(s.target);
  };
  const p = level.pad.position, d = level.door.position;
  spot([p[0], 8.4, p[2] + 1], p, 'light.pad');
  spot([d[0], 8.4, d[2] + 3], [d[0], d[1] + 1.5, d[2]], 'light.door');
  return lights;
}

// Six named review views (docs/production.md "Lighting review"), as eye position + look target.
export function cameraBookmarks(level) {
  const eye = 1.62;
  const host = Object.fromEntries(level.hosts.map((h) => [h.id, h.center]));
  const [sx, sy, sz] = level.spawn.position;
  const [px, py, pz] = level.pad.position;
  const [dx, dy, dz] = level.door.position;
  const A = host.A, B = host.B;
  return {
    spawn: { position: [sx, sy + eye, sz], target: B },
    grazingPanel: { position: [A[0] + 2.6, A[1] + 0.1, A[2] + 0.5], target: [A[0] - 2, A[1], A[2]] },
    pairOverTrench: { position: [6.5, eye, 8.5], target: [-1, 1.5, -4] },
    carriedCell: { position: [px + 1.2, py + eye, pz + 2.2], target: [px, py + 0.4, pz] },
    seamCrossing: { position: [A[0] + 0.6, eye, A[2] + 2.4], target: A },
    poweredExit: { position: [dx + 2.5, dy + eye, dz + 5], target: [dx, dy + 1.5, dz] },
  };
}

/**
 * createChamber(scene, level, opts) builds the dressed room from the shared level data.
 * opts.loadTexture(url) → THREE.Texture (default TextureLoader); opts.renderer enables a PMREM room environment.
 * Returns { root, update(snapshot, dt), cellMesh, doorMeshes, padMesh, water, bookmarks, materials, dispose() }.
 */
export function createChamber(scene, level, opts = {}) {
  const root = new THREE.Group();
  root.name = 'chamber';
  const mats = createMaterials(opts.loadTexture);
  const disposables = [];
  buildShell(level, mats, root, disposables);
  buildCeiling(level, mats, root, disposables);
  const water = buildTrench(level, mats, root, disposables);
  buildLights(level, root);
  const props = createProps(level, mats);
  root.add(...props.groups);
  scene.add(root);

  const prevEnv = scene.environment;
  let envTarget = null;
  if (opts.renderer) {
    const pmrem = new THREE.PMREMGenerator(opts.renderer);
    envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    pmrem.dispose();
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.6;
  }

  return {
    root,
    cellMesh: props.cell,
    doorMeshes: props.doorLeaves,
    padMesh: props.padPlate,
    water,
    bookmarks: cameraBookmarks(level),
    materials: mats,
    update(snapshot /* , dt: cosmetic motion hook, unused so far */) {
      props.update(snapshot);
    },
    dispose() {
      scene.remove(root);
      const seen = new Set(disposables);
      root.traverse((o) => {
        if (o.geometry) seen.add(o.geometry);
        if (o.material) seen.add(o.material);
        o.dispose?.(); // lights and shadow maps
      });
      for (const t of mats.textures) seen.add(t);
      for (const m of Object.values(mats)) if (m.isMaterial) seen.add(m);
      for (const d of seen) d.dispose();
      if (envTarget) { envTarget.dispose(); scene.environment = prevEnv; }
    },
  };
}
