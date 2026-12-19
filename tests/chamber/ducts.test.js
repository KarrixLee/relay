import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDucts } from '../../src/chamber/ducts.js';
import { level } from '../../src/level4.js';

// A stand-in for the CC0 duct kit: every node the ducts use, each a sheet and a flange mesh.
function fakeKit() {
  const scene = new THREE.Group();
  const sheet = new THREE.MeshStandardMaterial({ name: 'modular_airduct_rectangular_01_parts02' });
  const flange = new THREE.MeshStandardMaterial({ name: 'modular_airduct_rectangular_01_parts01' });
  for (const n of ['double_01', 'bend_01', 'brace_01', 'vent_01']) {
    const node = new THREE.Group();
    node.name = 'modular_airduct_rectangular_01_' + n;
    node.position.set(3, 1, 2);
    node.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.45, 1.2).translate(0, 0, 0.6), sheet));
    if (n !== 'vent_01') node.add(new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.51, 0.05), flange));
    scene.add(node);
  }
  return { scene };
}
const draws = (group) => {
  let n = 0;
  group.traverseVisible((o) => { if (o.isMesh || o.isPoints || o.isLine) n++; });
  return n;
};
const snap = (phase, open = [], dormant = true) => ({
  reinforce: { phase, t: 0, open },
  robots: level.robots.map((r) => ({ id: r.id, alive: true, active: !dormant, dormant, yaw: r.yaw, pitch: 0, lock: 0,
    position: [r.position[0], 0.62, r.position[2]], quaternion: [0, 0, 0, 1] })),
});

test('reinforcement ducts: three draws for every duct at rest, no lights, robots hidden until their duct wakes them', async () => {
  const root = new THREE.Group();
  const ducts = createDucts(root, level, { load: () => Promise.resolve(fakeKit()) });
  await ducts.ready;
  ducts.update(snap('idle'), 1 / 60);
  const group = root.getObjectByName('ducts');
  let lights = 0;
  root.traverse((o) => { if (o.isLight) lights++; });
  assert.equal(lights, 0, 'no lights, not even the robots\' spotlights');
  assert.equal(draws(group), 3, 'sheet, flanges and the instanced grilles (sparks idle, robots dormant)');
  assert.ok(ducts.sentries.nodes.every((n) => !n.group.visible));
  // warning: the armed robots show in their ducts; the grilles rattle in place
  ducts.update(snap('warning'), 1 / 60);
  const awake = ducts.sentries.nodes.filter((n) => n.group.visible).map((n) => n.id);
  assert.deepEqual(awake, ['R0', 'R1']);
  const grilles = group.getObjectByName('duct.grilles'), m = new THREE.Matrix4(), p = new THREE.Vector3();
  grilles.getMatrixAt(0, m);
  const shut = p.setFromMatrixPosition(m).clone();
  // burst: the north grille blows off and comes to rest on the floor out in the room
  const open = ['duct.north', 'duct.east'];
  for (let i = 0; i < 180; i++) ducts.update(snap('out', open, false), 1 / 60);
  grilles.getMatrixAt(0, m);
  p.setFromMatrixPosition(m);
  assert.ok(p.z - shut.z > 1 && p.y < 0.1, `grille at ${p.toArray()}`);
  // a death puts the wave back: grilles shut, robots hidden
  ducts.update(snap('idle'), 1 / 60);
  grilles.getMatrixAt(0, m);
  assert.ok(p.setFromMatrixPosition(m).distanceTo(shut) < 0.05);
  assert.ok(ducts.sentries.nodes.every((n) => !n.group.visible));
  ducts.dispose();
  assert.equal(root.getObjectByName('ducts'), undefined);
});
