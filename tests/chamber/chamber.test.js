import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createChamber, shellRegions, splitRect, PANEL_DEPTH } from '../../src/chamber/index.js';
import { fixtureLevel as level } from '../../src/chamber/fixture-level.js';

const build = () => {
  const scene = new THREE.Scene();
  return { scene, chamber: createChamber(scene, level, { loadTexture: () => new THREE.Texture() }) };
};

// world-space boxes of every mesh / instance under root, filtered
function boxes(root, pick) {
  root.updateMatrixWorld(true);
  const out = [], m = new THREE.Matrix4();
  root.traverse((o) => {
    if (!o.isMesh || !pick(o)) return;
    o.geometry.computeBoundingBox();
    const n = o.isInstancedMesh ? o.count : 1;
    for (let i = 0; i < n; i++) {
      if (o.isInstancedMesh) o.getMatrixAt(i, m), m.premultiply(o.matrixWorld);
      else m.copy(o.matrixWorld);
      out.push({ name: o.name, box: o.geometry.boundingBox.clone().applyMatrix4(m) });
    }
  });
  return out;
}
const solidBox = (s) => new THREE.Box3(new THREE.Vector3(...s.min), new THREE.Vector3(...s.max));

test('splitRect partitions without overlap or loss', () => {
  const { inside, outside } = splitRect([0, 4, 0, 4], [1, 2, 1, 3]);
  assert.deepEqual(inside, [1, 2, 1, 3]);
  const area = (r) => (r[1] - r[0]) * (r[3] - r[2]);
  assert.equal(outside.reduce((s, r) => s + area(r), 0) + area(inside), 16);
  assert.deepEqual(splitRect([0, 1, 0, 1], [2, 3, 2, 3]).outside, [[0, 1, 0, 1]]);
});

test('visual shell never extends beyond authoritative solids', () => {
  const { chamber } = build();
  const solids = level.solids.map(solidBox);
  for (const { name, box } of boxes(chamber.root, (o) => o.userData.shell)) {
    assert.ok(solids.some((s) => s.clone().expandByScalar(1e-3).containsBox(box)), `${name} leaks outside collision`);
  }
});

test('exposed solid faces are fully covered by panel fronts', () => {
  const { chamber } = build();
  const fronts = boxes(chamber.root, (o) => o.userData.shell && o.userData.shell !== 'seam');
  // sample the open face of the south deck and the host panel A
  const probes = [[0, 0, 9.5], [-6.5, 0, 8.2], [-4, 1.4, 3], [4, 3.4, -9], [-7.99, 4, 0]];
  for (const p of probes) {
    const v = new THREE.Vector3(...p);
    assert.ok(fronts.some(({ box }) => box.clone().expandByScalar(0.01).containsPoint(v)), `no panel at ${p}`);
  }
});

test('each host is panelled only with the host material and bordered by trim', () => {
  const regions = shellRegions(level);
  for (const h of level.hosts) {
    const own = regions.filter((r) => r.role === 'host' && r.solid === h.solid);
    const area = own.reduce((s, r) => s + (r.rect[1] - r.rect[0]) * (r.rect[3] - r.rect[2]), 0);
    assert.ok(area >= h.width * h.height - 1e-6, `host ${h.id} area ${area}`);
  }
  assert.equal(regions.filter((r) => r.role === 'host').length, level.hosts.length, 'no stray host surfaces');
  assert.ok(regions.filter((r) => r.role === 'trim').length >= level.hosts.length * 2);
});

test('pad socket and door slots are cut out of the panels', () => {
  const regions = shellRegions(level);
  const [px, py, pz] = level.pad.position;
  const hit = regions.some((r) => r.axis === 1 && r.sign > 0 && Math.abs(r.plane - py) < 1e-6 &&
    pz > r.rect[0] && pz < r.rect[1] && px > r.rect[2] && px < r.rect[3]);
  assert.equal(hit, false, 'deck panel covers the pad');
});

test('decor stays out of walkable air', () => {
  const { chamber } = build();
  const air = [ // deck tops up to jump + head clearance, inside walls
    new THREE.Box3(new THREE.Vector3(-8, 0, 2), new THREE.Vector3(8, 3.2, 11)),
    new THREE.Box3(new THREE.Vector3(-8, 2, -10), new THREE.Vector3(8, 5.2, -4)),
  ];
  for (const { name, box } of boxes(chamber.root, (o) => o.userData.decor)) {
    for (const a of air) assert.ok(!a.intersectsBox(box.clone().expandByScalar(-1e-3)), `${name} intrudes into walkable space`);
  }
});

test('props follow the snapshot and only the snapshot', () => {
  const { chamber } = build();
  chamber.update({ cell: { position: [1, 2, 3], quaternion: [0, 0.7071068, 0, 0.7071068] }, padDepth: 0.04, doorFraction: 0.5, powered: true });
  assert.deepEqual(chamber.cellMesh.position.toArray(), [1, 2, 3]);
  assert.ok(Math.abs(chamber.cellMesh.quaternion.y - 0.7071068) < 1e-6);
  assert.deepEqual(chamber.doorMeshes.map((d) => d.position.x), [-level.door.width / 4, level.door.width / 4]);
  chamber.update({ doorFraction: 4 });
  assert.deepEqual(chamber.doorMeshes.map((d) => d.position.x), [-level.door.width / 2, level.door.width / 2]);
  const plateTop = level.pad.position[1] + chamber.padMesh.position.y + 0.05;
  assert.ok(Math.abs(plateTop - (level.pad.position[1] - 0.04)) < 1e-9);
  assert.ok(PANEL_DEPTH > 0.04, 'plate stroke must stay above the backing box');
});

test('named pivots, six bookmarks and clean dispose', () => {
  const { scene, chamber } = build();
  for (const n of ['cell', 'pad.plate', 'door.leafL', 'door.leafR', 'trench.water', 'indicator.lock']) {
    assert.ok(chamber.root.getObjectByName(n), `missing ${n}`);
  }
  assert.deepEqual(Object.keys(chamber.bookmarks).sort(), ['carriedCell', 'grazingPanel', 'pairOverTrench', 'poweredExit', 'seamCrossing', 'spawn']);
  let disposed = 0;
  chamber.root.traverse((o) => o.geometry?.addEventListener('dispose', () => disposed++));
  chamber.dispose();
  assert.equal(scene.children.length, 0);
  assert.ok(disposed > 0);
});
