import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { createMaterials, MATERIAL_SPECS } from './materials.js';
import { buildCell, buildDoor } from './props.js';
import { boxUV } from './index.js';
import { HDRI } from './dressing.js';
import { createGlassMaterial, GLASS_RENDER_ORDER } from './glass.js';

// Blockout renderer for chamber 2 (src/level2.js): plain boxes per solid, merged by material,
// a breached hull open to space, and Relay's own housings for the beam and paint machinery.
// Render only: the sim keeps every solid (ceiling, glass) as a barrier, holes here are visual.

const HOST_INSET = 0.004; // host faces are recessed this much so the white plate sits flush
const HOST_BAND = 0.08; // trim border around each host, clipped to its solid's face
const CEIL = { x: [-10, 10], z: [-20, 12], tile: 4 };
const BROKEN_TILES = [[1, 5], [1, 3], [3, 1]]; // [ix, iz] of the 4 m ceiling tiles torn open
const SUN = new THREE.Vector3(-0.35, 0.9, 0.15).normalize(); // light pours in through the holes
const PLANET = new THREE.Vector3(-0.75, -0.5, -0.45).normalize(); // low west: window and pit
const PLANET_R = 0.3; // angular radius (rad)
const SKY_R = 90, STAR_R = 85; // inside relay's camera far plane (100)
const IDLE = new THREE.Color(0x5a1410), POWERED = new THREE.Color(0x38ffc8);
const TINT = { bounce: 0x2f8cff, speed: 0xff8a1f };

const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const box = (min, max) => new THREE.BoxGeometry(...min.map((v, k) => max[k] - v)).translate(...min.map((v, k) => (v + max[k]) / 2));

// Shape in (u, v) = axes (n+1, n+2), extruded along axis n from `offset` by `depth`.
// Cyclic axes keep the winding, so front faces stay front faces.
function slab(shape, n, offset, depth) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
  const u = (n + 1) % 3, v = (n + 2) % 3;
  for (const name of ['position', 'normal']) {
    const a = g.attributes[name];
    for (let i = 0; i < a.count; i++) {
      const w = [0, 0, 0];
      w[u] = a.getX(i); w[v] = a.getY(i); w[n] = a.getZ(i) + (name === 'position' ? offset : 0);
      a.setXYZ(i, ...w);
    }
  }
  return g;
}

// A pane filling rect [u0, u1, v0, v1] with a jagged hole: alternating shard tips and
// valleys around a star-shaped outline, so the polygon never self-intersects.
export function brokenPane(rect, rnd, minIn, maxIn, points = 36) {
  const [u0, u1, v0, v1] = rect;
  const shape = new THREE.Shape([[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map((p) => new THREE.Vector2(...p)));
  const cu = (u0 + u1) / 2 + (rnd() - 0.5) * 0.2 * (u1 - u0), cv = (v0 + v1) / 2 + (rnd() - 0.5) * 0.2 * (v1 - v0);
  const hole = [];
  for (let i = 0; i < points; i++) {
    const a = ((i + 0.35 * (rnd() - 0.5)) / points) * Math.PI * 2, du = Math.cos(a), dv = Math.sin(a);
    const edge = Math.min(du > 1e-6 ? (u1 - cu) / du : du < -1e-6 ? (u0 - cu) / du : Infinity,
      dv > 1e-6 ? (v1 - cv) / dv : dv < -1e-6 ? (v0 - cv) / dv : Infinity);
    const inset = minIn + (maxIn - minIn) * (i % 2 ? 0.45 + 0.55 * rnd() : 0.15 * rnd());
    const r = Math.max(edge - inset, edge * 0.15);
    hole.push(new THREE.Vector2(cu + du * r, cv + dv * r));
  }
  shape.holes.push(new THREE.Path(hole));
  return shape;
}

// Torn plating hanging below height y0 in plane n = offset, along the other horizontal axis.
function teeth(n, offset, r0, r1, y0, rnd) {
  const V = (n + 1) % 3 === 1 ? (r, y) => new THREE.Vector2(y, r) : (r, y) => new THREE.Vector2(r, y);
  const out = [];
  for (let r = r0; r < r1 - 0.2;) {
    const w = Math.min(0.3 + rnd() * 0.6, r1 - r);
    const tip = V(r + w * (0.3 + 0.4 * rnd()), y0 - 0.2 - rnd() * 0.9);
    out.push(slab(new THREE.Shape([V(r, y0), V(r + w, y0), tip]), n, offset, 0.05));
    r += w;
  }
  return out;
}

// Housing parts in a local frame facing +Z, placed so z = 0 sits on `anchor` facing `dir`.
function place(parts, anchor, dir) {
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...dir).normalize());
  const m = new THREE.Matrix4().compose(new THREE.Vector3(...anchor), q, new THREE.Vector3(1, 1, 1));
  for (const [, g] of parts) g.applyMatrix4(m);
  return parts;
}
const alongZ = (g) => g.rotateX(Math.PI / 2); // cylinders and tori: axis y → z

