// Shared scripted-input rig for simulation tests (not a test file itself).
import * as THREE from 'three';
import assert from 'node:assert/strict';
import {createSimulation} from '../../src/sim/index.js';
import {createChamber} from '../../src/chamber/index.js';
import {level} from '../fixtures/spillway-box.js';

export const fixture = ({spawn, cell, ...rest} = {}) => ({...level,
  ...(spawn && {spawn: {...level.spawn, position: spawn}}),
  ...(cell && {cell: {...level.cell, position: cell}}), ...rest});

// Every tick: at most one cube, and the snapshot agrees with created - destroyed.
// A stocked dispenser (level.cell.stocked) already holds the run's one cube: letting it down adds none.
function cubeLedger(start) {
  let alive = 1, stocked = start?.dispenser?.state === 'stocked';
  return s => {
    for (const e of s.events) {
      if (e.kind === 'dispenser' && e.state === 'dispensing' && !stocked) alive++;
      if (e.kind === 'dispenser') stocked = false;
      if (e.kind === 'dissolve') alive--;
    }
    assert.ok(alive === 0 || alive === 1, `cube count ${alive} at tick ${s.tick}`);
    assert.equal(s.cell ? 1 : 0, alive, `snapshot cell disagrees with ledger at tick ${s.tick}`);
  };
}

export function controls(scene = level, options) {
  const sim = createSimulation(scene, options);
  const events = [], watchers = [];
  let ledger = cubeLedger(sim.snapshot());
  function tick(input, n = 1) {
    let s;
    for (let i = 0; i < n; i++) {
      s = sim.step(input);
      if (input?.resetPressed) ledger = cubeLedger(s);
      else ledger(s);
      events.push(...s.events);
      for (const w of watchers) w(s);
    }
    return s;
  }
  function aim(target, extra = {}) {
    const s = sim.snapshot();
    const [x, y, z] = target.map((a, i) => a - s.eye.position[i]);
    return tick({yawDelta: Math.atan2(-x, -z) - s.player.yaw,
      pitchDelta: Math.atan2(y, Math.hypot(x, z)) - s.player.pitch, ...extra});
  }
  // Absolute heading (yaw) and pitch in one tick.
  function face(yaw, pitch, extra = {}) {
    const s = sim.snapshot();
    return tick({yawDelta: yaw - s.player.yaw, pitchDelta: pitch - s.player.pitch, ...extra});
  }
  function walk(x, z) {
    const [px, , pz] = sim.snapshot().player.position;
    aim([x, sim.snapshot().eye.position[1], z]);
    tick({moveZ: 1}, Math.round(Math.hypot(x - px, z - pz) * 24));
    return tick({}, 25);
  }
  const watch = fn => watchers.push(fn);
  return {sim, tick, events, aim, face, walk, watch};
}

// Actual rendered cell geometry, posed from a snapshot.
let chamber;
export function cellBounds(cell) {
  chamber ??= createChamber(new THREE.Scene(), level, {loadTexture: () => new THREE.Texture(), loadModel: null});
  const mesh = chamber.cellMesh, p = new THREE.Vector3(), box = new THREE.Box3();
  mesh.position.fromArray(cell.position);
  mesh.quaternion.fromArray(cell.quaternion);
  mesh.updateMatrixWorld(true);
  mesh.traverse(o => {
    if (!o.isMesh) return;
    const a = o.geometry.attributes.position;
    for (let i = 0; i < a.count; i++) box.expandByPoint(p.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld));
  });
  return box;
}

// Deepest overlap (m) of the rendered cell's bounds into any solid, ignoring `skip` ids.
export function solidPenetration(cell, skip = [], solids = level.solids) {
  const b = cellBounds(cell);
  let worst = 0;
  for (const s of solids) {
    if (skip.includes(s.id)) continue;
    const depth = Math.min(...[0, 1, 2].map(i =>
      Math.min(b.max.getComponent(i) - s.min[i], s.max[i] - b.min.getComponent(i))));
    worst = Math.max(worst, depth);
  }
  return worst;
}
