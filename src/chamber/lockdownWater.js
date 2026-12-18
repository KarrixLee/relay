import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// The existing lifecycle effect renders the short circuit and splash on the trigger's top face.
export function createLockdownWater(root, level, mats, low) {
  const hazard = level.triggers.find(t => t.id === 'hazard.water');
  if (!hazard) return { update() {}, dispose() {} };
  const { min: [x0, bottom, z0], max: [x1, y, z1] } = hazard;
  const top = level.solids.find(s => s.id === 'deck.atrium.e').max[1];
  const w = x1 - x0, d = z1 - z0, h = top - bottom;
  const pool = new THREE.Group();
  pool.name = 'atrium.coolant';
  pool.position.set((x0 + x1) / 2, top, (z0 + z1) / 2);
  root.add(pool);

  // The deck kit stops at floor level. Line the opening all the way to the
  // submerged backing without catching a falling body above the trigger.
  const steel = [], stripes = [], lamps = [];
  const box = (a, b, c, x, y, z) => new THREE.BoxGeometry(a, b, c).translate(x, y, z);
  steel.push(box(w, 0.05, d, 0, -h, 0));
  for (const s of [-1, 1]) {
    steel.push(box(0.04, h, d, s * (w / 2 + 0.02), -h / 2, 0),
      box(w, h, 0.04, 0, -h / 2, s * (d / 2 + 0.02)));
    steel.push(box(0.18, 0.05, d, s * (w / 2 + 0.09), -0.017, 0));
    steel.push(box(w + 0.36, 0.05, 0.23, 0, -0.017, s * (d / 2 + 0.115)));
    for (let x = -w / 2 + 0.16; x < w / 2; x += 0.35) {
      stripes.push(new THREE.BoxGeometry(0.14, 0.006, 0.18).rotateY(0.56 * s).translate(x, 0.01, s * (d / 2 + 0.115)));
    }
    for (let x = -w / 2 + 1; x < w / 2; x += 2) {
      steel.push(box(0.6, 0.13, 0.08, x, -0.12, s * (d / 2 - 0.04)));
      lamps.push(box(0.48, 0.05, 0.02, x, -0.12, s * (d / 2 - 0.085)));
    }
  }
  const batch = (parts, material) => {
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    parts.forEach(g => g.dispose());
    pool.add(mesh);
  };
  batch(steel, new THREE.MeshStandardMaterial({ color: 0x192129, roughness: 0.44, metalness: 0.5 }));
  batch(stripes, new THREE.MeshStandardMaterial({ color: 0xe79914, emissive: 0x492400 }));
  batch(lamps, new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 0.42, 0.045), toneMapped: false }));

  // Borrow the existing fine relief at a shallow angle. Only its UV transform
  // moves, keeping the shared concrete material and image untouched.
  const normal = low ? null : mats.trench?.normalMap?.clone() ?? null;
  normal?.repeat.set(w * 0.25, d * 0.9);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ name: 'water', color: 0x0b2229, emissive: 0x052128, roughness: 0.09,
      metalness: 0.1, transparent: true, opacity: 0.93, depthWrite: false, normalMap: normal,
      normalScale: new THREE.Vector2(0.24, 0.48) }));
  water.name = 'trench.water';
  water.userData.pass = 'water';
  water.renderOrder = 1;
  water.receiveShadow = true;
  water.position.y = y - top;
  pool.add(water);
  return {
    update(dt) {
      if (normal) normal.offset.x = (normal.offset.x + dt * 0.045) % 1;
    },
    dispose() {
      root.remove(pool);
      normal?.dispose();
      pool.children.forEach(m => { m.geometry.dispose(); m.material.dispose(); });
    },
  };
}
