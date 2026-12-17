import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Original procedural props. Every pose comes from the snapshot; nothing here owns collision.
export const PAD_SOCKET = 1.5; // square cutout in the deck panels around the pad (m)
export const DOOR_SLOT = 0.16; // pocket slot width cut into each door jamb (m)

const IDLE = new THREE.Color(0x5a1410);
const POWERED = new THREE.Color(0x38ffc8);

function mesh(geometry, material, name) {
  const m = new THREE.Mesh(geometry, material);
  m.name = name;
  m.castShadow = m.receiveShadow = true;
  return m;
}

// Beveled 0.6 m power cell: graphite shell, pale end caps, a glowing core seen through
// a vertical slot on each side. Pivot at the body centre (matches the simulation body).
function buildCell(size, mats, glow) {
  const g = new THREE.Group();
  g.name = 'cell';
  g.add(mesh(new RoundedBoxGeometry(size, size * 0.86, size, 3, size * 0.06), mats.coated, 'cell.shell'));
  const cap = new RoundedBoxGeometry(size * 0.9, size * 0.08, size * 0.9, 2, size * 0.03);
  for (const s of [1, -1]) {
    const c = mesh(cap, mats.host, s > 0 ? 'cell.capTop' : 'cell.capBottom');
    c.position.y = s * size * 0.46;
    g.add(c);
  }
  const core = mesh(new THREE.CylinderGeometry(size * 0.16, size * 0.16, size * 0.7, 24), glow, 'cell.core');
  g.add(core);
  const slot = new THREE.BoxGeometry(size * 0.1, size * 0.56, size * 0.02);
  for (let i = 0; i < 4; i++) {
    const s = mesh(slot, glow, `cell.window${i}`);
    const a = (i * Math.PI) / 2;
    s.position.set(Math.sin(a) * size * 0.501, 0, Math.cos(a) * size * 0.501);
    s.rotation.y = a;
    g.add(s);
  }
  return g;
}

// Square pressure plate in a flush socket. Pivot 'pad.plate' moves down by padDepth.
function buildPad(pad, mats, glow) {
  const g = new THREE.Group();
  g.name = 'pad';
  g.position.fromArray(pad.position);
  const outer = PAD_SOCKET, inner = PAD_SOCKET - 0.22, depth = 0.18;
  const bar = (w, d, x, z, i) => {
    const b = mesh(new THREE.BoxGeometry(w, depth, d), mats.trim, `pad.frame${i}`);
    b.position.set(x, -depth / 2, z);
    g.add(b);
  };
  const t = (outer - inner) / 2, o = (outer + inner) / 4;
  bar(outer, t, 0, o, 0); bar(outer, t, 0, -o, 1); bar(t, inner, o, 0, 2); bar(t, inner, -o, 0, 3);
  const plateSize = inner - 0.03;
  const plate = mesh(new RoundedBoxGeometry(plateSize, 0.1, plateSize, 2, 0.015), mats.coated, 'pad.plate');
  plate.position.y = -0.05;
  const ring = mesh(new THREE.BoxGeometry(plateSize * 0.7, 0.004, plateSize * 0.7), glow, 'pad.light');
  ring.position.y = 0.051;
  plate.add(ring);
  g.add(plate);
  return { group: g, plate };
}

// Two leaves sliding along ±right into pockets inside the wall. Pivots 'door.leafL/R'.
function buildDoor(door, mats) {
  const g = new THREE.Group();
  g.name = 'door';
  g.position.fromArray(door.position);
  const w = door.width / 2;
  const leafGeo = new RoundedBoxGeometry(w, door.height, door.leafDepth, 2, 0.01);
  const leaves = [-1, 1].map((s) => {
    const pivot = new THREE.Group();
    pivot.name = s < 0 ? 'door.leafL' : 'door.leafR';
    const leaf = mesh(leafGeo, mats.wall, pivot.name + '.panel');
    leaf.position.set((s * w) / 2, door.height / 2, 0);
    const edge = mesh(new THREE.BoxGeometry(0.04, door.height, door.leafDepth + 0.01), mats.trim, pivot.name + '.edge');
    edge.position.set(s * 0.02, door.height / 2, 0);
    pivot.add(leaf, edge);
    pivot.userData.closedX = 0;
    pivot.userData.openX = s * w;
    g.add(pivot);
    return pivot;
  });
  return { group: g, leaves };
}

// Flush light strip from the pad socket to the door, plus a lock ring above the door.
function buildIndicators(level, glow) {
  const g = new THREE.Group();
  g.name = 'indicators';
  const [px, py, pz] = level.pad.position;
  const [dx, , dz] = level.door.position;
  const y = py + 0.002, w = 0.08, edge = PAD_SOCKET / 2;
  const strip = (x0, z0, x1, z1, i) => {
    const s = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(x1 - x0) || w, 0.004, Math.abs(z1 - z0) || w), glow);
    s.name = `indicator.strip${i}`;
    s.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
    g.add(s);
  };
  strip(px - edge, pz, dx - w / 2, pz, 0);
  strip(dx, pz - w / 2, dx, dz + 0.3, 1);
  const lock = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.3, 40), glow);
  lock.name = 'indicator.lock';
  const front = dz + (level.door.depth ?? 0.5) / 2 + 0.01;
  lock.position.set(dx, level.door.position[1] + level.door.height + 0.6, front);
  g.add(lock);
  return g;
}

export function createProps(level, mats) {
  const glow = (name) => new THREE.MeshStandardMaterial({ name, color: 0x101214, emissive: IDLE, emissiveIntensity: 1.5, roughness: 0.3 });
  const cellGlow = glow('cellGlow'), padGlow = glow('padGlow'), pathGlow = glow('pathGlow');
  pathGlow.polygonOffset = true;
  pathGlow.polygonOffsetFactor = -2;

  const cell = buildCell(level.cell.size ?? 0.6, mats, cellGlow);
  cell.position.fromArray(level.cell.position);
  const pad = buildPad(level.pad, mats, padGlow);
  const door = buildDoor(level.door, mats);
  const indicators = buildIndicators(level, pathGlow);

  let powered = null;
  function update(snapshot) {
    // no body while the dispenser destroys a cell: hide it rather than leave a ghost
    cell.visible = snapshot.cell !== null;
    if (snapshot.cell) {
      cell.position.fromArray(snapshot.cell.position);
      if (snapshot.cell.quaternion) cell.quaternion.fromArray(snapshot.cell.quaternion);
    }
    if (snapshot.padDepth != null) pad.plate.position.y = -0.05 - snapshot.padDepth;
    if (snapshot.doorFraction != null) {
      const f = THREE.MathUtils.clamp(snapshot.doorFraction, 0, 1);
      for (const l of door.leaves) l.position.x = l.userData.openX * f;
    }
    if (snapshot.powered != null && snapshot.powered !== powered) {
      powered = snapshot.powered;
      for (const m of [cellGlow, padGlow, pathGlow]) {
        m.emissive.copy(powered ? POWERED : IDLE);
        m.emissiveIntensity = powered ? 3 : 1.5;
      }
    }
  }

  return { cell, pad: pad.group, padPlate: pad.plate, doorLeaves: door.leaves, groups: [cell, pad.group, door.group, indicators], update };
}
