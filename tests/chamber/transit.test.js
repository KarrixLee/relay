import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRig } from '../fixtures/load-rig.js';
import { Group, Vector3 } from 'three';
import { installWeightedCube } from '../../src/chamber/weightedCube.js';
import { fitDoor, fitLifts, turnLift, poseDoor } from '../../src/chamber/transit.js';
import { CAB, cabBoxes } from '../../src/sim/lift.js';
import { level } from '../../src/level.js';

test('door rig seats its frame and maps each leaf to its own sliding pivot', async () => {
  const door = {group: new Group(), leaves: [new Group(), new Group()]};
  const rig = fitDoor(door, level.door, loadRig);
  await rig.ready;
  assert.ok(door.group.getObjectByName('door.socket'));
  for (const [index, side] of ['left', 'right'].entries()) {
    const leaf = door.leaves[index].children.find(mesh => mesh.name.endsWith('.' + side));
    assert.ok(leaf);
    assert.equal(leaf.rotation.y, 0);
    assert.equal(leaf.scale.x, leaf.scale.y);
    assert.equal(Math.sign(door.leaves[index].userData.openX), index ? 1 : -1);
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

test('weighted cube matches its collider and keeps the cell pivot for dissolve effects', async () => {
  const cell = new Group();
  cell.position.set(2, 4, -1);
  cell.add(new Group());
  await installWeightedCube(cell, 0.6, {loadAsync: loadRig});
  assert.equal(cell.children.length, 1);
  const shell = cell.children[0];
  assert.equal(shell.name, 'cell.shell');
  const box = shell.geometry.boundingBox;
  assert.ok(box.getCenter(new Vector3()).length() < 0.0001);
  const size = box.getSize(new Vector3());
  assert.ok(size.distanceTo(new Vector3(0.6, 0.6, 0.6)) < 0.005, size.toArray().join(', '));
  assert.deepEqual(cell.position.toArray(), [2, 4, -1]);
});

test('Spillway exit keeps the round arrival cab and reserves space for rear machinery', async () => {
  const def = level.lifts.exit;
  const cab = new Group();
  const lift = {def, cab};
  const rig = fitLifts([lift], loadRig);
  await rig.ready;
  const model = cab.getObjectByName('lift.exit.import');
  assert.equal(model.scale.x, model.scale.z);
  const boxes = cabBoxes(def);
  const back = boxes.find(b => b.id.endsWith('.back'));
  const front = boxes.find(b => b.id.endsWith('.jambL'));
  assert.ok(Math.abs((back.min[2] + front.max[2])/2 - (def.floor[2] - model.position.z)) < 1e-6);
  for (const fraction of [0, 0.5, 1]) {
    turnLift(lift, fraction);
    cab.updateMatrixWorld(true);
    for (const mesh of model.children) {
      const position = mesh.geometry.attributes.position;
      let inner = Infinity;
      for (let i = 0; i < position.count; i++) {
        const v = new Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
        assert.ok(Math.abs(v.z) <= def.size[1]/2 && Math.abs(v.x) <= def.size[0]/2);
        if (v.y > 0 && v.y < CAB.doorHeight) inner = Math.min(inner, Math.abs(v.x));
      }
      if (lift.rotors.some(r => r.mesh === mesh)) assert.ok(Math.abs(2*inner - CAB.door*fraction) < .003);
    }
  }
  rig.dispose();
});

test('exit hub makes a half turn about its seam, then its halves follow the correct leaves',async()=>{
  const door={group:new Group(), leaves:[new Group(),new Group()]};
  door.group.add(...door.leaves);
  const rig=fitDoor(door,level.door,loadRig);
  await rig.ready;
  assert.equal(door.spinners.length,2);
  for(const turn of [0,.5,1]){
    assert.equal(poseDoor(door,{doorTurn:turn,doorFraction:0}),false);
    for(const spinner of door.spinners){
      assert.equal(spinner.rotation.z,-Math.PI*turn);
      assert.ok(spinner.parent.position.x===0);
    }
  }
  assert.ok(poseDoor(door,{doorTurn:1,doorFraction:.5}));
  door.group.updateMatrixWorld(true);
  for(const spinner of door.spinners){
    const side=Math.sign(spinner.parent.position.x);
    const p=spinner.geometry.attributes.position;
    for(let i=0;i<p.count;i++){
      const vertex=new Vector3().fromBufferAttribute(p,i).applyMatrix4(spinner.matrixWorld);
      assert.ok(side*vertex.x>=Math.abs(spinner.parent.position.x)-.001);
    }
  }
  poseDoor(door,{doorTurn:0,doorFraction:0});
  assert.ok(door.spinners.every(s=>s.rotation.z===0));
  rig.dispose();
});
