import test from 'node:test';
import assert from 'node:assert/strict';
import { springStep } from '../../src/fx/common.js';
import { PerspectiveCamera, Vector3 } from 'three';
import { createTool, createToolMotion, muzzleWorld } from '../../src/tool.js';

test('calibrated muzzle tracks the resting and held poses across screen sizes', () => {
  // Screen fractions from the top left, projected independently from the final tuner pose.
  for (const [aspect, rest, held] of [
    [4 / 3,   [0.56660, 0.79197], [0.56678, 0.94275]],
    [16 / 10, [0.59269, 0.78279], [0.59294, 0.93349]],
    [16 / 9,  [0.60835, 0.78279], [0.60865, 0.93349]],
    [21 / 9,  [0.64192, 0.78279], [0.64231, 0.93349]],
  ]) {
    const camera = new PerspectiveCamera(70, aspect, 0.025, 100);
    for (const [dip, [expectedX, expectedY]] of [rest, held].entries()) {
      const point = muzzleWorld(camera, dip, new Vector3()).project(camera);
      const x = (1 + point.x) / 2, y = (1 - point.y) / 2;
      assert.ok(Math.abs(x - expectedX) < 0.0001 && Math.abs(y - expectedY) < 0.0001,
        `aspect ${aspect}, dip ${dip} projected muzzle to ${x}, ${y}`);
    }
  }
});

const snap = (over = {}) => ({
  player: { position: [0, 0.9, 9], velocity: [0, 0, 0], grounded: true, yaw: 0, pitch: 0, ...over.player },
  held: false, slots: [null, null], ...over,
});

test('spring settles on the same curve at 30, 60 and 144 Hz', () => {
  const run = hz => {
    const s = { x: 1, v: -3 }, samples = [];
    for (let i = 1; i <= hz * 1.5; i++) {
      springStep(s, 0.25, 14, 0.55, 1 / hz);
      if (i % (hz / 6) === 0) samples.push(s.x);
    }
    return samples;
  };
  const [a, b, c] = [30, 60, 144].map(run);
  for (let i = 0; i < a.length; i++) {
    assert.ok(Math.abs(a[i] - b[i]) < 1e-9 && Math.abs(a[i] - c[i]) < 1e-9, `sample ${i}: ${a[i]} ${b[i]} ${c[i]}`);
  }
  assert.ok(Math.abs(a.at(-1) - 0.25) < 1e-3);
});

test('viewmodel motion (land, recoil, walk stop) matches across frame rates', () => {
  const run = hz => {
    const motion = createToolMotion({ reducedMotion: false }), dt = 1 / hz, out = [];
    // Inputs change only on 1/6 s boundaries shared by every rate; events land at t = 0.
    motion.update(snap(), { events: [], dt: 0 });
    motion.update(snap(), { events: [{ kind: 'shot', slot: 0, result: 'rejected' }, { kind: 'land', speed: 6 }], dt: 0 });
    for (let i = 1; i <= hz * 2; i++) {
      const walking = i * dt > 1 / 6 - 1e-9 && i * dt < 1 / 2 - 1e-9;
      const state = motion.update(snap({ player: { velocity: walking ? [0, 0, -5] : [0, 0, 0] } }), { events: [], dt });
      if (i % (hz / 6) === 0) out.push([state.position.toArray(), state.rotation.toArray(), state.recoil]);
    }
    return out;
  };
  const [a, b, c] = [30, 60, 144].map(run);
  const flat = x => x.flat(3);
  const fa = flat(a), fb = flat(b), fc = flat(c);
  // Walk speed changes once per frame, so allow a small tolerance against the exact springs.
  for (let i = 0; i < fa.length; i++) {
    assert.ok(Math.abs(fa[i] - fb[i]) < 2e-3 && Math.abs(fa[i] - fc[i]) < 2e-3, `value ${i}: ${fa[i]} ${fb[i]} ${fc[i]}`);
  }
  // Fully settled after two seconds, apart from breathing.
  const last = a.at(-1);
  assert.ok(Math.abs(last[2]) < 1e-4);
  assert.ok(last[0].every(v => Math.abs(v) < 3e-3));
});

