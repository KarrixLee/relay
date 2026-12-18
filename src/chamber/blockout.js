import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { createMaterials, MATERIAL_SPECS } from './materials.js';
import { buildCell, buildDoor, buildPad, buildTrail, padTrail, stepTrail } from './props.js';
import { fitDoor, latchBurst, poseDoor } from './transit.js';
import { boxUV } from './index.js';
import { HDRI } from './dressing.js';
import { createHull, hullSolid, slab, box } from './hull.js';
import { createLabKit, flickerLevel } from './labKit.js';

// Renderer for chamber 2 (src/level2.js): hosts and props merged by material, the hull from
// hull.js (walls, ceiling, decks, breaches), and Relay's own housings for the beam and paint
// machinery. Space beyond the hull is space.js. Render only: the sim keeps every solid as a barrier.

const HOST_INSET = 0.004; // host faces are recessed this much so the white plate sits flush
const HOST_BAND = 0.08; // trim border around each host, clipped to its solid's face
const SUN = new THREE.Vector3(-0.35, 0.9, 0.15).normalize(); // light pours in through the holes
const IDLE = new THREE.Color(0x5a1410), POWERED = new THREE.Color(0x38ffc8);
const TINT = { bounce: 0x2f8cff, speed: 0xff8a1f };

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

