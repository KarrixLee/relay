import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createChamber } from '../../src/chamber/index.js';
import { createLifecycleEffects, DISSOLVE_TIME, SPLASH_TIME } from '../../src/fx/lifecycle.js';
import { level } from '../../src/level.js';

const setup = (low = false) => {
  const scene = new THREE.Scene();
  const chamber = createChamber(scene, level, { loadTexture: () => new THREE.Texture(), loadModel: null });
  const fx = createLifecycleEffects(scene, { cellMesh: chamber.cellMesh, level, low });
  let time = 0;
  const step = (events = [], dt = 1 / 60) => { time += dt; fx.update({ cell: null }, { events, dt, time }); };
  return { scene, chamber, fx, step };
};
const dissolve = (reason, position = [-1, 0.3, 4.5]) => ({ kind: 'dissolve', sourceId: 'cell', position, quaternion: [0, 0.38, 0, 0.92], reason });
const release = { kind: 'release', position: [-1, 3, 4.5] };
const run = (step, seconds) => { for (let t = 0; t < seconds; t += 1 / 60) step(); };

test('each dissolve starts exactly one effect that finishes within 0.7 s', () => {
  const { fx, step, scene } = setup();
  step(); // warm-up frame draws every pool once (shader compile), then everything idles hidden
  step();
  assert.ok(fx.root.children.every((o) => o.isLight || !o.visible), 'idle: nothing drawn');
  scene.environment = new THREE.Texture(); // late HDRI: lit programs change, so pools draw once more
  step();
  assert.ok(fx.root.children.some((o) => !o.isLight && o.visible), 'warm-up after environment change');
  step();
  assert.ok(fx.root.children.every((o) => o.isLight || !o.visible));
  assert.equal(fx.stats().dissolves, 0);
  step([dissolve('replace')]);
  assert.equal(fx.stats().dissolves, 1);
  run(step, DISSOLVE_TIME - 0.05);
  assert.equal(fx.stats().dissolves, 1, 'still running just before its end');
  run(step, 0.7 - DISSOLVE_TIME + 0.05);
  assert.equal(fx.stats().dissolves, 0);
  assert.equal(fx.stats().splashes, 0);
  assert.equal(fx.stats().light, 0, 'light back to 0 when idle');
  assert.ok(fx.root.children.filter((o) => o.name.startsWith('fx.dissolve')).every((g) => !g.visible));
});

test('water adds the short circuit (splash, ripples, more bolts), replace and lost do not', () => {
  let dryBolts = 0;
  for (const reason of ['replace', 'lost']) {
    const { fx, step } = setup();
    step([dissolve(reason)]);
    assert.equal(fx.stats().splashes, 0, reason);
    assert.equal(fx.stats().ripples, 0, reason);
    dryBolts = fx.stats().bolts;
    assert.ok(dryBolts > 0, 'deck dissolve discharges too');
  }
  const { fx, step, scene } = setup();
  step([dissolve('water', [0, -1.5, -1])]);
  const s = fx.stats();
  assert.equal(s.dissolves, 1);
  assert.equal(s.splashes, 1);
  assert.ok(s.ripples >= 2);
  assert.ok(s.bolts > 2 * dryBolts, `water is the most violent (${s.bolts} vs ${dryBolts} bolts)`);
  assert.ok(scene.getObjectByName('fx.waterDecal').visible && scene.getObjectByName('fx.bolts').visible);
  run(step, DISSOLVE_TIME + 0.05);
  assert.equal(fx.stats().dissolves, 0, 'the dissolve itself still ends inside 0.7 s');
  assert.equal(fx.stats().bolts, 0, 'discharge over by then');
  assert.equal(fx.stats().splashes, 1, 'glow and steam linger');
  run(step, SPLASH_TIME - DISSOLVE_TIME + 0.1);
  const t = fx.stats();
  assert.equal(t.splashes, 0);
  assert.equal(t.ripples, 0);
  assert.equal(t.light, 0);
  assert.equal(scene.getObjectByName('fx.waterDecal').visible, false);
  assert.equal(scene.getObjectByName('fx.bolts').visible, false);
});

test('the light stutters with the discharge but stays the single permanent light', () => {
  const { fx, step } = setup();
  step([dissolve('water', [0, -1.5, -1])]);
  const seen = new Set();
  for (let i = 0; i < 12; i++) { step(); seen.add(fx.stats().light.toFixed(3)); }
  assert.ok(seen.size > 3, 'intensity flickers');
  assert.equal(fx.root.children.filter((o) => o.isLight).length, 1);
});

