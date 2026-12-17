import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// A jammed service cover. Both rigid links have the same length, so the
// elbow lies directly above the midpoint of the shoulder and hatch clevis.
export function createService(chamber, level) {
  const { machine, coated, seam, trim } = chamber.materials;
  const wall = level.solids.find(s => s.id === 'wall.west');
  const root = new THREE.Group();
  root.name = 'service';
  root.position.set(wall.max[0], 5.48, 0.95);
  chamber.root.add(root);
  const owned = new Set();
  function part(parent, name, material, geometry) {
    const m = new THREE.Mesh(geometry, material);
    m.name = 'service.' + name;
    m.receiveShadow = true;
    parent.add(m);
    owned.add(geometry);
    return m;
  }
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  function batch(parent, name, material, pieces) {
    part(parent, name, material, mergeGeometries(pieces));
    pieces.forEach(g => g.dispose());
  }
  part(root, 'well', seam, box(0.05, 1.84, 2, 0.025, 0, 0));
  const frame = [box(0.15, 0.24, 0.25, 0.125, -0.18, -0.18)];
  for (const s of [-1, 1]) {
    frame.push(box(0.136, 0.084, 2, 0.068, s * 0.878, 0));
    frame.push(box(0.136, 1.68, 0.084, 0.068, 0, s * 0.958));
    frame.push(new THREE.CylinderGeometry(0.077, 0.077, 0.28, 12).translate(0.19, s * 0.62, -0.87));
  }
  batch(root, 'frame', trim, frame);
  const hinge = new THREE.Group();
  hinge.name = 'service.hinge';
  hinge.position.set(0.19, 0, -0.87);
  root.add(hinge);
  part(hinge, 'cover', machine, box(0.074, 1.62, 1.74, 0, 0, 0.87));
  const ribs = [box(0.112, 0.16, 0.15, -0.083, -0.18, 1.31)];
  for (const s of [-1, 1]) ribs.push(box(0.052, 0.066, 1.65, -0.061, s * 0.69, 0.87));
  for (let j = 0; j < 5; j++) ribs.push(box(0.036, 0.035, 0.64, 0.047, 0.29 + j * 0.065, 1.21));
  batch(hinge, 'stiffeners', coated, ribs);

  const joint = new THREE.SphereGeometry(0.102, 12, 8);
  const shoulder = part(root, 'shoulder', coated, joint);
  shoulder.position.set(0.2, -0.18, -0.18);
  const elbow = part(root, 'elbow', coated, joint);
  const wrist = part(hinge, 'wrist', coated, joint);
  wrist.position.set(-0.143, -0.18, 1.31);
  const length = 0.69;
  const linkGeometry = new THREE.CylinderGeometry(0.052, 0.073, length, 10).translate(0, length / 2, 0);
  const upper = part(root, 'upper', trim, linkGeometry);
  const lower = part(root, 'lower', trim, linkGeometry);
  const end = new THREE.Vector3(), direction = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  function aim(link, a, b) {
    link.position.copy(a);
    link.quaternion.setFromUnitVectors(up, direction.subVectors(b, a).normalize());
  }
  let time = 0;
  function pose(t) {
    // Strain against the jam, snap back, then ring down before the next attempt.
    const a = THREE.MathUtils.smoothstep(t, 0, 1.36);
    const b = THREE.MathUtils.smoothstep(t, 1.53, 1.93);
    const u = Math.max(0, t - 1.93);
    hinge.rotation.y = 1.01 - 0.55 * (a - b) + 0.091 * Math.sin(14 * u) * Math.exp(-4 * u);
    end.copy(wrist.position).applyQuaternion(hinge.quaternion).add(hinge.position);
    const start = shoulder.position;
    elbow.position.lerpVectors(start, end, 0.5);
    elbow.position.y += Math.sqrt(length ** 2 - start.distanceToSquared(end) / 4);
    aim(upper, start, elbow.position);
    aim(lower, elbow.position, end);
  }
  pose(0);
  return {
    update(snapshot, dt) {
      if (!(dt > 0)) return;
      time = (time + dt) % 7.4;
      pose(time);
    },
    dispose() {
      root.removeFromParent();
      for (const geo of owned) geo.dispose();
      owned.clear();
    },
  };
}
