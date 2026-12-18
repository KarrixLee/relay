import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createService, SERVICE_MODELS } from '../../src/chamber/service.js';
import { level } from '../../src/level.js';

function assets() {
  const arm = new THREE.Group();
  const base = new THREE.Bone(); base.name = 'arm_192_baseZ_06';
  base.position.set(0,-0.87,-1.16); arm.add(base);
  const tip = new THREE.Bone(); tip.name = 'arm_192_tip_011';
  tip.position.set(0,0.87,1.16); base.add(tip);
  for (const name of ['arm_192_pistonA_tip_05','arm_192_pistonB_tip_01','arm_192_pistonC_tip_02']) {
    const p = new THREE.Bone(); p.name = name; arm.add(p);
  }
  const mat = new THREE.MeshBasicMaterial();
  const geo = new THREE.BoxGeometry(0.1,0.1,0.1);
  arm.add(new THREE.Mesh(geo,mat));
  const panel = new THREE.Group(); panel.add(new THREE.Mesh(geo,mat));
  return { arm, panel, geo, mat };
}

test('service loads the supplied models and articulates two mounted rigs', async () => {
  const {arm,panel} = assets();
  const material = new THREE.MeshBasicMaterial();
  const root = new THREE.Group();
  const paths = [];
  const service = createService({root,materials:{coated:material,seam:material,trim:material}},level,{
    loadModel: async path => { paths.push(path); return {scene:path === SERVICE_MODELS.arm ? arm : panel}; },
  });
  await service.ready;
  assert.deepEqual(paths,[SERVICE_MODELS.arm,SERVICE_MODELS.panel]);
  const r = root.getObjectByName('service.rig0');
  const base = r.getObjectByName('arm_192_baseZ_06');
  const hinge = r.getObjectByName('service.hinge');
  const q0 = base.quaternion.clone(), p0 = hinge.position.clone();
  service.update({},0.9);
  assert.ok(base.quaternion.angleTo(q0) > 0.05);
  assert.ok(hinge.position.distanceTo(p0) > 0.05);
  assert.ok(r.getObjectByName('service.movingPanel'));
  assert.equal(root.getObjectsByProperty('name', 'service.movingPanel').length, 2);
  assert.equal(root.getObjectByName('service.backingPanel'), undefined);
  const p = hinge.position.clone(); service.update({},0);
  assert.ok(hinge.position.equals(p));
  assert.ok(root.getObjectByName('service.rig1'));
  service.dispose(); assert.equal(root.children.length,0);
});

test('service disposes imported resources once and leaves chamber materials alone', async () => {
  const {arm,panel,geo,mat} = assets();
  const material = new THREE.MeshBasicMaterial(), root = new THREE.Group();
  let geometryDisposals = 0, materialDisposals = 0;
  geo.addEventListener('dispose',()=>geometryDisposals++);
  mat.addEventListener('dispose',()=>materialDisposals++);
  material.addEventListener('dispose',()=>assert.fail('shared chamber material disposed'));
  const service = createService({root,materials:{coated:material,seam:material,trim:material}},level,{
    loadModel: async path => path === SERVICE_MODELS.arm ? arm : panel,
  });
  await service.ready; service.dispose();
  assert.equal(geometryDisposals,1); assert.equal(materialDisposals,1);
});