const fakeRenderer = () => ({
  autoClear: true, renders: 0,
  getDrawingBufferSize(v) { return v.set(1600, 900); },
  clearDepth() {}, render() { this.renders++; },
});

test('recoil and lens flare trigger on a rejected shot with no slot revision change', () => {
  const renderer = fakeRenderer();
  const tool = createTool(renderer, {});
  const s = snap();
  tool.render(s, { events: [], dt: 1 / 60, time: 0 }, true);
  assert.equal(tool.motion.state.recoil, 0);
  tool.render(s, { events: [{ kind: 'shot', slot: 1, result: 'rejected', position: [0, 1, 0], normal: [0, 0, 1] }], dt: 1 / 60, time: 1 / 60 }, true);
  assert.ok(tool.motion.state.muzzle > 0.5, 'muzzle cue on the shot frame');
  tool.render(s, { events: [], dt: 1 / 60, time: 2 / 60 }, true);
  assert.ok(tool.motion.state.recoil > 0.3, `recoil ${tool.motion.state.recoil}`);
  assert.ok(tool.motion.state.lenses[1].flare > 0.3);
  assert.equal(tool.motion.state.lenses[0].flare, 0);
  assert.equal(tool.motion.state.shots, 1);
  // A slot revision change alone does not kick.
  const motion = createToolMotion();
  motion.update(s, { events: [], dt: 1 / 60 });
  motion.update(snap({ slots: [{ revision: 3 }, null] }), { events: [], dt: 1 / 60 });
  assert.equal(motion.state.recoil, 0);
  // Blocked shots give a smaller dry kick.
  motion.update(s, { events: [{ kind: 'shot', slot: 0, result: 'blocked' }], dt: 1 / 60 });
  motion.update(s, { events: [], dt: 1 / 60 });
  assert.ok(motion.state.recoil > 0 && motion.state.recoil < 0.5);
  assert.equal(renderer.renders, 3);
  tool.dispose();
});

test('landing fires once whether the sim sends land, the grounded edge happens, or both', () => {
  const motion = createToolMotion();
  const air = snap({ player: { grounded: false, velocity: [0, -6, 0] } });
  const ground = snap();
  motion.update(air, { events: [], dt: 1 / 60 });
  motion.update(air, { events: [], dt: 1 / 60 });
  motion.update(ground, { events: [], dt: 1 / 60 });
  assert.equal(motion.state.lands, 1, 'fallback from grounded edge');
  motion.update(air, { events: [], dt: 1 / 60 });
  motion.update(ground, { events: [{ kind: 'land', speed: 6 }], dt: 1 / 60 });
  assert.equal(motion.state.lands, 2, 'event and edge together count once');
  motion.update(air, { events: [], dt: 1 / 60 });
  motion.update(ground, { events: [], dt: 1 / 60 });
  assert.equal(motion.state.lands, 2, 'once the sim sends land, the fallback stays off');
});

test('reduced motion scales bob and sway to near zero', () => {
  const amp = reducedMotion => {
    const motion = createToolMotion({ reducedMotion });
    let max = 0;
    for (let i = 0; i < 240; i++) {
      const state = motion.update(snap({ player: { velocity: [0, 0, -5], yaw: 0.3 * Math.sin(i / 20) } }), { events: [], dt: 1 / 120 });
      max = Math.max(max, Math.abs(state.position.x), Math.abs(state.rotation.y));
    }
    return max;
  };
  assert.ok(amp(true) < amp(false) * 0.12, `${amp(true)} vs ${amp(false)}`);
});

