import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Surface-mounted graphics and diffusers. All marks are planar and leave the
// simulation geometry, portal hosts and the moving door panels untouched.
export function addAccents(chamber, level) {
  const group = new THREE.Group();
  group.name = 'architecture.accents';
  chamber.root.add(group);
  const batches = new Map();
  const ink = (name, color) => {
    const m = new THREE.MeshBasicMaterial({ name, color, side: THREE.DoubleSide });
    batches.set(m, []);
    return m;
  };
  const recess = ink('inset', 0x10181f);
  const white = ink('marking', 0xcdd6d5);
  const amber = ink('caution', 0xe7a23d);
  const strip = ink('diffuser', 0xc5efff);
  strip.color.multiplyScalar(1.9);
  const indicator = ink('egress', 0xffb568);
  function mark(m, x, y, z, w, h, angle = 0, floor = false) {
    const g = new THREE.PlaneGeometry(w, h).rotateZ(angle);
    if (floor) g.rotateX(-Math.PI / 2);
    batches.get(m).push(g.translate(x, y, z));
  }
  const solid = id => level.solids.find(s => s.id === id);
  for (const side of ['left', 'right']) {
    const frame = solid('frame.B.' + side);
    const x = (frame.min[0] + frame.max[0]) / 2;
    const z = frame.max[2];
    const y = frame.min[1] + 1.42;
    mark(recess, x, y, z + 0.002, 0.156, 2.54);
    for (const dy of [-0.604, 0.604]) mark(strip, x, y + dy, z + 0.004, 0.065, 1.15);
  }

  for (const side of ['north', 'south']) {
    const deck = solid('deck.' + side);
    const north = side === 'north';
    const inward = north ? 1 : -1;
    const z = north ? deck.max[2] : deck.min[2];
    const y = deck.max[1];
    for (let x = deck.min[0] + 1; x < deck.max[0]; x += 2) {
      mark(recess, x, y - 0.135, z + inward * 0.002, 1.92, 0.155);
      mark(strip, x, y - 0.135, z + inward * 0.004, 1.46, 0.045);
      for (const dx of [-0.83, 0.83]) {
        mark(amber, x + dx, y - 0.135, z + inward * 0.004, 0.064, 0.105, -0.33);
      }
      mark(recess, x, y + 0.002, z - inward * 0.17, 1.98, 0.21, 0, true);
      for (let k = 0; k < 8; k++) {
        mark(amber, x - 0.875 + k * 0.25, y + 0.004, z - inward * 0.17, 0.103, 0.16, -0.46, true);
      }
    }
  }

  const [px, py, pz] = level.pad.position;
  const [dx, dy, dz] = level.door.position;
  const front = dz + level.door.depth / 2;
  for (const side of [-1, 1]) {
    // Left-facing arrowheads across the upper deck, then forward to the exit.
    for (const step of [0, 0.36, 0.72]) {
      mark(white, px + 1.28 + step, py + 0.004, pz + side * 0.137, 0.07, 0.34, side * 0.53, true);
      mark(white, dx + side * 0.235, py + 0.004, pz - 1.45 - step, 0.32, 0.07, -side * 0.53, true);
    }
    const x = dx + side * (level.door.width / 2 + 0.16);
    mark(recess, x, dy + 1.56, front + 0.002, 0.16, 3.12);
    mark(indicator, x, dy + 2.61, front + 0.004, 0.063, 0.86);
    // Twin rising chevrons flank the existing circular interlock.
    for (const dir of [-1, 1]) {
      mark(indicator, dx + side * 0.67 + dir * 0.103, dy + level.door.height + 0.6,
        front + 0.005, 0.29, 0.076, -dir * 0.69);
    }
  }
  for (const [m, pieces] of batches) {
    const mesh = new THREE.Mesh(mergeGeometries(pieces), m);
    mesh.name = 'accents.' + m.name;
    group.add(mesh);
    pieces.forEach(g => g.dispose());
  }
  const off = new THREE.Color(0xffb568), on = new THREE.Color(0x54ffce).multiplyScalar(1.6);
  return function update(snapshot, dt) {
    indicator.color.copy(snapshot.powered ? on : off);
  };
}
