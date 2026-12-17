import { Matrix4, Quaternion, Vector3 } from 'three';

// API values are plain poses and arrays. Scratch objects never escape.
const halfTurn = new Quaternion(0, 1, 0, 0);
const vec = xyz => new Vector3().fromArray(xyz);
const quat = xyzw => new Quaternion().fromArray(xyzw).normalize();

export function hostFrame({ center, right, up, normal }) {
  const basis = new Matrix4().makeBasis(vec(right), vec(up), vec(normal));
  return {
    position: [...center],
    quaternion: new Quaternion().setFromRotationMatrix(basis).normalize().toArray(),
  };
}

function transfer(entry, exit) {
  // The half turn around portal-local Y swaps front/back and preserves handedness.
  return quat(exit.quaternion).multiply(halfTurn).multiply(quat(entry.quaternion).invert());
}

export function mapVector(entry, exit, vector) {
  return vec(vector).applyQuaternion(transfer(entry, exit)).toArray();
}

export function mapPose(entry, exit, pose) {
  const q = transfer(entry, exit);
  const p = vec(pose.position).sub(vec(entry.position)).applyQuaternion(q).add(vec(exit.position));
  // Only collision resolution may add a seam offset. Cameras use this exact transform.
  return {
    position: p.toArray(),
    quaternion: q.multiply(quat(pose.quaternion)).normalize().toArray(),
  };
}