// Hosts, grate, door indicator and machinery as [role, geometry] pairs (the hull is hull.js).
export function blockoutParts(level) {
  const out = [];
  const put = (role, g) => out.push([role, g]);
  const ceilingTop = level.solids.find((s) => s.id === 'ceiling')?.min[1] ?? 10;
  for (const s of level.solids) {
    if (s.surface === 'glass' || s.surface === 'prop') continue; // props are collision for drawn machinery
    if (hullSolid(s, level) || s.kit) continue; // walls, ceiling and decks: hull.js; corridor and labs: labKit.js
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
  const d = level.door, dz = d.position[2] + d.depth / 2, [dx, dy] = d.position;
  out.push(['lamp', new THREE.RingGeometry(0.2, 0.3, 40).translate(dx, dy + d.height + 0.6, dz + 0.01)]);
  for (const p of level.pourers ?? []) out.push(...tubeParts(p, p.ceiling ?? ceilingTop));
  // emergency lamps: a caged amber lens on a wall plate (local +Z out of the wall)
  for (const e of level.emergency ?? []) {
    out.push(...place([['machine', rbox(0.34, 0.2, 0.03, 0.006, 0, 0, 0.015)], ['machine', rbox(0.26, 0.12, 0.06, 0.01, 0, 0, 0.06)],
      ['amber', alongZ(new THREE.CylinderGeometry(0.045, 0.05, 0.16, 16)).rotateY(Math.PI / 2).translate(0, 0, 0.1)],
      ...[-0.05, 0, 0.05].map((y) => ['machine', box([-0.1, y - 0.004, 0.14], [0.1, y + 0.004, 0.15])])], e.position, e.normal));
  }
  return out;
}

// After the impact the mains are still on, failing: a cool working fill, the ceiling lights over
// the leg, the north leg and the ledge (the leg's and the corridor's stutter with the supply, see
// update), the sun through the holes, the amber emergency fittings as accents and the grow lights'
// violet in the hydroponics lab. Fixed count at load; intensities only ever animate.
export const FLICKERING = { 'light.start': 1, 'light.corridor': 3 }; // light → flickerLevel seed (the panels it hangs among)
function buildLights(level, low) {
  const lights = [new THREE.HemisphereLight(0x9aa8bc, 0x2a2f36, 0.5)];
  lights[0].name = 'light.hemi';
  const sun = new THREE.DirectionalLight(0xc8d8ff, low ? 1.2 : 2.6);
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
  const point = (color, intensity, at, name, range = 18) => {
    const l = new THREE.PointLight(color, intensity, range, 2);
    l.position.set(...at);
    l.name = name;
    lights.push(l);
  };
  const d = level.door.position;
  point(0xdfe6f0, 48, [3.5, 8, 5], 'light.start', 24);
  point(0xdfe6f0, 12, [6.5, 4, 4], 'light.panelA');
  point(0xdfe6f0, 34, [0, 7.5, -12], 'light.landing', 22);
  point(0xdfe6f0, 26, [-6.5, 7.5, -9], 'light.west', 18); // the north leg's far end, B's wall
  point(0xffe6c8, 20, [d[0], d[1] + 5, d[2] + 4], 'light.ledge');
  point(0xe6ebf2, 9, [0, 3.3, 18.5], 'light.corridor', 12); // the corridor's troughs
  point(0xc070ff, 7, [-5.2, 2.4, 4], 'light.hydro', 9); // grow lights in the lab block, behind its glass
  return lights;
}

// Breach's lamps for the lab kit: the corridor's troughs burn (one stutters), the sealed labs dimmer.
const kitLamp = ([x, , z]) => (z > 12 && Math.abs(x) < 2.2 ? 0.75 : 0.3);
const kitFlicker = ([x, , z]) => Math.abs(x) < 2.2 && z > 15.5 && z < 17.5;

/**
 * createBlockout(scene, level, { renderer, low, loadTexture, loadModel }) builds chamber 2 from level data.
 * Same contract as createChamber where relay.js uses it:
 * → { root, ready, materials, cellMesh, doorMeshes, update(snapshot, dt), dispose() }.
 * opts.renderer enables the HDRI environment (PMREM); opts.loadModel loads the shared exit door (null skips it).
 */
export function createBlockout(scene, level, { renderer, low = false, loadTexture, loadModel } = {}) {
  if (level.swing) level = { ...level, solids: level.solids.filter((s) => !s.swing) }; // B's slab: swing.js
  const root = new THREE.Group();
  root.name = 'chamber';
  const mats = createMaterials(loadTexture);
  const disposables = [];
  const extra = {
    // dark optical glass: glossy so the environment reads on it, the beam glow sits on top
    lens: new THREE.MeshStandardMaterial({ name: 'lens', color: 0x05080b, roughness: 0.06, metalness: 0.1 }),
    tint: new THREE.MeshBasicMaterial({ name: 'tint', vertexColors: true }),
    lamp: new THREE.MeshBasicMaterial({ name: 'indicator.power', color: IDLE.clone().multiplyScalar(2) }),
    amber: new THREE.MeshBasicMaterial({ name: 'emergency', color: new THREE.Color(1.6, 0.62, 0.16), toneMapped: false }),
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

  const lights = buildLights(level, low);
  root.add(...lights);
  const flickering = lights.filter((l) => l.name in FLICKERING);
  for (const l of flickering) l.userData.base = l.intensity;
  let t = 0;

  const door = buildDoor(level.door, mats);
  if (renderer) renderer.localClippingEnabled = true; // hide the leaves inside the circular casing
  const burst = latchBurst(door, level.door);
  // Register only the fallback and spark resources. The rig owns its imported meshes and maps.
  door.group.traverse(o => { if (o.geometry) disposables.push(o.geometry, o.material); });
  const transit = fitDoor(door, level.door, loadModel);
  const cellGlow = new THREE.MeshStandardMaterial({ name: 'cellGlow', color: 0x101214, emissive: IDLE, emissiveIntensity: 1.5, roughness: 0.3 });
  const cell = buildCell(level.cell.size ?? 0.6, mats, cellGlow);
  cell.position.fromArray(level.cell.position);
  disposables.push(cellGlow);
  root.add(door.group, cell);
  // a cell pad (Breach: it swings B round) and the dots that run from it to what it
  // switches; both light while the pad holds the cell
  const padGlow = level.pad && new THREE.MeshStandardMaterial({ name: 'padGlow', color: 0x101214, emissive: IDLE, emissiveIntensity: 1.5, roughness: 0.3 });
  const pad = level.pad && buildPad(level.pad, mats, padGlow, level.cell.size ?? 0.6);
  const trail = level.pad && (({ pts, normals }) => buildTrail(pts, mats, normals))(padTrail(level));
  if (pad) { root.add(pad.group, trail.group); disposables.push(padGlow); }
  // photosensitivity: ?lowq or prefers-reduced-motion get a calm variant of every flashing light
  const calm = low || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  // Overload uses the laboratory kit for every room, including the arena.
  const hull = level.boss ? { root: new THREE.Group(), update() {}, dispose() {} } : createHull(level, { materials: mats, loadTexture, low, calm, handoff: ['furn', 'screen', 'wire', 'lamp', 'glass'] });
  root.add(hull.root);
  const blast = new THREE.Vector3(...level.blast.position);
  const kit = createLabKit(level, { materials: mats, low, loadTexture, calm, lamp: kitLamp, flicker: kitFlicker, extra: hull.handoff,
    damage: (p) => THREE.MathUtils.clamp(1.25 - blast.distanceTo(new THREE.Vector3(...p)) / 16, 0.05, 1) });
  root.add(kit.root);
  // dust hanging in the air; the sky (space.js) ignores fog, so space stays the clearest thing
  const prevFog = scene.fog;
  scene.fog = new THREE.FogExp2(0x10151b, 0.011);
  scene.add(root);

  const prevEnv = scene.environment, prevIntensity = scene.environmentIntensity;
  let envTarget = null, disposed = false, powered = null;
  const envReady = renderer ? new HDRLoader().loadAsync(HDRI).then((hdr) => {
    if (disposed) return hdr.dispose();
    const pmrem = new THREE.PMREMGenerator(renderer);
    envTarget = pmrem.fromEquirectangular(hdr);
    pmrem.dispose();
    hdr.dispose();
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.3; // a dim lab, not a blackout
  }) : Promise.resolve();
  const ready = Promise.all([envReady, kit.ready, transit.ready]).then(() => {});

  return {
    root,
    ready,
    materials: mats,
    cellMesh: cell,
    doorMeshes: door.leaves,
    update(snapshot, dt = 0) {
      t += dt;
      for (const l of flickering) l.intensity = l.userData.base * (0.45 + 0.55 * flickerLevel(t, FLICKERING[l.name], calm));
      hull.update(dt);
      kit.update(dt);
      if (!snapshot) return;
      cell.visible = snapshot.cell != null;
      if (snapshot.cell) {
        cell.position.fromArray(snapshot.cell.position);
        if (snapshot.cell.quaternion) cell.quaternion.fromArray(snapshot.cell.quaternion);
      }
      const releasing = poseDoor(door, snapshot);
      if (pad) {
        const hid = level.swing?.hiddenFrom, eye = snapshot.eye?.position;
        pad.group.visible = trail.group.visible = !(hid && eye && eye.every((x, k) => x >= hid.min[k] && x <= hid.max[k]));
        const depth = snapshot.padDepth ?? 0, live = (snapshot.swingFraction ?? 0) > 0 || depth > 0.03;
        pad.plate.position.y = -0.05 - depth;
        for (const m of [padGlow, cellGlow]) { m.emissive.copy(live ? POWERED : IDLE); m.emissiveIntensity = live ? 3 : 1.5; }
        const breathe = pad.step(live, dt);
        if (live) padGlow.emissiveIntensity = 2.6 + 1.6 * breathe;
        stepTrail(trail, live, dt, 2.5); // 20 dots, lit in about half a second
      }
      burst(releasing, dt, snapshot.powered ?? powered);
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
      door.group.removeFromParent();
      transit.dispose();
      hull.dispose();
      kit.dispose();
      if (scene.fog?.isFogExp2) scene.fog = prevFog;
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
