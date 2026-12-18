import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createChamber, shellRegions, splitRect, tilePanels, PANEL_DEPTH } from '../../src/chamber/index.js';
import { level } from '../../src/level.js';
import { level as box } from '../fixtures/spillway-box.js'; // the original box room: shell-only paths
import { dressingPlacements, MODELS } from '../../src/chamber/dressing.js';
import { glassFixtures, createGlassMaterial } from '../../src/chamber/glass.js';
import fs from 'node:fs';

const build = (lv = level) => {
  const scene = new THREE.Scene();
  return { scene, chamber: createChamber(scene, lv, { loadTexture: () => new THREE.Texture(), loadModel: null }) };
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
  const solids = level.solids.map((s) => solidBox(s).expandByScalar(1e-3));
  const v = new THREE.Vector3();
  let checked = 0;
  chamber.root.updateMatrixWorld(true);
  chamber.root.traverse((o) => {
    if (!o.userData.shell) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      assert.ok(solids.some((s) => s.containsPoint(v)), `${o.name} vertex ${v.toArray()} leaks outside collision`);
      checked++;
    }
  });
  assert.ok(checked > 10000);
});

// The lab kit dresses the tutorial's rooms itself; the box room has every face on the shell.
test('exposed solid faces are fully covered by panel fronts', () => {
  const fronts = shellRegions(box).flatMap(tilePanels).map((p) => {
    const half = new THREE.Vector3(...p.size).multiplyScalar(0.5);
    return new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...p.center), half.multiplyScalar(2));
  });
  const probes = [[0, 0, 9.5], [-6.5, 0, 8.2], [-4, 1.4, 3], [4, 3.4, -9], [-7.99, 4, 0]];
  for (const p of probes) {
    const v = new THREE.Vector3(...p);
    assert.ok(fronts.some((box) => box.clone().expandByScalar(0.01).containsPoint(v)), `no panel at ${p}`);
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

const B3 = (a, b) => new THREE.Box3(new THREE.Vector3(...a), new THREE.Vector3(...b));
const VESTIBULE = B3([-6, 2, -13], [-4, 4.9, -10.5]);
// floor tops up to jump + head clearance, inside walls, per layout
const AIRS = new Map([
  [box, [B3([-8, 0, 2], [8, 3.2, 11]), B3([-8, 2, -10], [8, 5.2, -4]), VESTIBULE]],
  [level, [
    B3([0, 0, 5], [4, 3.2, 11]), B3([4.5, 0, 4.5], [12, 3.2, 11]), // lobby, portal lab
    B3([0, 2, 2.12], [8, 5.2, 4.5]), B3([8.12, 2, 0], [12, 5.2, 4.5]), // gallery, landing
    B3([-8, 0, 2.12], [-0.5, 3.2, 11]), B3([-8, 2, -10], [8, 5.2, -4]), VESTIBULE, // bay, power deck
  ]],
]);
const AIR = AIRS.get(level);
const intrudes = (b, air = AIR) => air.some((a) => a.intersectsBox(b.clone().expandByScalar(-1e-3)));

test('decor stays out of walkable air', () => {
  for (const lv of [level, box]) {
    const { chamber } = build(lv), air = AIRS.get(lv);
    for (const { name, box: b } of boxes(chamber.root, (o) => o.userData.decor)) {
      assert.ok(!intrudes(b, air), `${lv.id}: ${name} intrudes into walkable space`);
    }
    // glass fixings may sit in walkable air only inside a solid (flush with the rail glass)
    const solids = lv.solids.map((s) => solidBox(s).expandByScalar(1e-3));
    const fixtures = glassFixtures(lv);
    assert.ok(fixtures.length > 40);
    for (const f of fixtures) {
      const b = B3(f.min, f.max);
      assert.ok(!intrudes(b, air) || solids.some((s) => s.containsBox(b)), `${lv.id}: ${f.name} intrudes into walkable space`);
    }
  }
});

test('glass renders exactly at every glass solid, transparent and after the water', () => {
  const { chamber } = build();
  const glass = level.solids.filter((s) => s.surface === 'glass' && !s.kit); // kit partitions: the lab kit's own glass
  assert.ok(glass.length >= 2);
  for (const s of glass) {
    const meshes = boxes(chamber.root, (o) => o.userData.glass === s.id);
    assert.equal(meshes.length, 1, `one mesh for ${s.id}`);
    const { box } = meshes[0];
    assert.ok(box.min.distanceTo(new THREE.Vector3(...s.min)) < 1e-6 && box.max.distanceTo(new THREE.Vector3(...s.max)) < 1e-6, `${s.id} mesh ${box.min.toArray()} ${box.max.toArray()}`);
  }
  chamber.root.traverse((o) => {
    if (!o.userData.glass) return;
    assert.ok(o.renderOrder > chamber.water.renderOrder, `${o.name} renders before the water`);
    assert.equal(o.castShadow, false);
    for (const m of [o.material].flat()) {
      assert.equal(m.transparent, true, `${o.name} ${m.name}`);
      assert.equal(m.depthWrite, false, `${o.name} ${m.name}`);
      assert.ok(m.opacity < 1);
    }
  });
});

test('glass shader patch hooks into the current three.js chunks', () => {
  const m = createGlassMaterial();
  const shader = { uniforms: {}, fragmentShader: THREE.ShaderLib.standard.fragmentShader, vertexShader: '' };
  m.onBeforeCompile(shader);
  assert.ok(shader.fragmentShader.includes('glassF') && !shader.fragmentShader.includes('#include <opaque_fragment>'));
  assert.ok(!shader.fragmentShader.includes('#include <premultiplied_alpha_fragment>'));
  assert.ok(m.premultipliedAlpha && shader.uniforms.fresnelAlpha && shader.uniforms.specBoost);
});

test('host finish stays off glass, fixings and the booth', () => {
  const { chamber } = build();
  const host = chamber.materials.host;
  let n = 0;
  chamber.root.traverse((o) => {
    if (!o.isMesh || !(o.userData.glass || o.userData.fixture)) return;
    for (const m of [o.material].flat()) {
      n++;
      assert.notEqual(m, host, `${o.name} uses the host material`);
      assert.ok(!m.map || m.map !== host.map, `${o.name} uses the host texture`);
    }
  });
  assert.ok(n >= 6);
  const booth = ['booth.floor', 'booth.roof'].map((id) => solidBox(level.solids.find((s) => s.id === id))).reduce((a, b) => a.union(b)).expandByScalar(1e-3);
  for (const f of glassFixtures(level).filter((f) => f.name.startsWith('booth.'))) {
    assert.ok(booth.containsBox(new THREE.Box3(new THREE.Vector3(...f.min), new THREE.Vector3(...f.max))), `${f.name} leaves the booth`);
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

// node bounds straight from the GLB JSON chunk (POSITION min/max), no textures needed
function glbBounds(url) {
  const b = fs.readFileSync(new URL('../../game/' + url, import.meta.url));
  const j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
  const out = {};
  for (const n of j.nodes) {
    if (n.mesh == null) continue;
    const box = new THREE.Box3();
    for (const p of j.meshes[n.mesh].primitives) {
      const a = j.accessors[p.attributes.POSITION];
      box.union(new THREE.Box3(new THREE.Vector3(...a.min), new THREE.Vector3(...a.max)));
    }
    out[n.name] = box;
  }
  return out;
}

test('sourced kit pieces exist, stay out of walkable air and inside the room', () => {
  const kits = Object.fromEntries(Object.entries(MODELS).map(([k, url]) => [k, glbBounds(url)]));
  const room = new THREE.Box3(new THREE.Vector3(-8, -3, -13), new THREE.Vector3(8, 9, 11));
  const placements = dressingPlacements(level);
  assert.ok(placements.length > 50);
  for (const p of placements) {
    const local = kits[p.model][p.node];
    assert.ok(local, `${p.model} lacks ${p.node}`);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...p.position), new THREE.Quaternion().setFromEuler(new THREE.Euler(...p.rotation)), new THREE.Vector3(1, 1, 1));
    const box = local.clone().applyMatrix4(m);
    assert.ok(!intrudes(box), `${p.node} at ${p.position} intrudes into walkable space`);
    assert.ok(room.clone().expandByScalar(0.01).containsBox(box), `${p.node} at ${p.position} pokes into a wall`);
  }
});

test('cell mesh hides while no cell body exists and returns with one', () => {
  const { chamber } = build();
  chamber.update({ cell: null });
  assert.equal(chamber.cellMesh.visible, false);
  chamber.update({ cell: { position: [0, 1, 0], quaternion: [0, 0, 0, 1] } });
  assert.equal(chamber.cellMesh.visible, true);
  chamber.update({ padDepth: 0 }); // a snapshot without a cell field keeps it visible
  assert.equal(chamber.cellMesh.visible, true);
});
