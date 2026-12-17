import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { createMaterials, MATERIAL_SPECS } from './materials.js';
import { createProps, PAD_SOCKET, DOOR_SLOT } from './props.js';
import { dressingPlacements, loadDressing, HDRI } from './dressing.js';
import { buildGlass } from './glass.js';
import { createSignage } from './signage.js';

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
    if (solid.surface === 'glass' || solid.surface === 'prop') continue; // rendered by their own modules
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

// One merged mesh per role. UVs are baked from world position, so the texture flows across
// panels instead of repeating identically on each one.
function buildShell(level, mats, root, disposables) {
  const byRole = new Map();
  for (const region of shellRegions(level)) {
    for (const p of tilePanels(region)) {
      const r = Math.min(BEVEL, ...p.size.map((s) => s / 2.5));
      const g = new RoundedBoxGeometry(...p.size, 1, r).translate(...p.center);
      if (!byRole.has(p.role)) byRole.set(p.role, []);
      byRole.get(p.role).push(g);
    }
  }
  for (const [role, parts] of byRole) {
    const geo = boxUV(mergeGeometries(parts), MATERIAL_SPECS[role].tile);
    parts.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(geo, mats[role]);
    mesh.name = `shell.${role}`;
    mesh.userData.shell = role;
    // The directional key models light arriving through the luminous roof.
    // Keep the opaque vestibule roof casting via its backing below.
    mesh.castShadow = role !== 'ceiling';
    mesh.receiveShadow = true;
    root.add(mesh);
    disposables.push(geo);
  }
  // dark backing behind the seams: each solid shrunk by the panel depth
  for (const s of level.solids) {
    if (s.surface === 'glass' || s.surface === 'prop') continue;
    const size = s.min.map((v, k) => Math.max(s.max[k] - v - 2 * PANEL_DEPTH, 0.001));
    const geo = new THREE.BoxGeometry(...size);
    const mesh = new THREE.Mesh(geo, mats.seam);
    mesh.position.set(...s.min.map((v, k) => (v + s.max[k]) / 2));
    mesh.name = `backing.${s.id}`;
    mesh.castShadow = s.surface === 'ceiling' && s.id !== 'ceiling';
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
  const lightMat = new THREE.MeshBasicMaterial({ name: 'ceilingLight', color: 0xf4f7ff, vertexColors: true });
  disposables.push(ribGeo, lightMat);
  const step = 3;
  const n = Math.floor((z1 - z0) / step);
  for (let i = 0; i <= n; i++) {
    const z = z0 + 0.15 + ((z1 - z0 - 0.3) * i) / n;
    decor(root, new THREE.Mesh(ribGeo, mats.machine), `ceiling.rib${i}`).position.set(0, y - 0.3, z);
    if (i < n) {
      const gap = (z1 - z0 - 0.3) / n - 0.3;
      // Let the diffuser fall off near the housing and towards the entry.
      // These linear intensities only affect the visible fixture, not the key.
      const w = x1 - x0 - 1.2, d = gap - 0.5;
      const geo = new THREE.BoxGeometry(w, 0.04, d, 16, 1, 6);
      const pos = geo.attributes.position, colors = [];
      for (let j = 0; j < pos.count; j++) {
        const u = 2 * pos.getX(j) / w, v = 2 * pos.getZ(j) / d;
        const intensity = (2.5 - 1.2 * i / n) * (1 - 0.64 * u ** 4) * (1 - 0.45 * v ** 4);
        colors.push(intensity, intensity, intensity);
      }
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      disposables.push(geo);
      const l = decor(root, new THREE.Mesh(geo, lightMat), `ceiling.light${i}`);
      l.castShadow = false;
      l.position.set(0, y - 0.03, z + 0.15 + gap / 2);
    }
  }
}

// Water surface over the trench hazard. Pipes and lights come from the sourced kits (dressing.js).
function buildTrench(level, root, disposables) {
  const hz = level.triggers.find((t) => t.kind === 'hazard');
  if (!hz) return null;
  const [x0, , z0] = hz.min, [x1, , z1] = hz.max;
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
  add(new THREE.HemisphereLight(0xe6edf5, 0x555457, 1.35), 'light.bounce');
  const key = add(new THREE.DirectionalLight(0xf6f8ff, 3.6), 'light.overhead');
  key.position.set(3, 24, 7);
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
 * opts.loadTexture(url) → THREE.Texture (default TextureLoader).
 * opts.loadModel(url) → Promise<gltf> (default GLTFLoader); pass null to skip sourced dressing (tests).
 * opts.renderer enables the HDRI environment (PMREM). Paths are relative to game/index.html.
 * Returns { root, ready, update(snapshot, dt), cellMesh, doorMeshes, padMesh, water, glass, signage, bookmarks, materials, dispose() }.
 * opts.low skips the signage halo, light and extra glitch taps.
 * `ready` resolves once kits and the HDRI are in; the room is usable before that.
 */
export function createChamber(scene, level, opts = {}) {
  const root = new THREE.Group();
  root.name = 'chamber';
  const mats = createMaterials(opts.loadTexture);
  const disposables = [];
  buildShell(level, mats, root, disposables);
  buildCeiling(level, mats, root, disposables);
  const water = buildTrench(level, root, disposables);
  const glass = buildGlass(level, mats, root, disposables);
  buildLights(level, root);
  const props = createProps(level, mats);
  root.add(...props.groups);
  // relay.js sets shadowMap.enabled = !low before building the chamber; use that unless told
  const low = opts.low ?? (opts.renderer ? !opts.renderer.shadowMap.enabled : false);
  const signage = createSignage(level, { low, materials: mats });
  root.add(signage.group);
  const signFrame = { events: null, dt: 0, time: 0 };
  scene.add(root);

  const prevEnv = scene.environment;
  const prevIntensity = scene.environmentIntensity;
  let envTarget = null, disposed = false;
  const loadModel = opts.loadModel === undefined ? (url) => new GLTFLoader().loadAsync(url) : opts.loadModel;
  const ready = Promise.all([
    loadModel ? loadDressing(root, dressingPlacements(level), loadModel) : [],
    opts.renderer && new HDRLoader().loadAsync(HDRI).then((hdr) => {
      if (disposed) return hdr.dispose();
      const pmrem = new THREE.PMREMGenerator(opts.renderer);
      envTarget = pmrem.fromEquirectangular(hdr);
      pmrem.dispose();
      hdr.dispose();
      scene.environment = envTarget.texture;
      scene.environmentIntensity = 0.5;
    }),
  ]);

  return {
    root,
    ready,
    cellMesh: props.cell,
    doorMeshes: props.doorLeaves,
    padMesh: props.padPlate,
    water,
    glass,
    signage,
    bookmarks: cameraBookmarks(level),
    materials: mats,
    update(snapshot, dt = 0) {
      props.update(snapshot);
      signFrame.dt = dt;
      signFrame.time += dt;
      signFrame.events = snapshot?.events ?? null;
      signage.update(snapshot, signFrame);
    },
    dispose() {
      disposed = true;
      scene.remove(root);
      signage.dispose();
      const seen = new Set(disposables);
      root.traverse((o) => {
        if (o.geometry) seen.add(o.geometry);
        for (const m of [o.material ?? []].flat()) seen.add(m); // glass meshes carry a material array
        o.dispose?.(); // lights and shadow maps
      });
      for (const t of mats.textures) seen.add(t);
      for (const m of Object.values(mats)) if (m.isMaterial) seen.add(m);
      for (const d of seen) d.dispose();
      if (envTarget) {
        if (scene.environment === envTarget.texture) {
          scene.environment = prevEnv;
          scene.environmentIntensity = prevIntensity;
        }
        envTarget.dispose();
      }
    },
  };
}