// Normals in, winding flipped: the inside wall of a recess seen from its axis.
function inward(g) {
  const flat = g.toNonIndexed();
  g.dispose();
  for (const a of Object.values(flat.attributes)) {
    const n = a.itemSize, arr = a.array;
    for (let i = 0; i < a.count; i += 3) {
      for (let k = 0; k < n; k++) [arr[(i + 1) * n + k], arr[(i + 2) * n + k]] = [arr[(i + 2) * n + k], arr[(i + 1) * n + k]];
    }
  }
  const nrm = flat.attributes.normal.array;
  for (let i = 0; i < nrm.length; i++) nrm[i] = -nrm[i];
  return flat;
}
const rbox = (w, h, d, r, x, y, z) => new RoundedBoxGeometry(w, h, d, 2, r).translate(x, y, z);
const disc = (r, z, seg = 32) => new THREE.CircleGeometry(r, seg).translate(0, 0, z);
const ring = (r0, r1, z, seg = 32) => new THREE.RingGeometry(r0, r1, seg).translate(0, 0, z);
const tube = (r, z0, z1, seg = 32, open = false) => alongZ(new THREE.CylinderGeometry(r, r, z1 - z0, seg, 1, open)).translate(0, 0, (z0 + z1) / 2);
const screw = (x, y, z, r = 0.018) => [['trim', alongZ(new THREE.CylinderGeometry(r, r, 0.012, 12)).translate(x, y, z + 0.006)],
  ['seam', new THREE.PlaneGeometry(r * 1.6, r * 0.3).translate(x, y, z + 0.0125)]]; // slotted head
const lampDome = (x, y, z) => ['lamp', new THREE.SphereGeometry(0.016, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).translate(x, y, z)];

// Recessed dark glass behind a sooty lip and a thin bright rim the beam glow can sit on.
function lensParts(r, zFace, depth) {
  return [['machine', ring(r, r + 0.065, zFace, 40)],
    ['seam', ring(r - 0.002, r + 0.008, zFace + 0.0006, 40)],
    ['seam', inward(tube(r, zFace - depth, zFace, 40, true))],
    ['lens', disc(r, zFace - depth, 40)],
    ['trim', new THREE.TorusGeometry(r - 0.004, 0.004, 6, 40).translate(0, 0, zFace - depth + 0.002)]];
}

