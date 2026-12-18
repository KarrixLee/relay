import { Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Keep the shared cell pivot so portal clipping and simulation updates still
// address the same group. Dissolve effects read geometry in local metres.
export async function installWeightedCube(cell, size, loader = new GLTFLoader()) {
  const { scene } = await loader.loadAsync('assets/relay/imports/cube.glb');
  scene.updateMatrixWorld(true);
  const shell = scene.getObjectByProperty('isMesh', true);
  const geometry = shell.geometry;
  geometry.applyMatrix4(shell.matrixWorld);
  geometry.center();
  const bounds = geometry.boundingBox.getSize(new Vector3());
  const scale = size / Math.max(bounds.x, bounds.y, bounds.z);
  geometry.scale(scale, scale, scale);
  shell.position.setScalar(0);
  shell.quaternion.identity();
  shell.scale.setScalar(1);
  shell.updateMatrix();
  shell.name = 'cell.shell';
  shell.castShadow = shell.receiveShadow = true;
  const old = new Set(cell.children.map(child => child.geometry));
  cell.clear().add(shell);
  for (const g of old) g?.dispose();
}
