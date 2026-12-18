import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createChamber, createFlicker } from '../../src/chamber/index.js';
import { trailPoints } from '../../src/chamber/props.js';
import { decalPlacements, drawAtlas, ATLAS } from '../../src/chamber/decals.js';
import { level } from '../../src/level.js';
import { level as boxRoom } from '../fixtures/spillway-box.js'; // the original box room: drop-in tile ceiling

const build = (lv = level) => createChamber(new THREE.Scene(), lv, { loadTexture: () => new THREE.Texture(), loadModel: null });

test('trail dots run from the pad to the door in one instanced pair', () => {
  const pts = trailPoints(level);
  assert.ok(pts.length >= 12);
  const gaps = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  assert.ok(Math.max(...gaps) - Math.min(...gaps) < 0.08, `near-even spacing ${gaps}`);
  const [dx, , dz] = level.door.position;
  const last = pts.at(-1);
  assert.ok(Math.abs(last[0] - dx) < 1e-9 && last[1] > dz && last[1] < dz + 0.6);
  const c = build();
  const dots = c.root.getObjectByName('indicator.trailDots');
  assert.ok(dots.isInstancedMesh && dots.count === pts.length);
  assert.ok(c.root.getObjectByName('indicator.trailBezel').isInstancedMesh);
});

test('trail lights up in sequence, holds, and switches off in sequence; dt 0 freezes it', () => {
  const c = build();
  const dots = c.root.getObjectByName('indicator.trailDots');
  const n = trailPoints(level).length;
  const prog = () => dots.userData.progress.value;
  c.update({ powered: true }, 0);
  assert.equal(prog(), 0);
  const seen = [];
  for (let i = 0; i < 120; i++) { c.update({ powered: true }, 1 / 60); seen.push(prog()); }
  assert.ok(seen.every((v, i) => i === 0 || v >= seen[i - 1]), 'monotonic rise');
  assert.ok(seen[5] > 0 && seen[5] < n, 'travels rather than snapping');
  assert.equal(seen.at(-1), n);
  c.update({ powered: false }, 0);
  assert.equal(prog(), n, 'dt 0 holds');
  for (let i = 0; i < 120; i++) c.update({ powered: false }, 1 / 60);
  assert.equal(prog(), 0);
});

test('failing tube schedule is seeded, bounded and frozen by dt 0', () => {
  const a = createFlicker(3), b = createFlicker(3);
  const la = [], lb = [], bursts = [];
  let prev = null;
  for (let i = 0; i < 60 * 120; i++) {
    la.push(a.step(1 / 60)); lb.push(b.step(1 / 60));
    if (a.start !== prev) { bursts.push([a.start, a.duration]); prev = a.start; }
  }
  assert.deepEqual(la, lb);
  assert.ok(la.some((v) => v < 0.6), 'it does dip');
  assert.ok(la.filter((v) => v < 1).length < la.length * 0.15, 'mostly healthy');
  assert.ok(Math.min(...la) >= 0.1, 'never fully dark');
  for (let i = 0; i < bursts.length; i++) {
    const [s, d] = bursts[i];
    assert.ok(d >= 0.08 && d <= 0.6, `duration ${d}`);
    if (i) assert.ok(s - (bursts[i - 1][0] + bursts[i - 1][1]) >= 4 - 1e-9 && s - (bursts[i - 1][0] + bursts[i - 1][1]) <= 12 + 1e-9);
  }
  // freeze mid-burst
  const f = createFlicker(3);
  f.step(f.start + f.duration * 0.15);
  const t = f.time, l = f.level;
  for (let i = 0; i < 10; i++) f.step(0);
  assert.equal(f.time, t);
  assert.equal(f.level, l);
});