test('shroud flares, core kicks and rings whip round on a shot, then settle; revisions alone do nothing', () => {
  const motion = createToolMotion({ reducedMotion: false });
  const s = snap(), step = (events = [], dt = 1 / 60, over) => motion.update(over || s, { events, dt });
  step([], 0);
  for (let i = 0; i < 60; i++) step();
  const rest = { ...motion.state, rings: motion.state.ringA };
  assert.ok(Math.abs(rest.shroudL) < 1e-3 && Math.abs(rest.core) < 1e-4);
  // Revision change without a shot: no articulation.
  step([], 1 / 60, snap({ slots: [{ revision: 9 }, null] }));
  assert.ok(Math.abs(motion.state.shroudL) < 1e-3 && Math.abs(motion.state.core) < 1e-4 && motion.state.recoil === 0);
  step([{ kind: 'shot', slot: 0, result: 'placed' }]);
  let peakOpen = 0, peakCore = 0, peakRecoil = 0;
  const ringStart = motion.state.ringA;
  for (let i = 0; i < 12; i++) {
    step();
    peakOpen = Math.max(peakOpen, motion.state.shroudL);
    peakCore = Math.max(peakCore, motion.state.core);
    peakRecoil = Math.max(peakRecoil, motion.state.position.z);
  }
  assert.ok(peakOpen > 0.2, `shroud opened ${peakOpen}`);
  assert.ok(peakCore > 0.015, `core kicked ${peakCore}`);
  assert.ok(peakRecoil > 0.05, `recoil travel ${peakRecoil}`);
  assert.ok(motion.state.ringA - ringStart > 1.5, 'rings spun up');
  // Settles: recoil within 200 ms, shroud back to rest within half a second.
  for (let i = 0; i < 2; i++) step();
  assert.ok(Math.abs(motion.state.position.z) < 0.006, `recoil settled ${motion.state.position.z}`);
  for (let i = 0; i < 20; i++) step();
  assert.ok(Math.abs(motion.state.shroudL) < 0.01 && Math.abs(motion.state.core) < 0.002);
});

test('carrying opens the shroud partway and spins the rings faster; dt 0 freezes the mechanism', () => {
  const motion = createToolMotion({ reducedMotion: false });
  const held = snap({ held: true });
  motion.update(held, { events: [], dt: 0 });
  for (let i = 0; i < 120; i++) motion.update(held, { events: [], dt: 1 / 60 });
  assert.ok(motion.state.shroudL > 0.08 && motion.state.shroudL < 0.25, `carry shroud ${motion.state.shroudL}`);
  const a0 = motion.state.ringA;
  motion.update(held, { events: [], dt: 1 / 60 });
  assert.ok(motion.state.ringA - a0 > 0.08, 'hum rotation ~7 rad/s');
  const frozen = JSON.stringify(motion.state);
  for (let i = 0; i < 10; i++) motion.update(held, { events: [], dt: 0 });
  assert.equal(JSON.stringify(motion.state), frozen);
});

test('rejected kicks less, blocked stutters, reduced motion halves the kick', () => {
  const peak = (result, reducedMotion = false) => {
    const motion = createToolMotion({ reducedMotion });
    motion.update(snap(), { events: [], dt: 0 });
    motion.update(snap(), { events: [{ kind: 'shot', slot: 0, result }], dt: 1 / 60 });
    let p = 0;
    for (let i = 0; i < 12; i++) p = Math.max(p, motion.update(snap(), { events: [], dt: 1 / 120 }).position.z);
    return p;
  };
  const placed = peak('placed'), rejected = peak('rejected'), blocked = peak('blocked');
  assert.ok(rejected < placed && rejected > placed * 0.6, `${rejected} vs ${placed}`);
  assert.ok(blocked < placed * 0.4);
  assert.ok(peak('placed', true) < placed * 0.6);
});

test('rapid fire vents pooled puffs; a single shot and dt 0 do not', () => {
  const renderer = fakeRenderer();
  const tool = createTool(renderer, {});
  const s = snap(), shot = { kind: 'shot', slot: 0, result: 'placed', position: [0, 1, 0], normal: [0, 0, 1] };
  let time = 0;
  const frame = (events = [], dt = 1 / 60) => tool.render(s, { events, dt, time: (time += dt) }, true);
  frame([], 0);
  frame([shot]);
  for (let i = 0; i < 60; i++) frame();
  assert.equal(tool.vents.emitted, 0, 'one shot does not vent');
  for (let i = 0; i < 8; i++) { frame([shot]); for (let k = 0; k < 5; k++) frame(); }
  for (let i = 0; i < 30; i++) frame();
  const n = tool.vents.emitted;
  assert.ok(n > 5 && n <= 200, `vented ${n}`);
  for (let i = 0; i < 30; i++) frame([], 0);
  assert.equal(tool.vents.emitted, n);
  tool.dispose();
});