// Beam projector, local frame: +Z along the beam, z = 0 on the wall, y = 0 on the beam line.
// Heavy square rear body on a floor bracket, round nose with a heat-tinted band, recessed lens.
// floorY: local height of the floor (the bracket stands on it).
export function emitterParts(floorY = -0.45) {
  const p = [
    ['machine', rbox(0.52, 0.52, 0.03, 0.008, 0, 0, 0.015)], // wall plate
    ['coated', rbox(0.42, 0.42, 0.3, 0.025, 0, 0, 0.18)], // rear body z 0.03..0.33
    ['trim', tube(0.19, 0.33, 0.355, 40)], // light trim ring
    ['coated', alongZ(new THREE.CylinderGeometry(0.155, 0.19, 0.035, 40)).translate(0, 0, 0.3725)], // chamfer collar
    ['coated', tube(0.15, 0.39, 0.46, 40)], // nose
    ['heat', tube(0.151, 0.46, 0.51, 40)],
    ['machine', tube(0.158, 0.51, 0.54, 40)], // bezel barrel
    ...lensParts(0.09, 0.54, 0.028),
  ];
  for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) p.push(...screw(x * 0.23, y * 0.23, 0.03));
  // cooling fins over the top and both sides of the body
  for (let k = 0; k < 5; k++) {
    const z = 0.08 + k * 0.05;
    p.push(['machine', box([-0.17, 0.21, z - 0.006], [0.17, 0.245, z + 0.006])]);
    for (const sx of [-1, 1]) p.push(['machine', box(sx > 0 ? [0.21, -0.15, z - 0.006] : [-0.245, -0.15, z - 0.006], sx > 0 ? [0.245, 0.15, z + 0.006] : [-0.21, 0.15, z + 0.006])]);
  }
  // floor bracket: saddle under the body, two webs, a foot plate with four screws
  const top = -0.21, foot = floorY;
  p.push(['machine', box([-0.18, top - 0.02, 0.04], [0.18, top, 0.32])]);
  for (const x of [-0.14, 0.14]) {
    const yb = foot + 0.015, yt = top - 0.02; // gusset in (y, z), extruded along x
    const web = new THREE.Shape([[yb, 0.03], [yb, 0.34], [yt, 0.3], [yt, 0.05]].map((q) => new THREE.Vector2(...q)));
    p.push(['machine', slab(web, 0, x - 0.0125, 0.025)]);
  }
  p.push(['machine', rbox(0.4, 0.015, 0.34, 0.005, 0, foot + 0.0075, 0.19)]);
  for (const [x, z] of [[-0.16, 0.06], [0.16, 0.06], [-0.16, 0.32], [0.16, 0.32]]) {
    p.push(['trim', new THREE.CylinderGeometry(0.014, 0.014, 0.01, 10).translate(x, foot + 0.02, z)]);
  }
  // conduit from the body's side down into a floor gland
  const curve = new THREE.CatmullRomCurve3([[0.245, -0.08, 0.2], [0.3, -0.1, 0.22], [0.33, -0.25, 0.3], [0.34, foot + 0.04, 0.4]].map((q) => new THREE.Vector3(...q)));
  p.push(['seam', new THREE.TubeGeometry(curve, 16, 0.022, 10)],
    ['trim', new THREE.CylinderGeometry(0.03, 0.03, 0.03, 12).rotateZ(Math.PI / 2).translate(0.255, -0.08, 0.2)],
    ['machine', rbox(0.1, 0.03, 0.1, 0.006, 0.34, foot + 0.015, 0.4)]);
  p.push(lampDome(0.14, 0.15, 0.33)); // status lamp on the body's front shoulder
  return p;
}

// Receiver in the same family: wall plate with screws, a heavy ring housing with radial fins,
// heat-tinted and sooty inner lip, recessed dark target glass with a bright rim, and a conduit
// down the wall to the floor below (floorY, local).
export function receiverParts(radius, floorY) {
  const R = radius + 0.06, O = radius + 0.24;
  const p = [
    ['machine', rbox(2 * O + 0.3, 2 * O + 0.3, 0.04, 0.01, 0, 0, 0.02)],
    ['coated', tube(O, 0.04, 0.2, 48, true)],
    ['coated', ring(R, O, 0.2, 48)],
    ['trim', new THREE.TorusGeometry(O, 0.014, 6, 48).translate(0, 0, 0.2)],
    ['heat', inward(tube(R, 0.12, 0.2, 48, true))],
    ['seam', inward(tube(R, 0.06, 0.12, 48, true))],
    ['seam', ring(R - 0.004, R + 0.012, 0.2006, 48)],
    ['lens', disc(radius, 0.05, 48)],
    ['coated', ring(radius, R, 0.06, 48)],
    ['trim', new THREE.TorusGeometry(radius - 0.006, 0.006, 6, 48).translate(0, 0, 0.052)],
    ['trim', new THREE.TorusGeometry(radius * 0.5, 0.004, 6, 40).translate(0, 0, 0.051)],
  ];
  const c = O + 0.08;
  for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) p.push(...screw(x * c, y * c, 0.04, 0.026));
  for (let k = 0; k < 16; k++) p.push(['machine', box([-0.007, O, 0.05], [0.007, O + 0.07, 0.19]).rotateZ((k / 16) * Math.PI * 2)]);
  if (floorY != null && floorY < -O) {
    const x = 0.12, y0 = -O - 0.02;
    p.push(['seam', new THREE.CylinderGeometry(0.03, 0.03, y0 - floorY, 12).translate(x, (y0 + floorY) / 2, 0.07)],
      ['machine', rbox(0.12, 0.03, 0.12, 0.006, x, floorY + 0.015, 0.09)]);
    for (let y = y0 - 0.4; y > floorY + 0.2; y -= 0.6) p.push(['machine', box([x - 0.05, y - 0.02, 0.04], [x + 0.05, y + 0.02, 0.105])]);
  }
  p.push(lampDome(0, O + 0.14, 0.04));
  return p;
}

