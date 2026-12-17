import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import v8 from 'node:v8';
import vm from 'node:vm';
import { level } from '../../src/level.js';
import { createChamber } from '../../src/chamber/index.js';
import { tryPlace } from '../../src/sim/placement.js';
import {
  createSignage, objectiveFor, glitchSchedule, glitchAt, backlight, ledData, FONT, OBJECTIVES, DISTANT_OBJECTIVES, LED_W, TICKER, TICKER_SPEED, GLITCH,
} from '../../src/chamber/signage.js';

const solid = (id) => level.solids.find((s) => s.id === id);
const worldBox = (o) => { o.updateWorldMatrix(true, false); o.geometry.computeBoundingBox(); return o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld); };
const frame = (dt) => ({ events: [], dt, time: 0 });

test('builds in Node without a DOM, within the draw and light budget', () => {
  assert.equal(typeof document, 'undefined');
  const s = createSignage(level, {});
  const draws = [], lights = [];
  s.group.traverse((o) => { if (o.isMesh || o.isPoints) draws.push(o.name); if (o.isLight) lights.push(o.name); });
  assert.ok(draws.length <= 6, draws.join());
  assert.deepEqual(lights, ['signage.light']);
  const low = createSignage(level, { low: true });
  const lowLights = [];
  let halo = false;
  low.group.traverse((o) => { if (o.isLight) lowLights.push(o); if (o.name === 'signage.halo') halo = true; });
  assert.equal(lowLights.length, 0);
  assert.equal(halo, false);
  assert.equal(low.group.getObjectByName('signage.board').material.defines.LOW, 1);
});

test('mounted flush on the dark north wall, clear of hosts, door, frames and glass', () => {
  const s = createSignage(level, {});
  const wall = solid('wall.north.e'), z = wall.max[2];
  const keep = [solid('frame.B.left'), solid('panel.B'), ...level.solids.filter((o) => o.surface === 'glass')]
    .map((o) => new THREE.Box3(new THREE.Vector3(...o.min), new THREE.Vector3(...o.max)));
  const d = level.door;
  const doorway = new THREE.Box3(new THREE.Vector3(d.position[0] - d.width / 2, d.position[1], z - 1), new THREE.Vector3(d.position[0] + d.width / 2, d.position[1] + d.height, z + 1));
  for (const name of ['signage.hardware', 'signage.board', 'signage.doorSign', 'signage.glass']) {
    const b = worldBox(s.group.getObjectByName(name));
    assert.ok(b.min.z >= z - 1e-6 && b.max.z <= z + 0.04 + 1e-6, `${name} protrudes ${b.max.z - z}`);
    assert.ok(b.min.x >= wall.min[0] && b.max.x <= wall.max[0] && b.min.y >= level.pad.position[1] && b.max.y <= wall.max[1], `${name} leaves the wall`);
    assert.ok(!b.intersectsBox(doorway), `${name} over the doorway`);
    for (const k of keep) assert.ok(!b.intersectsBox(k.clone().expandByScalar(0.05)), `${name} touches a host frame or glass`);
  }
});

test('decoration only: shots from spawn still reach hosts A, B and C', () => {
  createSignage(level, {});
  const eye = [level.spawn.position[0], level.spawn.position[1] + 1.62, level.spawn.position[2]];
  for (const h of level.hosts) {
    const dir = h.center.map((v, k) => v + h.normal[k] * 0.01 - eye[k]);
    const placed = tryPlace(level, eye, dir);
    assert.equal(placed?.id, h.id, `shot at ${h.id}`);
  }
});

test('objective follows the snapshot, read defensively', () => {
  const slots = [{}, {}];
  assert.equal(objectiveFor(undefined), 0);
  assert.equal(objectiveFor({}), 0);
  assert.equal(objectiveFor({ slots: [{}, null] }), 0);
  assert.equal(objectiveFor({ slots, held: false, powered: false, dispenser: { state: 'ready' } }), 1);
  assert.equal(objectiveFor({ slots, held: true }), 2);
  assert.equal(objectiveFor({ slots: [null, null], held: true }), 2);
  assert.equal(objectiveFor({ slots, dispenser: { state: 'preparing' } }), 5);
  assert.equal(objectiveFor({ slots, powered: true }), 3);
  assert.equal(objectiveFor({ slots, powered: true, won: true }), 4);
  assert.equal(OBJECTIVES[objectiveFor({ won: true })].join(' '), 'TEST COMPLETE');
});

