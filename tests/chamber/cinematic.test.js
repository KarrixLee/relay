import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createCinematic} from '../../src/chamber/cinematic.js';

function rig() {
  const root = new THREE.Group();
  const sun = new THREE.DirectionalLight(0xffffff, 2); sun.name = 'light.sun';
  sun.position.set(-16, 12, -3); sun.target.position.set(0, 0, 4);
  const start = new THREE.PointLight(0xdfe6f0, 48); start.name = 'light.start'; start.userData.base = 48;
  const glass = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial()); glass.name = 'observatory.glass';
  root.add(sun, start, glass, new THREE.HemisphereLight());
  const m = {coated: new THREE.MeshStandardMaterial(), machine: new THREE.MeshStandardMaterial()};
  return {root, sun, start, glass, cine: createCinematic(root, m, {})};
}

test('the sun shafts start at the west breach and come down inside the arena', () => {
  const {root} = rig();
  const shafts = root.getObjectByName('overload.cine.shafts');
  const box = new THREE.Box3().setFromBufferAttribute(shafts.geometry.attributes.position);
  assert.ok(box.min.x > -16 && box.min.x < -13, String(box.min.x));
  assert.ok(box.max.x > 0 && box.max.x < 14, String(box.max.x));
  assert.ok(box.min.y < .5 && box.max.y > 9, `${box.min.y} ${box.max.y}`);
});

test('the core dying shatters the dome, rains shards and the ceiling, turns the lights red, and a restart undoes it', () => {
  const {root, sun, start, glass, cine} = rig();
  assert.equal(glass.material.type, 'ShaderMaterial');
  const shards = root.getObjectByName('overload.cine.shards');
  const alive = {boss: {phase: 'recharge', escape: null}}, dead = {boss: {phase: 'dead', escape: 5}, player: {position: [-6, 0, 6]}};
  cine.update(alive, [], 1 / 60);
  assert.equal(shards.visible, false);
  cine.update(dead, [{kind: 'bossHit', hp: 0}], 1 / 60);
  for (let i = 0; i < 60 * 8; i++) cine.update(dead, [], 1 / 60);
  assert.equal(glass.material.uniforms.shatter.value, 1);
  const m = new THREE.Matrix4(), p = new THREE.Vector3();
  for (let i = 0; i < shards.count; i++) {
    shards.getMatrixAt(i, m);
    p.setFromMatrixPosition(m);
    assert.ok(Math.abs(p.y - .012) < 1e-6, `shard ${i} at ${p.y}`);
  }
  assert.ok(start.color.r > start.color.b * 3, 'start light is red');
  assert.ok(sun.intensity < 2);
  // The ceiling comes down: pieces rest on the deck, never on the player or the run to the exit.
  const collapse = root.getObjectByName('overload.cine.collapse');
  let landed = 0;
  for (const mesh of collapse.children.filter(o => o.isInstancedMesh)) for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    p.setFromMatrixPosition(m);
    if (m.elements[0] === 0 && m.elements[1] === 0 && m.elements[2] === 0) continue;
    if (p.y < 1) landed++;
    assert.ok(Math.hypot(p.x + 6, p.z - 6) > 2.3, `piece ${i} landed on the player`);
  }
  assert.ok(landed > 10, `${landed} pieces down`);
  cine.update(alive, [], 1 / 60);
  assert.equal(glass.material.uniforms.shatter.value, 0);
  assert.equal(shards.visible, false);
  assert.ok(start.intensity <= 48 && start.intensity >= 48 * .3, 'start light back to its (flickering) level');
  assert.ok(Math.abs(start.color.r - start.color.b) < .15, 'start light back to white');
  assert.equal(sun.intensity, 2);
  cine.dispose();
  assert.equal(root.getObjectByName('overload.cine.shafts'), undefined);
});

test('the dome caves in mid-span over one sector; the rim, the oculus and the far side hold', async () => {
  const {dentAt, caveIn, DENT} = await import('../../src/chamber/cinematic.js');
  const at = (deg, t) => { const a = deg * Math.PI / 180, r = 13.65 - 10.55 * t; return new THREE.Vector3(Math.sin(a) * r, 11.2 + 9.8 * t, -Math.cos(a) * r); };
  const deg = DENT.angle * 180 / Math.PI;
  for (const p of [at(deg, 0), at(deg, 1), at(deg + 180, .5)]) assert.equal(dentAt(p.x, p.y, p.z), 0);
  const mid = at(deg, .5), y = mid.y;
  caveIn(mid);
  assert.ok(y - mid.y > DENT.depth * .8, `sank ${y - mid.y}`);
  assert.ok(mid.y > 11, 'still above the arena ceiling line');
});