const tinted = (g, hex) => {
  const c = new THREE.Color(hex).multiplyScalar(1.4), n = g.attributes.position.count;
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => c.toArray()).flat(), 3));
  return g;
};

// Vertical feed tube from the ceiling down to the outlet, tinted by paint kind.
function tubeParts(pourer, top) {
  const [x, y, z] = pourer.position, hex = TINT[pourer.kind], len = top - y - 0.25;
  const p = [['coated', new THREE.CylinderGeometry(0.15, 0.15, len, 20).translate(x, y + 0.25 + len / 2, z)],
    ['machine', box([x - 0.32, top - 0.1, z - 0.32], [x + 0.32, top, z + 0.32])],
    ['machine', new THREE.CylinderGeometry(0.17, 0.23, 0.25, 20).translate(x, y + 0.125, z)],
    ['tint', tinted(new THREE.CircleGeometry(0.16, 20).rotateX(Math.PI / 2).translate(x, y - 0.001, z), hex)]];
  for (let k = 1; k * 1.4 < len; k++) p.push(['machine', new THREE.CylinderGeometry(0.19, 0.19, 0.08, 20).translate(x, y + 0.25 + k * 1.4, z)]);
  for (let k = 0; k < 3; k++) p.push(['tint', tinted(new THREE.CylinderGeometry(0.158, 0.158, 0.05, 20).translate(x, y + 0.45 + k * 0.2, z), hex)]);
  return p;
}

function hostRect(h, a) {
  const u = (a + 1) % 3, v = (a + 2) % 3;
  const ext = (k) => (Math.abs(h.right[k]) * h.width + Math.abs(h.up[k]) * h.height) / 2;
  return [h.center[u] - ext(u), h.center[u] + ext(u), h.center[v] - ext(v), h.center[v] + ext(v)];
}