test('glitch bursts are seeded, deterministic, punctuated and short', () => {
  const a = glitchSchedule(), b = glitchSchedule();
  assert.deepEqual([...a.start], [...b.start]);
  assert.notDeepEqual([...glitchSchedule(7).start], [...a.start]);
  for (let i = 1; i < a.start.length; i++) {
    const gap = a.start[i] - a.start[i - 1];
    assert.ok(gap >= 2 && gap <= 7, `gap ${gap}`);
    if (a.kind[i] !== GLITCH.blackout) assert.ok(a.dur[i] >= 0.06 && a.dur[i] <= 0.3);
  }
  assert.ok([...a.kind].includes(GLITCH.blackout) && [...a.kind].includes(GLITCH.tear));
  const g1 = {}, g2 = {};
  let active = 0, n = 0;
  for (let t = 0; t < a.period; t += 0.01, n++) {
    glitchAt(a, t, g1); glitchAt(a, t + a.period, g2);
    assert.deepEqual(g1, g2);
    if (g1.active) active++;
    assert.ok(backlight(g1, t) > 0 && backlight(g1, t) < 1.3);
  }
  assert.ok(active / n < 0.1, `glitching ${active / n} of the time`);
});

test('ticker and effect clock advance by dt only and freeze at dt 0', () => {
  const s = createSignage(level, {});
  const { tickerLen } = ledData();
  s.update({}, frame(0.5));
  assert.ok(Math.abs(s.state.ticker - 0.5 * TICKER_SPEED) < 1e-9);
  const t = s.state.ticker, c = s.state.clock;
  for (let i = 0; i < 50; i++) s.update({}, { events: [], dt: 0, time: 100 + i });
  assert.equal(s.state.ticker, t);
  assert.equal(s.state.clock, c);
  s.update({}, frame(tickerLen / TICKER_SPEED));
  assert.ok(Math.abs(s.state.ticker - t) < 1e-6, 'ticker wraps seamlessly');
  s.update({});
  assert.equal(s.state.clock, c + tickerLen / TICKER_SPEED);
});

test('objective changes transition instead of cutting; door sign eases open', () => {
  const s = createSignage(level, {});
  s.update({}, frame(0.016));
  assert.equal(s.state.objective, 0);
  s.update({ slots: [{}, {}], held: true }, frame(0.1));
  assert.equal(s.state.objective, 2);
  assert.equal(s.state.from, 0);
  assert.ok(s.state.mix > 0 && s.state.mix < 1);
  for (let i = 0; i < 10; i++) s.update({ powered: true, held: true }, frame(0.1));
  assert.equal(s.state.mix, 1);
  assert.equal(s.state.open, 1);
  s.update({ powered: false }, frame(0.1));
  assert.ok(s.state.open < 1 && s.state.open > 0);
});

test('every LED character is in the font', () => {
  for (const ch of [...OBJECTIVES.flat().join(''), ...TICKER]) assert.ok(FONT[ch], `missing glyph ${JSON.stringify(ch)}`);
  const { data } = ledData();
  assert.ok(data.some((v) => v === 255));
});

test('chamber owns the signage: updates it from dt and disposes it', () => {
  const scene = new THREE.Scene();
  const chamber = createChamber(scene, level, { loadTexture: () => new THREE.Texture(), loadModel: null });
  assert.ok(chamber.root.getObjectByName('signage'));
  chamber.update({}, 0.25);
  chamber.update({ doorFraction: 1 });
  assert.equal(chamber.signage.state.clock, 0.25);
  const s = chamber.signage, seen = new Set();
  let disposed = 0;
  s.group.traverse((o) => {
    for (const r of [o.geometry, o.material, o.material?.uniforms?.uMap?.value, o.material?.uniforms?.uLed?.value]) {
      if (r && !seen.has(r)) { seen.add(r); r.addEventListener('dispose', () => disposed++); }
    }
  });
  chamber.dispose();
  assert.equal(disposed, seen.size);
  assert.equal(s.group.parent, null);
});

test('update allocates nothing per frame', () => {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc');
  const s = createSignage(level, {});
  const snaps = [{}, { slots: [{}, {}] }, { slots: [{}, {}], held: true }, { powered: true }, { dispenser: { state: 'preparing' } }];
  const f = { events: [], dt: 1 / 60, time: 0 };
  const run = (n) => { for (let i = 0; i < n; i++) { if (i % 900 === 0) s.forceGlitch(i % 4); s.update(snaps[(i >> 6) % 5], f); } };
  run(40000); // warm up the JIT on every path
  gc();
  const before = process.memoryUsage().heapUsed;
  run(20000); // ~5.5 min of frames, every objective and burst kind
  // Only boxed floats remain: three's uniforms share one {value} shape, so V8 boxes every
  // float written to them (16 B each, ~8 per frame). A per-frame object or array adds 40+ B.
  const perFrame = (process.memoryUsage().heapUsed - before) / 20000;
  assert.ok(perFrame < 160, `${perFrame.toFixed(1)} bytes per update`);
});

test('distant objective glyphs are present in the LED atlas', () => {
  const { data } = ledData();
  assert.equal(DISTANT_OBJECTIVES.length, OBJECTIVES.length);
  DISTANT_OBJECTIVES.forEach((word, i) => {
    assert.ok(word.length >= 4 && word.length <= 5);
    for (const ch of word) assert.ok(FONT[ch], ch);
    const row = 128 + i * 8;
    assert.ok(data.subarray(row * LED_W, (row + 7) * LED_W).some(Boolean), word);
  });
});