test('low quality scales every pool down', () => {
  const hi = setup().fx, lo = setup(true).fx;
  const a = hi.stats(), b = lo.stats();
  assert.ok(b.particleCap < a.particleCap && b.boltCap < a.boltCap && b.rippleCap < a.rippleCap);
  const { fx, step } = setup(true);
  step([dissolve('replace')]);
  assert.equal(fx.stats().bolts, 0, 'no dry arcs in low');
  step([dissolve('water', [0, -1.5, -1])]);
  assert.ok(fx.stats().bolts <= fx.stats().boltCap);
});

test('pools stay capped and the scene graph is stable over 30 dissolve/release cycles', () => {
  for (const low of [false, true]) {
    const { fx, step, scene } = setup(low);
    const count = () => { let n = 0; scene.traverse(() => n++); return n; };
    const before = count(), lights = [];
    scene.traverse((o) => o.isLight && lights.push(o));
    for (let i = 0; i < 30; i++) {
      // worst case: events in the same frame, overlapping the previous cycle
      step([dissolve(i % 2 ? 'water' : 'replace', [0, -1.5, -1]), dissolve('water', [2, -1.5, 0]), release, { kind: 'cellImpact', position: [-1, 0.3, 4.5], speed: 6 }]);
      const s = fx.stats();
      assert.ok(s.dissolves <= s.dissolveCap && s.dissolveCap === 2);
      assert.ok(s.splashes <= s.splashCap && s.splashCap === 2);
      assert.ok(s.ripples <= s.rippleCap && s.rippleCap === (low ? 2 : 4));
      assert.ok(s.bolts <= s.boltCap && s.boltCap === (low ? 6 : 24));
      run(step, 0.2);
    }
    assert.equal(count(), before, 'no Object3D accumulates');
    const after = [];
    scene.traverse((o) => o.isLight && after.push(o));
    assert.deepEqual(after, lights, 'light set unchanged');
    assert.equal(fx.root.children.filter((o) => o.isLight).length, 1);
  }
});

test('the live cell mesh is never modified', () => {
  const { chamber, step } = setup();
  const cell = chamber.cellMesh;
  const sig = () => JSON.stringify({
    parent: cell.parent?.uuid, m: cell.matrix.elements, v: cell.visible,
    kids: cell.children.map((c) => ({
      uuid: c.uuid, m: c.matrix.elements, v: c.visible, g: c.geometry.uuid, gb: c.geometry.boundingBox, gs: c.geometry.boundingSphere,
      pos: c.geometry.attributes.position.version, mat: c.material.uuid, mv: c.material.version,
      e: c.material.emissive?.getHex(), ei: c.material.emissiveIntensity, side: c.material.side,
    })),
  });
  cell.updateMatrix();
  cell.children.forEach((c) => c.updateMatrix());
  const before = sig();
  for (let i = 0; i < 30; i++) { step([dissolve(['water', 'replace', 'lost'][i % 3]), release]); run(step, 0.1); }
  assert.equal(sig(), before);
});

test('dispose releases every owned geometry and material and removes the root', () => {
  const { scene, chamber, fx, step } = setup();
  step([dissolve('water', [0, -1.5, -1]), release]);
  const owned = new Set();
  // meshes may carry a material array (the chamber's glass does)
  const mats = (o) => [o.material].flat().filter(Boolean);
  fx.root.traverse((o) => { if (o.geometry) owned.add(o.geometry); mats(o).forEach((m) => owned.add(m)); });
  assert.ok(owned.size > 4);
  const live = new Set();
  chamber.root.traverse((o) => { if (o.geometry) live.add(o.geometry); mats(o).forEach((m) => live.add(m)); });
  for (const t of chamber.materials.textures) live.add(t);
  for (const x of owned) assert.ok(!live.has(x), `${x.name || x.type} is shared with the chamber`);
  const disposed = new Set(), liveDisposed = [];
  for (const x of owned) x.addEventListener('dispose', () => disposed.add(x));
  for (const x of live) x.addEventListener('dispose', () => liveDisposed.push(x));
  fx.dispose();
  assert.equal(disposed.size, owned.size);
  assert.equal(liveDisposed.length, 0, 'chamber resources untouched');
  assert.equal(scene.getObjectByName('fx.lifecycle'), undefined);
  // fx owns no textures: every dissolve map is the chamber's, and stayed alive above
});
