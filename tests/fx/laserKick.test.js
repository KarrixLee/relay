import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3 } from 'three';
import { laserKick } from '../../src/fx/laserKick.js';

test('laser kicks only during fire, preserves direction and respects reduced motion', () => {
  const camera = new PerspectiveCamera();
  camera.rotation.set(.2, -.6, .03);
  const forward = camera.getWorldDirection(new Vector3());
  const shot = { phase:'fire', progress:0 };
  assert.equal(laserKick(camera, shot, true), 0);
  assert.equal(laserKick(camera, {phase:'aim', progress:.98}), 0);
  assert.equal(camera.position.length(), 0);
  assert.equal(laserKick(camera, shot), 1);
  assert.ok(camera.position.length() > .02);
  assert.ok(forward.distanceTo(camera.getWorldDirection(new Vector3())) < 1e-10);
  assert.equal(laserKick(camera, {...shot, progress:.4}), 0, 'blur fades before the sweep');
});

test('the sweep still moves the camera after the laser blur has faded',()=>{
  const camera=new PerspectiveCamera();
  assert.equal(laserKick(camera,{phase:'fire',progress:.86}),0);
  assert.ok(camera.position.length()>.007);
});
