import test from 'node:test';
import assert from 'node:assert/strict';
import { level } from '../fixtures/spillway-box.js';
import { tryPlace } from '../../src/sim/placement.js';

test('places on the marked front face and rejects opaque obstruction',()=>{
  const a=tryPlace(level,[-4,1.4,8],[0,0,-1]);
  assert.equal(a?.id,'A');
  assert.deepEqual(a.center,[-4,1.4,3]);
  assert.equal(tryPlace(level,[-4,1.4,8],[0,0,-1],null,
    [{min:[-5,0,5],max:[-3,3,6]}]),null);
  assert.equal(tryPlace(level,[-4,1.4,2],[0,0,1]),null);
});
test('snaps within tolerance, forgives a near miss, and rejects a clear miss',()=>{
  const a=tryPlace(level,[-5.1,1.4,8],[0,0,-1]);
  assert.ok(a);
  assert.equal(a.center[0],-5);
  // 60 cm past the last valid centre from 5 m: inside the near-miss allowance (0.24 + 0.3 + 0.03/m)
  assert.equal(tryPlace(level,[-5.6,1.4,8],[0,0,-1])?.center[0],-5);
  assert.equal(tryPlace(level,[-6,1.4,8],[0,0,-1]),null);
});
test('rejects overlap with other slot and blocked exit',()=>{
  const a=tryPlace(level,[-4,1.4,8],[0,0,-1]);
  assert.equal(tryPlace(level,[-4,1.4,8],[0,0,-1],a),null);
  assert.equal(tryPlace(level,[-4,1.4,8],[0,0,-1],null,
    [{min:[-5,0,3.2],max:[-3,3,3.5]}]),null);
});
test('horizontal host supports vertical shot and rejects unmarked surfaces',()=>{
  const c=tryPlace(level,[4,5,5],[0,-1,0]);
  assert.equal(c?.id,'C');
  assert.ok(Math.abs(c.up[2]+1)<1e-6);
  assert.equal(tryPlace(level,[0,3,8],[0,-1,0]),null);
  assert.equal(tryPlace(level,[0,0,0],[0,0,0]),null);
});