test('chamber drives the failing panel and its light from the effect clock, no new lights', () => {
  const k2 = build(); // the lab kit's failing trough drives the same light
  const kl = k2.root.getObjectByName('light.failing'), kb = kl.intensity;
  k2.update({}, k2.flicker.start + k2.flicker.duration * 0.5 - k2.flicker.time);
  assert.ok(k2.flicker.level < 1 && Math.abs(kl.intensity - kb * k2.flicker.level) < 1e-9);
  const c = build(boxRoom);
  const lights = () => { const out = []; c.root.traverse((o) => o.isLight && out.push(o)); return out; };
  const before = lights().length;
  const light = c.root.getObjectByName('light.failing'), tile = c.root.getObjectByName('ceiling.failing');
  const base = light.intensity;
  c.update({}, c.flicker.start + c.flicker.duration * 0.5 - c.flicker.time);
  const k = c.flicker.level;
  assert.ok(Math.abs(light.intensity - base * k) < 1e-9);
  assert.ok(Math.abs(tile.material.color.r - tile.material.userData.base.r * k) < 1e-9);
  c.update({}, 0);
  assert.equal(c.flicker.level, k, 'paused game keeps the state');
  assert.equal(lights().length, before);
});

test('ceiling tiles sit above the dispenser flange; diffusers keep clear of the trunk', () => {
  const c = build(boxRoom);
  const box = (n) => new THREE.Box3().setFromObject(c.root.getObjectByName(n));
  for (const n of ['ceiling.tiles', 'ceiling.lights', 'ceiling.failing']) assert.ok(box(n).min.y >= 8.95 - 1e-6, `${n} hangs into the dispenser flange`);
  const pos = c.root.getObjectByName('ceiling.lights').geometry.attributes.position, d = level.dispenser.position;
  for (let i = 0; i < pos.count; i++) assert.ok(Math.hypot(pos.getX(i) - d[0], pos.getZ(i) - d[2]) > 0.45, 'diffuser over the trunk');
});

// world rect of a host on its face plane
const hostBox = (h, pad) => {
  const half = [0, 1, 2].map((k) => (Math.abs(h.right[k]) * h.width + Math.abs(h.up[k]) * h.height) / 2 + pad);
  return new THREE.Box3(new THREE.Vector3(...h.center.map((v, k) => v - half[k] - 0.05)), new THREE.Vector3(...h.center.map((v, k) => v + half[k] + 0.05)));
};

test('stickers sit on plain wall or floor faces, never on hosts or glass, clear of the door sign side', () => {
  const placements = decalPlacements(level);
  assert.ok(placements.length >= 7);
  for (const p of placements) {
    const c = new THREE.Vector3(...p.center), n = new THREE.Vector3(...p.normal), u = new THREE.Vector3(...p.up), r = new THREE.Vector3().crossVectors(u, n);
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => c.clone().addScaledVector(r, (a * p.size[0]) / 2).addScaledVector(u, (b * p.size[1]) / 2));
    for (const q of [c, ...corners]) {
      // the surface right behind every corner is a non-host, non-glass solid
      const behind = q.clone().addScaledVector(n, -0.01);
      const owner = level.solids.find((s) => behind.toArray().every((v, k) => v >= s.min[k] - 1e-6 && v <= s.max[k] + 1e-6));
      assert.ok(owner, `${p.sticker} corner floats at ${q.toArray()}`);
      assert.ok(!['glass', 'prop', 'trim'].includes(owner.surface), `${p.sticker} on ${owner.id}`);
      for (const h of level.hosts) assert.ok(!hostBox(h, 0.3).containsPoint(q), `${p.sticker} within 0.3 m of host ${h.id}`);
    }
  }
  const exit = placements.find((p) => p.sticker === 'exit');
  const d = level.door;
  assert.ok(exit.center[0] + exit.size[0] / 2 <= d.position[0] - d.width / 2 - 0.6, 'exit sticker keeps 0.6 m from the frame');
  const data = drawAtlas();
  assert.equal(data.length, ATLAS * ATLAS * 4);
  assert.ok(data.some((v, i) => i % 4 === 3 && v === 255));
});
