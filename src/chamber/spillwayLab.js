import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fittings } from './labKit.js';

// Spillway's prep lab, seen through the portal lab's south glass: the researchers' stations,
// tidy and in use (chairs tucked in, screens on, a cell spare on the rack). Built from the lab
// kit's fittings in one vertex-coloured draw plus one for the screens. Render only: the room is
// sealed behind glass.prep.
const { bench, chair, monitor, rack, fb, C, colored } = fittings;

// The room's back wall (far side from the glass) and its floor, from the level: the sealed space.
export function tidyLabPlacements(level) {
  const room = level.spaces?.find((s) => s.id === 'prep');
  if (!room) return null;
  const [x0, y0] = room.min, [x1, , z1] = room.max;
  const out = [];
  // local fittings: x along the wall, z out from it → world facing -z (towards the glass)
  const put = (list, x, z, rot = 0, y = 0, screen = false) => out.push({ list, x, z: z1 - z, rot: Math.PI + rot, y: y0 + y, screen });
  const len = x1 - x0 - 1.6;
  put(bench(len), (x0 + x1) / 2 + 0.3, 0);
  for (const [k, dx] of [[0, -2.2], [1, 0], [2, 2.2]]) {
    const m = monitor(true), x = (x0 + x1) / 2 + 0.3 + dx;
    put(m.g, x, 0.3, 0, 0.9);
    put([[k === 1 ? 0x2f8c96 : 0x245f7a, m.screen]], x, 0.3, 0, 0.9, true);
    put(chair(false), x + 0.1, 1.05, (k - 1) * 0.12); // tucked in, square to the bench
  }
  put(rack(0.9, 2.2, ((s) => () => ((s = (s * 16807) % 2147483647) / 2147483647))(5)), x0 + 0.55, 0);
  // a spare cell on the rack's middle shelf: the thing the test is about, kept in the lab
  put([[0xd8dde2, fb(0.3, 0.3, 0.3, 0, 1.17, 0.25, 0.02)], [0x22d6b0, fb(0.06, 0.2, 0.31, 0, 1.22, 0.25, 0)]], x0 + 0.55, 0, 0, 0);
  return out;
}

export function createTidyLab(level) {
  const items = tidyLabPlacements(level);
  if (!items) return null;
  const root = new THREE.Group();
  root.name = 'prepLab';
  const furn = [], screens = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
  for (const it of items) {
    m4.compose(new THREE.Vector3(it.x, it.y, it.z), q.setFromAxisAngle(Y, it.rot), one);
    for (const [c, g] of it.list) {
      const flat = (g.index ? g.toNonIndexed() : g).applyMatrix4(m4);
      for (const k of Object.keys(flat.attributes)) if (!['position', 'normal'].includes(k)) flat.deleteAttribute(k);
      (it.screen ? screens : furn).push(colored(flat, it.screen ? new THREE.Color(c).multiplyScalar(1.4) : c));
    }
  }
  const owned = [];
  const mesh = (parts, mat, name) => {
    const geo = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.castShadow = m.receiveShadow = !mat.isMeshBasicMaterial;
    owned.push(geo, mat);
    root.add(m);
  };
  mesh(furn, new THREE.MeshStandardMaterial({ name: 'prep.furn', vertexColors: true, roughness: 0.55, metalness: 0.15 }), 'prep.furn');
  mesh(screens, new THREE.MeshBasicMaterial({ name: 'prep.screen', vertexColors: true, toneMapped: false }), 'prep.screens');
  return {
    root,
    update() {},
    dispose() { root.removeFromParent(); for (const o of owned) o.dispose(); },
  };
}