// Shell, hosts, grate, ceiling, breach edges and machinery as [role, geometry] pairs.
export function blockoutParts(level) {
  const out = [];
  const put = (role, g) => out.push([role, g]);
  const rnd = rng(11);
  const ceilingTop = level.solids.find((s) => s.id === 'ceiling')?.min[1] ?? 10;
  for (const s of level.solids) {
    if (s.surface === 'glass' || s.surface === 'prop') continue; // props are collision for drawn machinery
    if (s.id === 'ceiling') continue; // tiled below, with holes
    if (s.surface === 'grate') {
      const [x0, y0, z0] = s.min, [x1, y1, z1] = s.max, f = 0.1;
      put('coated', box([x0, y0, z0], [x1, y1, z0 + f])); put('coated', box([x0, y0, z1 - f], [x1, y1, z1]));
      put('coated', box([x0, y0, z0 + f], [x0 + f, y1, z1 - f])); put('coated', box([x1 - f, y0, z0 + f], [x1, y1, z1 - f]));
      for (let x = x0 + 0.2; x < x1 - 0.15; x += 0.2) put('coated', box([x - 0.0125, y0, z0 + f], [x + 0.0125, y1, z1 - f]));
      for (let z = z0 + 0.8; z < z1 - 0.4; z += 0.8) put('coated', box([x0 + f, y0, z - 0.01], [x1 - f, y0 + 0.03, z + 0.01]));
      continue;
    }
    const min = [...s.min], max = [...s.max];
    for (const h of level.hosts.filter((h) => h.solid === s.id)) {
      const a = h.normal.findIndex((c) => c !== 0), sign = Math.sign(h.normal[a]);
      const plane = sign > 0 ? s.max[a] : s.min[a], back = plane - sign * HOST_INSET;
      if (sign > 0) max[a] = back; else min[a] = back;
      const u = (a + 1) % 3, v = (a + 2) % 3;
      const slabBox = (r, role) => {
        if (r[1] - r[0] < 1e-4 || r[3] - r[2] < 1e-4) return;
        const lo = [0, 0, 0], hi = [0, 0, 0];
        lo[a] = Math.min(plane, back); hi[a] = Math.max(plane, back);
        [lo[u], hi[u], lo[v], hi[v]] = r;
        put(role, box(lo, hi));
      };
      const hr = hostRect(h, a), face = [s.min[u], s.max[u], s.min[v], s.max[v]];
      const br = [Math.max(face[0], hr[0] - HOST_BAND), Math.min(face[1], hr[1] + HOST_BAND), Math.max(face[2], hr[2] - HOST_BAND), Math.min(face[3], hr[3] + HOST_BAND)];
      slabBox(hr, 'host');
      slabBox([br[0], br[1], br[2], hr[2]], 'trim'); slabBox([br[0], br[1], hr[3], br[3]], 'trim');
      slabBox([br[0], hr[0], hr[2], hr[3]], 'trim'); slabBox([hr[1], br[1], hr[2], hr[3]], 'trim');
      // rest of the face, so nothing sits recessed behind an open gap
      for (const r of [[face[0], face[1], face[2], br[2]], [face[0], face[1], br[3], face[3]], [face[0], br[0], br[2], br[3]], [br[1], face[1], br[2], br[3]]]) slabBox(r, s.surface);
    }
    put(s.surface, box(min, max));
  }

  // ceiling: 4 m tiles, a few torn open to space, with ribs along the grid lines
  const nx = (CEIL.x[1] - CEIL.x[0]) / CEIL.tile, nz = (CEIL.z[1] - CEIL.z[0]) / CEIL.tile;
  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) {
      const x0 = CEIL.x[0] + ix * CEIL.tile, z0 = CEIL.z[0] + iz * CEIL.tile;
      const broken = BROKEN_TILES.some(([a, b]) => a === ix && b === iz);
      if (broken) put('ceiling', slab(brokenPane([z0, z0 + CEIL.tile, x0, x0 + CEIL.tile], rnd, 0.05, 1.1, 28), 1, ceilingTop, 0.5));
      else put('ceiling', box([x0, ceilingTop, z0], [x0 + CEIL.tile, ceilingTop + 0.5, z0 + CEIL.tile]));
    }
  }
  for (let ix = 1; ix < nx; ix++) {
    const x = CEIL.x[0] + ix * CEIL.tile;
    put('machine', box([x - 0.12, ceilingTop - 0.3, CEIL.z[0]], [x + 0.12, ceilingTop, CEIL.z[1]]));
  }
  for (let iz = 1; iz < nz; iz++) {
    const z = CEIL.z[0] + iz * CEIL.tile;
    put('machine', box([CEIL.x[0], ceilingTop - 0.25, z - 0.1], [CEIL.x[1], ceilingTop, z + 0.1]));
  }

  // pit: torn hull plating hangs below the deck and wall edges around the breach
  const pit = { z0: -10, z1: -4, x0: -10, x1: 10, y: -3 };
  for (const g of [...teeth(2, pit.z1 - 0.05, pit.x0, pit.x1, pit.y, rnd), ...teeth(2, pit.z0, pit.x0, pit.x1, pit.y, rnd),
    ...teeth(0, pit.x0 - 0.05, pit.z0, pit.z1, pit.y, rnd), ...teeth(0, pit.x1, pit.z0, pit.z1, pit.y, rnd)]) put('machine', g);

  // window frame on the room side, around the breached glass
  const glass = level.solids.find((s) => s.surface === 'glass');
  if (glass) {
    const [gx, y0, z0] = [-10, glass.min[1], glass.min[2]], [y1, z1] = [glass.max[1], glass.max[2]], f = 0.14;
    put('machine', box([gx, y0 - f, z0 - f], [gx + 0.08, y0, z1 + f])); put('machine', box([gx, y1, z0 - f], [gx + 0.08, y1 + f, z1 + f]));
    put('machine', box([gx, y0, z0 - f], [gx + 0.08, y1, z0])); put('machine', box([gx, y0, z1], [gx + 0.08, y1, z1 + f]));
  }

  // door frame: jambs and header just outside the opening
  const d = level.door, dz = d.position[2] + d.depth / 2, [dx, dy] = d.position, w = d.width / 2;
  put('machine', box([dx - w - 0.2, dy, dz], [dx - w, dy + d.height + 0.2, dz + 0.1]));
  put('machine', box([dx + w, dy, dz], [dx + w + 0.2, dy + d.height + 0.2, dz + 0.1]));
  put('machine', box([dx - w, dy + d.height, dz], [dx + w, dy + d.height + 0.2, dz + 0.1]));

  // floor under a point: top of the highest deck below it
  const floorAt = ([x, y, z]) => Math.max(-Infinity, ...level.solids.filter((s) => s.surface === 'deck' && s.max[1] <= y &&
    x >= s.min[0] && x <= s.max[0] && z >= s.min[2] && z <= s.max[2]).map((s) => s.max[1]));
  for (const e of level.emitters ?? []) {
    const f = floorAt(e.position);
    out.push(...place(emitterParts(Number.isFinite(f) ? Math.max(f - e.position[1], -0.6) : -0.45), e.position.map((c, k) => c - e.direction[k] * 0.05), e.direction));
  }
  for (const r of level.receivers ?? []) {
    const f = floorAt(r.position.map((c, k) => c + r.normal[k] * 0.3));
    out.push(...place(receiverParts(r.radius ?? 0.6, Number.isFinite(f) ? f - r.position[1] : null), r.position.map((c, k) => c - r.normal[k] * 0.05), r.normal));
  }
  // power ring above the door; it shares the status lamps' material
  out.push(['lamp', new THREE.RingGeometry(0.2, 0.3, 40).translate(dx, dy + d.height + 0.6, dz + 0.01)]);
  for (const p of level.pourers ?? []) out.push(...tubeParts(p, ceilingTop));
  return out;
}

