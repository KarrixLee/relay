// Chamber 3's renderer (src/chamber/lockdown.js) and its units (sentry.js), built in Node.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLockdown, visibleZones, zoneOf } from '../../src/chamber/lockdown.js';
import { level } from '../../src/level3.js';
import { createSimulation } from '../../src/sim/index.js';

const build = () => {
  const scene = new THREE.Scene();
  return { scene, chamber: createLockdown(scene, level, { loadTexture: () => new THREE.Texture(), loadModel: null }) };
};
const count = (root) => {
  let draws = 0, tris = 0;
  root.traverseVisible((o) => {
    if (!(o.isMesh || o.isPoints) || !o.geometry) return;
    const n = o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count;
    const groups = Array.isArray(o.material) ? o.material.length : 1;
    draws += groups; tris += (n / 3) * (o.count ?? 1);
  });
  return { draws, tris };
};

test('builds chamber 3 without a DOM, with a group per zone, and steps with the sim', async () => {
  const { scene, chamber } = build();
  assert.equal(chamber.root.parent, scene);
  assert.deepEqual([...chamber.zones.keys()], level.zones.map((z) => z.id));
  for (const [, g] of chamber.zones) assert.ok(g.children.length > 0);
  await chamber.ready;
  const sim = createSimulation(level);
  for (let i = 0; i < 60; i++) sim.step({});
  const s = sim.snapshot();
  chamber.update(s, 1 / 60);
  const cam = new THREE.PerspectiveCamera();
  cam.position.fromArray(s.eye.position);
  chamber.fx(s, { events: [{ kind: 'zap', sourceId: 'R1', position: [10, 3, 31], to: [0, 0, 40] }] }, cam);
  chamber.update(s, 1 / 60);
  chamber.dispose();
  assert.equal(chamber.root.parent, null);
});

test('zone culling: only the camera zone and what it can see, plus what open portals show', () => {
  const { chamber } = build();
  const cam = new THREE.PerspectiveCamera();
  cam.position.set(0, 1.6, 57);
  chamber.fx({ slots: [null, null] }, {}, cam);
  const on = [...chamber.zones].filter(([, g]) => g.visible).map(([id]) => id);
  assert.deepEqual(on, ['corridor', 'obs', 'hall']);
  assert.ok(visibleZones(level, 'atrium', [{ hostId: 'E' }]).has('ledge'));
  assert.ok(visibleZones(level, 'lab', [null, { hostId: 'K' }]).has('ledge'), "a portal adds its host's zone");
  // every zone sees itself; pvs is symmetric enough that a neighbour sees back
  for (const [z, list] of Object.entries(level.pvs)) {
    assert.ok(list.includes(z));
    for (const o of list) assert.ok(level.pvs[o].includes(z), `${o} sees back into ${z}`);
  }
  for (const h of level.hosts) assert.ok(zoneOf(level, h.center));
  // far outside every zone (the dev camera): draw everything
  cam.position.set(200, 50, 0);
  chamber.fx({}, {}, cam);
  assert.ok([...chamber.zones.values()].every((g) => g.visible));
});

test('the worst static view stays inside the draw and triangle budget', () => {
  const { chamber } = build();
  const cam = new THREE.PerspectiveCamera();
  let worst = { draws: 0, tris: 0 };
  for (const z of level.zones) {
    cam.position.fromArray(z.min.map((v, k) => (v + z.max[k]) / 2));
    chamber.fx({ slots: [null, null] }, {}, cam);
    const n = count(chamber.root);
    if (n.draws > worst.draws) worst = { ...n, zone: z.id };
  }
  // this counts every visible mesh (no frustum test), so it is above what any one view draws
  cam.position.set(200, 50, 0); chamber.fx({}, {}, cam);
  console.log('worst culled', JSON.stringify(worst), 'unculled', JSON.stringify(count(chamber.root)));
  assert.ok(worst.draws <= 260, JSON.stringify(worst));
  assert.ok(worst.tris <= 600000, JSON.stringify(worst));
});

test('sentry lights stay in the shader set across the paint lab and distant LODs', () => {
  const { scene, chamber } = build();
  const cam = new THREE.PerspectiveCamera();
  const state = createSimulation(level).snapshot();
  const counts = [];
  for (const p of [[-7,0,39], [9,0,15], [-6,0,4], [-14,0,-20]]) {
    cam.position.set(...p);
    cam.updateMatrixWorld();
    chamber.update(state, 1/60);
    chamber.fx(state, { dt: 1/60 }, cam);
    scene.updateMatrixWorld(true);
    scene.traverse(o => { if (o.isLOD) o.update(cam); });
    const spots = [];
    scene.traverseVisible(o => { if (o.isSpotLight && o.name.startsWith('robot.spot.')) spots.push(o); });
    counts.push(spots.length);
    if (p[2] === 39) {
      assert.ok(spots.find(o => o.name.endsWith('R1')).intensity > 0);
      assert.equal(spots.find(o => o.name.endsWith('R3')).intensity, 0);
    }
  }
  assert.deepEqual(counts, [3,3,3,3]);
  chamber.dispose();
});
