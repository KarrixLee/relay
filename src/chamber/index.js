import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { createMaterials, MATERIAL_SPECS } from './materials.js';
import { createProps, buildTrail, PAD_SOCKET, DOOR_SLOT } from './props.js';
import { zoneAt } from '../level.js';
import { dressingPlacements, loadDressing, HDRI } from './dressing.js';
import { buildGlass } from './glass.js';
import { createSignage } from './signage.js';
import { createDecals } from './decals.js';
import { createLabKit, kitFaces, flickerLevel } from './labKit.js';
import { createTidyLab } from './spillwayLab.js';

// Visual shell rules. Every panel front face sits exactly on a solid face; seams are recesses.
export const PANEL_DEPTH = 0.05; // panel thickness; the dark backing box sits this far behind
const SEAM = 0.014; // joint width between panels
const BEVEL = 0.008;
const TRIM_BAND = 0.1; // contrasting border around every host
const PANEL_SIZE = { host: 2, wall: 1, trim: 1, deck: 1, trench: 2, ceiling: 2.5 };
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
// Faces the lab kit dresses (level.spaces) are left to it: the shell keeps hosts, trims and the rest.
function buildShell(level, mats, root, disposables) {
  const byRole = new Map();
  const kit = Map.groupBy(level.spaces ? kitFaces(level) : [], (f) => `${f.solid.id}:${f.a}:${f.sign}`);
  const regions = shellRegions(level).flatMap((r) => {
    let rects = [r.rect];
    for (const f of kit.get(`${r.solid}:${r.axis}:${r.sign}`) ?? []) rects = rects.flatMap((x) => splitRect(x, f.rect).outside);
    return rects.map((rect) => ({ ...r, rect }));
  });
  for (const region of regions) {
    for (const p of tilePanels(region)) {
      const r = Math.min(BEVEL, ...p.size.map((s) => s / 2.5));
      // the 1 m wall grid has ~4x the panels: plain boxes keep its triangle count flat
      const g = (p.role === 'wall' ? new THREE.BoxGeometry(...p.size) : new RoundedBoxGeometry(...p.size, 1, r)).translate(...p.center);
      // Damage follows the damp trench walls and the broken overhead bays.
      // Keep the white host panels and indicator surrounds free of damage.
      const [x,y,z] = p.center;
      const damp = !level.spaces && Math.abs(x) > 7.9 && z > -4 && z < 2 && y < 1.7 + .6 * Math.sin(z * 2);
      const cracked = !level.spaces && ((z < -9.95 && y > 6.4 + Math.sin(x * 1.7) && x < 2.4) ||
        (x < -7.9 && Math.abs(z) < 2.8 && y > 4.3 + Math.cos(z * 1.6)) ||
        (x > 7.9 && z > 3 && z < 6.8 && y > 6 + Math.cos(z)));
      const role = p.role === 'wall' && (damp || cracked) ? 'spalled' : p.role;
      if (!byRole.has(role)) byRole.set(role, []);
      byRole.get(role).push(g);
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
  // dark backing behind the seams: each solid shrunk by the panel depth, merged (one draw for
  // the roofs that shade what's under them, one for the rest)
  // Kit-dressed solids get a deeper backing: the kit recesses coffers and troughs 14 cm into them.
  // With the lab kit the walls' backings cast instead of the kit's relief panels (a fraction of the
  // shadow-pass triangles); roofs never do there, the key comes through the luminous ceilings.
  const cast = (s) => (level.spaces ? s.surface !== 'ceiling' : s.surface === 'ceiling' && s.id !== 'ceiling');
  const dressed = new Set([...kit.values()].flat().map((f) => f.solid.id));
  for (const shade of [false, true]) {
    const parts = level.solids.filter((s) => s.surface !== 'glass' && s.surface !== 'prop' && cast(s) === shade)
      .map((s) => new THREE.BoxGeometry(...s.min.map((v, k) => Math.max(s.max[k] - v - 2 * (dressed.has(s.id) ? 0.16 : PANEL_DEPTH), 0.001)))
        .translate(...s.min.map((v, k) => (v + s.max[k]) / 2)));
    if (!parts.length) continue;
    const geo = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(geo, mats.seam);
    mesh.name = shade ? (level.spaces ? 'backing.walls' : 'backing.roofs') : 'backing';
    mesh.castShadow = shade;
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

// Seeded failing-tube schedule on the effect clock: step(dt) → level (1 = healthy). dt 0 freezes it.
// Bursts every 4–12 s, 80–600 ms long: a double blink, a brown-out dip or a buzzing flutter.
export function createFlicker(seed = 7) {
  let s = seed >>> 0;
  const rand = () => { // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const f = { time: 0, level: 1, start: 0, duration: 0, kind: 0 };
  const plan = (after) => {
    f.start = after + 4 + 8 * rand();
    f.duration = 0.08 + 0.52 * rand();
    f.kind = Math.floor(rand() * 3);
  };
  plan(0);
  f.step = (dt = 0) => {
    f.time += dt;
    while (f.time > f.start + f.duration) plan(f.start + f.duration);
    const p = (f.time - f.start) / f.duration;
    if (p < 0) f.level = 1;
    else if (f.kind === 0) f.level = p < 0.3 || (p > 0.55 && p < 0.8) ? 0.15 : 1;
    else if (f.kind === 1) f.level = 1 - 0.5 * Math.sin(Math.PI * p);
    else f.level = 0.55 + 0.45 * Math.abs(Math.cos(f.time * 41));
    return f.level;
  };
  return f;
}

const CEILING_TILE = 0.6; // nominal drop-in tile pitch (m)
const LAMP = 0.9, FAILING_AT = [-5, 9, -7]; // kit light troughs: brightness; the one that fails (over the power deck)
const FLICKER_AT = [-6, 9.2]; // south-west corner: away from the hosts and the plate-to-door path
const AGING_AT = [6.5, 9]; // south-east corner: one tired, warmer tube with a dark end

// Ribbed ceiling with a grid of small acoustic tiles in each bay; a sparse pattern of the tiles
// are diffuser panels. Three merged meshes: tiles, lit panels, and the one failing panel.
// → { flickerTile, flickerAt: [x, y, z] }
function buildCeiling(level, mats, root, disposables) {
  const c = level.solids.find((s) => s.id === 'ceiling');
  if (!c) return null;
  const y = c.min[1], x0 = -7.9, x1 = 7.9, z0 = -9.9, z1 = 10.9;
  const ribGeo = boxUV(new RoundedBoxGeometry(x1 - x0, 0.6, 0.3, 2, 0.02), 1);
  const litMat = new THREE.MeshBasicMaterial({ name: 'ceilingLight', color: 0xf2f6ff, vertexColors: true });
  litMat.color.multiplyScalar(2.2);
  const flickerMat = new THREE.MeshBasicMaterial({ name: 'ceilingLightFailing', color: litMat.color.clone() });
  flickerMat.userData.base = litMat.color.clone();
  disposables.push(ribGeo, litMat, flickerMat);
  const tiles = [], lit = [], failing = [];
  const trunk = level.dispenser.position;
  const n = Math.floor((z1 - z0) / 3);
  const nx = Math.round((x1 - x0) / CEILING_TILE), px = (x1 - x0) / nx;
  const best = { flicker: [Infinity], aging: [Infinity] };
  const cells = [];
  for (let i = 0; i <= n; i++) {
    const z = z0 + 0.15 + ((z1 - z0 - 0.3) * i) / n;
    decor(root, new THREE.Mesh(ribGeo, mats.machine), `ceiling.rib${i}`).position.set(0, y - 0.3, z);
    if (i === n) break;
    const b0 = z + 0.15, b1 = z0 + 0.15 + ((z1 - z0 - 0.3) * (i + 1)) / n - 0.15;
    const nz = Math.round((b1 - b0) / CEILING_TILE), pz = (b1 - b0) / nz;
    for (let a = 0; a < nx; a++) {
      for (let b = 0; b < nz; b++) {
        const cx = x0 + px * (a + 0.5), cz = b0 + pz * (b + 0.5);
        // diffusers: two staggered rows per bay, clear of the dispenser trunk
        const isLit = (b === 1 || b === nz - 2) && (a + 2 * b + i) % 4 === 1 && Math.hypot(cx - trunk[0], cz - trunk[2]) > 0.9;
        const cell = { cx, cz, w: px - 0.03, d: pz - 0.03, isLit };
        cells.push(cell);
        if (!isLit) continue;
        for (const [k, at] of [['flicker', FLICKER_AT], ['aging', AGING_AT]]) {
          const dist = Math.hypot(cx - at[0], cz - at[1]);
          if (dist < best[k][0]) best[k] = [dist, cell];
        }
      }
    }
  }
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const cell of cells) {
    const { cx, cz, w, d } = cell;
    if (cell.isLit) {
      // diffuser sits 2 cm recessed in its own grid cell
      const g = new THREE.BoxGeometry(w, 0.02, d, 6, 1, 6).translate(cx, y - 0.02, cz);
      const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
      const aging = cell === best.aging[1];
      for (let j = 0; j < pos.count; j++) {
        const u = (pos.getX(j) - cx) / w + 0.5, v = (pos.getZ(j) - cz) / d + 0.5; // 0..1 across the diffuser
        const edge = (1 - (2 * u - 1) ** 6) * (1 - (2 * v - 1) ** 6); // soft fall-off into the frame
        const k = (aging ? 0.25 + 0.4 * u : 1) * (0.55 + 0.45 * edge);
        col.set(aging ? [k * 1.05, k * 0.93, k * 0.74] : [k, k, k], j * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      (cell === best.flicker[1] ? failing : lit).push(g);
    } else {
      // acoustic tile: one random cell of the 6x6 texture so the speckle never repeats in step
      const g = new THREE.BoxGeometry(w, 0.05, d).translate(cx, y - 0.025, cz);
      const uv = g.attributes.uv, cu = Math.floor(rnd() * 6), cv = Math.floor(rnd() * 6);
      for (let j = 0; j < uv.count; j++) uv.setXY(j, (cu + 0.04 + uv.getX(j) * 0.92) / 6, (cv + 0.04 + uv.getY(j) * 0.92) / 6);
      tiles.push(g);
    }
  }
  const merged = (parts, mat, name) => {
    const geo = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    disposables.push(geo);
    const m = decor(root, new THREE.Mesh(geo, mat), name);
    m.castShadow = false;
    return m;
  };
  merged(tiles, mats.ceilingTile, 'ceiling.tiles');
  merged(lit, litMat, 'ceiling.lights');
  const flickerTile = merged(failing, flickerMat, 'ceiling.failing');
  flickerTile.geometry.deleteAttribute('color');
  const f = best.flicker[1];
  return { flickerTile, flickerAt: [f.cx, y - 0.1, f.cz] };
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

function buildLights(level, root, ceiling) {
  const lights = [];
  const add = (l, name) => { l.name = name; root.add(l); lights.push(l); return l; };
  // sky term as before (the floor keeps its look); brighter ground term for the bounce off the
  // pale walls onto the tiled ceiling
  add(new THREE.HemisphereLight(0xd9eaff, 0x778394, 1.08), 'light.bounce');
  const key = add(new THREE.DirectionalLight(0xfff2db, 4.1), 'light.overhead');
  key.position.set(8, 24, 9);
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
  // the failing ceiling panel's own throw; only its intensity changes at runtime
  if (ceiling) {
    const f = add(new THREE.SpotLight(0xe8f0ff, 160, 16, 0.55, 0.9, 2), 'light.failing');
    f.position.set(...ceiling.flickerAt);
    f.target.position.set(ceiling.flickerAt[0], 0, ceiling.flickerAt[2]);
    root.add(f.target);
  }
  return lights;
}

// Tutorial guide: floor dots along level.guide's polylines (one per beat). Dots up to the end of
// the current beat glow teal; the rest wait, dim. The beat follows the space the player is in.
const GUIDE_STEP = 0.5, GUIDE_BEATS = { lobby: 1, lab: 1, gallery: 2, bay: 3, deck: 3 };
function buildGuide(level, mats) {
  const pts = [], ends = [];
  for (const line of level.guide) {
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, b] = [line[i], line[i + 1]], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / GUIDE_STEP));
      for (let k = i ? 1 : 0; k <= n; k++) pts.push(a.map((v, j) => v + ((b[j] - v) * k) / n));
    }
    ends.push(pts.length);
  }
  const trail = buildTrail(pts, mats);
  trail.group.name = 'indicator.guide';
  for (const o of trail.group.children) o.name = o.name.replace('trail', 'guide');
  trail.uniforms.uIdle.value.setRGB(0.05, 0.07, 0.08);
  trail.uniforms.uOn.value.setRGB(0.16, 0.95, 1.0);
  let beat = 1;
  return {
    trail, ends,
    update(s, dt) {
      const z = s?.player?.position && zoneAt(level, s.player.position);
      beat = GUIDE_BEATS[z] ?? beat; // between spaces (mid-portal, mid-drop) it holds
      const p = trail.uniforms.uProgress, target = ends[beat - 1];
      p.value = target > p.value ? Math.min(target, p.value + 14 * dt) : target;
      trail.uniforms.uHead.value = target > p.value ? 1 : 0;
    },
  };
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
 * Returns { root, ready, update(snapshot, dt), cellMesh, doorMeshes, padMesh, water, glass, signage, bookmarks, materials, flicker, dispose() }.
 * opts.low skips the signage halo, light and extra glitch taps.
 * update's dt drives cosmetic motion (signage, trail sequence, failing ceiling panel); dt 0 freezes it.
 * `ready` resolves once kits and the HDRI are in; the room is usable before that.
 */
export function createChamber(scene, level, opts = {}) {
  const root = new THREE.Group();
  root.name = 'chamber';
  const mats = createMaterials(opts.loadTexture);
  const disposables = [];
  buildShell(level, mats, root, disposables);
  // relay.js sets shadowMap.enabled = !low before building the chamber; use that unless told
  const low = opts.low ?? (opts.renderer ? !opts.renderer.shadowMap.enabled : false);
  // With level.spaces the lab kit dresses the rooms (and their ceilings); the old tiled ceiling
  // is for kit-less levels. One kit trough, over the power deck, is the failing light.
  let failingAt = null;
  const kit = level.spaces ? createLabKit(level, { materials: mats, low, loadTexture: opts.loadTexture, loadModel: null,
    lamp: () => LAMP,
    flicker: (p) => { const hit = !failingAt && Math.hypot(p[0] - FAILING_AT[0], p[2] - FAILING_AT[2]) < 1.4; if (hit) failingAt = p; return hit; },
  }) : null;
  if (kit) {
    root.add(kit.root);
    // the luminous-roof key light comes through the lids; the walls' backings shade
    kit.root.traverse((o) => { if (['kit.ceiling', 'kit.panel', 'kit.trim'].includes(o.name)) o.castShadow = false; }); // backing.walls shades instead
  }
  const tidy = level.spaces ? createTidyLab(level, mats) : null;
  if (tidy) root.add(tidy.root);
  const guide = level.guide ? buildGuide(level, mats) : null;
  if (guide) root.add(guide.trail.group);
  const ceiling = kit ? (failingAt && { flickerTile: null, flickerAt: [failingAt[0], failingAt[1] - 0.15, failingAt[2]] }) : buildCeiling(level, mats, root, disposables);
  const water = buildTrench(level, root, disposables);
  const glass = buildGlass(level, mats, root, disposables);
  const lights = buildLights(level, root, ceiling);
  const flicker = createFlicker();
  const failingLight = lights.find((l) => l.name === 'light.failing');
  const failingBase = failingLight?.intensity;
  if (opts.renderer) opts.renderer.localClippingEnabled = true; // sliding door pockets
  const props = createProps(level, mats, { loadModel: opts.loadModel });
  root.add(...props.groups);
  const signage = createSignage(level, { low, materials: mats });
  root.add(signage.group);
  const signFrame = { events: null, dt: 0, time: 0 };
  const decals = createDecals(level);
  root.add(decals);
  disposables.push(decals.material.map);
  scene.add(root);

  const prevEnv = scene.environment;
  const prevIntensity = scene.environmentIntensity;
  let envTarget = null, disposed = false;
  const loadModel = opts.loadModel === undefined ? (url) => new GLTFLoader().loadAsync(url) : opts.loadModel;
  const ready = Promise.all([
    props.ready,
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

  const api = {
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
    flicker, // exposed for tests and capture tools
    kit,
    // calm: the failing panel holds steady (src/story.js lets it go late in a run)
    calm: false, lamps: 1,
    update(snapshot, dt = 0) {
      signFrame.dt = dt;
      signFrame.time += dt;
      signFrame.events = snapshot?.events ?? null;
      signage.update(snapshot, signFrame);
      props.update(snapshot, dt);
      tidy?.update(dt);
      guide?.update(snapshot, dt);
      if (kit) kit.materials.lamp.color.setScalar(api.lamps); // the lamps ignore exposure: a blackout dims them here
      if (!ceiling) return;
      const k = (api.calm ? 1 : flicker.step(dt)) * api.lamps;
      if (kit) { kit.update(dt); kit.materials.flicker.color.setScalar(k * LAMP); }
      else {
        const m = ceiling.flickerTile.material;
        m.color.copy(m.userData.base).multiplyScalar(k);
      }
      failingLight.intensity = failingBase * k;
    },
    dispose() {
      disposed = true;
      scene.remove(root);
      signage.dispose();
      props.dispose?.();
      kit?.dispose();
      tidy?.dispose();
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
  return api;
}