const SKY_VERT = `varying vec3 vDir;
void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const SKY_FRAG = `uniform vec3 uSun, uPlanet; uniform float uR; varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float band = exp(-pow(dot(d, vec3(0.28, 0.86, -0.42)) * 2.6, 2.0));
  float n = sin(d.x * 5.1 + sin(d.y * 3.7) * 1.6) * sin(d.z * 4.3 + sin(d.x * 6.1) * 1.2) * 0.5 + 0.5;
  float m = sin(d.y * 9.0 + d.z * 4.0 + n * 3.0) * 0.5 + 0.5;
  vec3 col = vec3(0.004, 0.006, 0.012) + band * (vec3(0.02, 0.035, 0.06) + n * n * vec3(0.12, 0.04, 0.16) + m * n * vec3(0.0, 0.07, 0.08));
  float s = max(dot(d, uSun), 0.0);
  col += vec3(1.0, 0.93, 0.82) * (pow(s, 3000.0) * 30.0 + pow(s, 60.0) * 0.2);
  vec3 atm = vec3(0.35, 0.6, 1.0);
  float b = dot(d, uPlanet), sr = sin(uR), disc = b * b - (1.0 - sr * sr);
  if (disc > 0.0 && b > 0.0) {
    vec3 p = normalize(d * (b - sqrt(disc)) - uPlanet);
    float lit = clamp(dot(p, uSun) * 1.2 + 0.04, 0.0, 1.0);
    float bands = sin(p.y * 18.0 + sin(p.x * 7.0 + p.z * 3.0) * 1.5) * 0.5 + 0.5;
    vec3 surf = mix(vec3(0.08, 0.15, 0.26), vec3(0.34, 0.44, 0.56), bands);
    float rim = pow(1.0 - max(dot(p, -d), 0.0), 3.0);
    col = surf * lit + atm * rim * (lit + 0.08) * 0.9;
  } else {
    float ang = acos(clamp(b, -1.0, 1.0)) - uR;
    col += atm * exp(-max(ang, 0.0) * 26.0) * 0.4 * (0.25 + 0.75 * max(dot(normalize(d - uPlanet * b), uSun), 0.0));
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const STAR_VERT = `attribute float aSize; attribute vec3 aColor; varying vec3 vColor;
void main() { vColor = aColor; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize; }`;
const STAR_FRAG = `varying vec3 vColor;
void main() { float a = smoothstep(0.5, 0.05, length(gl_PointCoord - 0.5)); gl_FragColor = vec4(vColor * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Backdrop that rides on whichever camera draws it (main or portal view): always at infinity.
const follow = (o) => {
  o.frustumCulled = false;
  o.onBeforeRender = (r, s, camera) => o.matrixWorld.setPosition(camera.matrixWorld.elements[12], camera.matrixWorld.elements[13], camera.matrixWorld.elements[14]);
  return o;
};

function buildSpace(disposables) {
  const skyGeo = new THREE.SphereGeometry(SKY_R, 48, 24);
  const skyMat = new THREE.ShaderMaterial({
    name: 'space.sky', vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false,
    uniforms: { uSun: { value: SUN }, uPlanet: { value: PLANET }, uR: { value: PLANET_R } },
  });
  const sky = follow(new THREE.Mesh(skyGeo, skyMat));
  sky.name = 'space.sky';
  sky.renderOrder = -10;

  const rnd = rng(5), N = 2200, pos = [], col = [], size = [];
  const v = new THREE.Vector3();
  while (size.length < N) {
    v.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
    const l = v.length();
    if (l > 1 || l < 0.1) continue;
    v.divideScalar(l);
    if (v.dot(PLANET) > Math.cos(PLANET_R + 0.02)) continue; // the planet hides what is behind it
    const bright = rnd() < 0.02, k = bright ? 2.5 + rnd() * 2 : 0.25 + rnd() ** 3 * 1.1, warm = rnd();
    pos.push(...v.toArray().map((c) => c * STAR_R));
    col.push(k * (0.8 + 0.2 * warm), k * 0.9, k * (1.05 - 0.25 * warm));
    size.push(bright ? 3.5 + rnd() * 1.5 : 1.2 + rnd() * 1.2);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  starGeo.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  starGeo.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
  const starMat = new THREE.ShaderMaterial({
    name: 'space.stars', vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const stars = follow(new THREE.Points(starGeo, starMat));
  stars.name = 'space.stars';
  disposables.push(skyGeo, skyMat, starGeo, starMat);
  return [sky, stars];
}

function buildLights(level, low) {
  const lights = [new THREE.HemisphereLight(0xb8c8e0, 0x2a2e36, 1.1)];
  lights[0].name = 'light.hemi';
  const sun = new THREE.DirectionalLight(0xdfe8ff, low ? 1.2 : 3.2);
  sun.name = 'light.sun';
  const c = new THREE.Vector3(0, 3, -4);
  sun.position.copy(SUN).multiplyScalar(40).add(c);
  sun.target.position.copy(c);
  sun.castShadow = !low;
  Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 90 });
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  lights.push(sun, sun.target);
  const point = (color, intensity, at, name) => {
    const l = new THREE.PointLight(color, intensity, 18, 2);
    l.position.set(...at);
    l.name = name;
    lights.push(l);
  };
  const d = level.door.position;
  point(0xffe6c8, 40, [0, 7, 6], 'light.start');
  point(0xffe6c8, 26, [6.5, 4, 4], 'light.panelA');
  point(0xffe6c8, 34, [0, 7.5, -12], 'light.landing');
  point(0xffe6c8, 30, [d[0], d[1] + 5, d[2] + 4], 'light.ledge');
  point(0x8fb0ff, 30, [-8.5, 4, -7], 'light.breach'); // cool spill through the broken window
  return lights;
}

/**
 * createBlockout(scene, level, { renderer, low, loadTexture }) builds chamber 2 from level data.
 * Same contract as createChamber where relay.js uses it:
 * → { root, ready, materials, cellMesh, doorMeshes, update(snapshot, dt), dispose() }.
 * opts.renderer enables the HDRI environment (PMREM); without it `ready` resolves at once.
 */
export function createBlockout(scene, level, { renderer, low = false, loadTexture } = {}) {
  const root = new THREE.Group();
  root.name = 'chamber';
  const mats = createMaterials(loadTexture);
  const disposables = [];
  const extra = {
    // dark optical glass: glossy so the environment reads on it, the beam glow sits on top
    lens: new THREE.MeshStandardMaterial({ name: 'lens', color: 0x05080b, roughness: 0.06, metalness: 0.1 }),
    tint: new THREE.MeshBasicMaterial({ name: 'tint', vertexColors: true }),
    lamp: new THREE.MeshBasicMaterial({ name: 'indicator.power', color: IDLE.clone().multiplyScalar(2) }),
    // heat-tinted steel near the optics: the machine finish, darker and a little bronze
    heat: Object.assign(mats.machine.clone(), { name: 'heat' }),
  };
  extra.heat.color.setHex(0x7a6858);
  extra.heat.roughness = 0.8;
  const lampMat = extra.lamp;
  disposables.push(...Object.values(extra));

  // static geometry, one merged mesh per material
  const byRole = Map.groupBy(blockoutParts(level), ([role]) => role);
  for (const [role, list] of byRole) {
    const parts = list.map(([, g]) => {
      const flat = g.index ? g.toNonIndexed() : g;
      if (flat !== g) g.dispose();
      return flat;
    });
    const geo = boxUV(mergeGeometries(parts), MATERIAL_SPECS[role]?.tile ?? 1);
    parts.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(geo, mats[role] ?? extra[role]);
    mesh.name = role === 'lamp' ? 'indicator.power' : `blockout.${role}`;
    mesh.castShadow = mesh.receiveShadow = !mesh.material.isMeshBasicMaterial;
    if (role === 'host') mesh.userData.hosts = level.hosts.map((h) => h.id);
    root.add(mesh);
    disposables.push(geo);
  }

  // broken window: shards round the frame, centre open (the glass solid still blocks in the sim)
  const glass = level.solids.find((s) => s.surface === 'glass');
  if (glass) {
    const shardMat = createGlassMaterial();
    shardMat.opacity = 0.2;
    const rect = [glass.min[1], glass.max[1], glass.min[2], glass.max[2]];
    const geo = slab(brokenPane(rect, rng(3), 0.08, 1.7, 40), 0, (glass.min[0] + glass.max[0]) / 2 - 0.015, 0.03);
    const shards = new THREE.Mesh(geo, shardMat);
    shards.name = 'glass.breach.shards';
    shards.renderOrder = GLASS_RENDER_ORDER;
    root.add(shards);
    disposables.push(geo, shardMat);
  }

  root.add(...buildSpace(disposables));
  root.add(...buildLights(level, low));

  const door = buildDoor(level.door, mats);
  const cellGlow = new THREE.MeshStandardMaterial({ name: 'cellGlow', color: 0x101214, emissive: IDLE, emissiveIntensity: 1.5, roughness: 0.3 });
  const cell = buildCell(level.cell.size ?? 0.6, mats, cellGlow);
  cell.position.fromArray(level.cell.position);
  disposables.push(cellGlow);
  root.add(door.group, cell);
  scene.add(root);

  const prevEnv = scene.environment, prevIntensity = scene.environmentIntensity;
  let envTarget = null, disposed = false, powered = null;
  const ready = renderer ? new HDRLoader().loadAsync(HDRI).then((hdr) => {
    if (disposed) return hdr.dispose();
    const pmrem = new THREE.PMREMGenerator(renderer);
    envTarget = pmrem.fromEquirectangular(hdr);
    pmrem.dispose();
    hdr.dispose();
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.5;
  }) : Promise.resolve();

  return {
    root,
    ready,
    materials: mats,
    cellMesh: cell,
    doorMeshes: door.leaves,
    update(snapshot) {
      if (!snapshot) return;
      cell.visible = snapshot.cell != null;
      if (snapshot.cell) {
        cell.position.fromArray(snapshot.cell.position);
        if (snapshot.cell.quaternion) cell.quaternion.fromArray(snapshot.cell.quaternion);
      }
      if (snapshot.doorFraction != null) {
        const f = THREE.MathUtils.clamp(snapshot.doorFraction, 0, 1);
        for (const l of door.leaves) l.position.x = l.userData.openX * f;
      }
      if (snapshot.powered != null && snapshot.powered !== powered) {
        powered = snapshot.powered;
        lampMat.color.copy(powered ? POWERED : IDLE).multiplyScalar(2);
        cellGlow.emissive.copy(powered ? POWERED : IDLE);
        cellGlow.emissiveIntensity = powered ? 3 : 1.5;
      }
    },
    dispose() {
      disposed = true;
      scene.remove(root);
      const seen = new Set(disposables);
      root.traverse((o) => {
        if (o.geometry) seen.add(o.geometry);
        for (const m of [o.material ?? []].flat()) seen.add(m);
        o.dispose?.(); // lights and shadow maps
      });
      for (const t of mats.textures) seen.add(t);
      for (const m of Object.values(mats)) if (m.isMaterial) seen.add(m);
      for (const x of seen) x.dispose();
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
