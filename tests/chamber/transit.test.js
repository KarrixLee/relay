import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Group } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fitDoor, fitLifts, turnLift } from '../../src/chamber/transit.js';
import { level } from '../../src/level.js';

// Keep actual mesh buffers and skeletons. Node has no browser image decoder.
function loadRig(path) {
  const bytes = readFileSync(new URL('../../game/' + path, import.meta.url));
  const end = 20 + bytes.readUInt32LE(12);
  const data = JSON.parse(bytes.subarray(20, end));
  data.materials = data.materials.map(({name}) => ({name}));
  delete data.images;
  delete data.textures;
  bytes.fill(32, 20, end);
  const chunk = Buffer.from(JSON.stringify(data));
  assert.ok(chunk.length <= end - 20);
  chunk.copy(bytes, 20);
  return new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
}

test('door rig seats its frame and maps each leaf to its own sliding pivot', async () => {
  const door = {group: new Group(), leaves: [new Group(), new Group()]};
  const rig = fitDoor(door, level.door, loadRig);
  await rig.ready;
  assert.ok(door.group.getObjectByName('door.socket'));
  for (const [index, side] of ['right', 'left'].entries()) {
    assert.ok(door.leaves[index].children.some(mesh => mesh.name.endsWith('.' + side)));
  }
  rig.dispose();
});

test('arrival and exit share one elevator import but rotate independently', async () => {
  const cabs = Object.values(level.lifts).map(def => ({def, cab: new Group(), doors: 0}));
  const rig = fitLifts(cabs, loadRig);
  await rig.ready;
  for (const cab of cabs) assert.deepEqual(new Set(cab.rotors.map(r => r.side)), new Set([-1, 1]));
  turnLift(cabs[0], 1);
  for (const r of cabs[0].rotors) assert.ok(r.mesh.rotation.y * r.side > 0);
  for (const r of cabs[1].rotors) assert.ok(r.mesh.rotation.y === 0);
  rig.dispose();
});
