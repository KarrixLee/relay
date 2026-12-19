import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDucts } from '../../src/chamber/ducts.js';
import { level, DUCT } from '../../src/level4.js';

// A stand-in for the CC0 duct kit: every node the ducts use, each a sheet and a flange mesh.
function fakeKit() {
  const scene = new THREE.Group();
  const sheet = new THREE.MeshStandardMaterial({ name: 'modular_airduct_rectangular_01_parts02' });
  const flange = new THREE.MeshStandardMaterial({ name: 'modular_airduct_rectangular_01_parts01' });
  for (const n of ['connector_01', 'tripple_01', 'double_01', 'brace_01']) {
    const node = new THREE.Group();
    node.name = 'modular_airduct_rectangular_01_' + n;
    node.position.set(3, 1, 2);
    const long = n.endsWith('_01') && n !== 'brace_01' && n !== 'connector_01';
    if (long) node.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.44, n === 'tripple_01' ? 1.8 : 1.2).translate(0, 0, n === 'tripple_01' ? 0.9 : 0.6), sheet));
    node.add(new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.52, 0.05), flange));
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

test('reinforcement ducts: three draws for both ducts, no lights, robots hidden until woken; the torn end jolts down at the burst', async () => {
  const root = new THREE.Group();
  const ducts = createDucts(root, level, { load: () => Promise.resolve(fakeKit()) });
  await ducts.ready;
  ducts.update(snap('idle'), 1 / 60);
  const group = root.getObjectByName('ducts');
  let lights = 0;
  root.traverse((o) => { if (o.isLight) lights++; });
  assert.equal(lights, 0, 'no lights, not even the robots\' spotlights');
  assert.equal(draws(group), 3, 'sheet, flanges and the dark inner sleeve (sparks idle, robots dormant)');
  assert.ok(ducts.sentries.nodes.every((n) => !n.group.visible));
  const sleeve = group.getObjectByName('duct.sleeve').geometry.attributes.position;
  const low = () => { let y = Infinity; for (let i = 0; i < sleeve.count; i++) y = Math.min(y, sleeve.getY(i)); return y; };
  const rest = low();
  // the lowest point is the torn lip, sagged DUCT.sag below the trunk's floor
  assert.ok(Math.abs(rest - (DUCT.floor - DUCT.end * Math.sin(DUCT.sag))) < 0.03, String(rest));
  // warning: the armed robots show in their ducts
  ducts.update(snap('warning'), 1 / 60);
  assert.deepEqual(ducts.sentries.nodes.filter((n) => n.group.visible).map((n) => n.id), ['R0', 'R1']);
  // burst: the torn ends drop another DUCT.jolt and settle there
  const open = level.reinforce.ducts.map((d) => d.id);
  for (let i = 0; i < 90; i++) ducts.update(snap('out', open, false), 1 / 60);
  const jolted = low();
  assert.ok(Math.abs(jolted - (DUCT.floor - DUCT.end * Math.sin(DUCT.sag + DUCT.jolt))) < 0.03, String(jolted));
  // and the robot leaves by the lip the sim uses
  const lip = level.reinforce.ducts[0].lip;
  assert.ok(Math.abs(jolted - lip[1]) < 0.03);
  // a death puts the wave back: the ends hang as built, robots hidden
  ducts.update(snap('idle'), 1 / 60);
  assert.ok(Math.abs(low() - rest) < 1e-4);
  assert.ok(ducts.sentries.nodes.every((n) => !n.group.visible));
  ducts.dispose();
  assert.equal(root.getObjectByName('ducts'), undefined);
});
