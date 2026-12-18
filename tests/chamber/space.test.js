import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { createSpace, debrisPlacements, shipParts, HULL, SPACE_ASSETS, DEBRIS_PAD } from '../../src/chamber/space.js';
import { level } from '../../src/level2.js';

const inside = (p, pad = 0) => p.every((c, k) => c > HULL.min[k] + pad && c < HULL.max[k] - pad);
const build = (low = false) => createSpace(new THREE.Scene(), level, { low, load: false });

test('builds without a DOM, animates and disposes', async () => {
  assert.equal(typeof document, 'undefined');
  const scene = new THREE.Scene(), space = createSpace(scene, level, { load: false });
  await space.ready;
  space.update({}, { time: 12, dt: 1 / 60 }, new THREE.PerspectiveCamera());
  assert.equal(space.root.parent, scene);
  space.dispose();
  assert.equal(space.root.parent, null);
});

test('the ship exterior stays outside the hull', () => {
  const { metal, windows, nav } = shipParts(level);
  for (const g of [...metal, ...windows]) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) assert.ok(!inside([p.getX(i), p.getY(i), p.getZ(i)], 0.001), `vertex ${[p.getX(i), p.getY(i), p.getZ(i)].map((c) => c.toFixed(2))} is inside the hull`);
  }
  for (const n of nav) assert.ok(!inside(n.slice(0, 3)));
});

test('wreckage tumbles and drifts clear of the hull', () => {
  const space = build();
  space.root.updateMatrixWorld(true);
  const box = new THREE.Box3(), sphere = new THREE.Sphere(), m = new THREE.Matrix4();
  for (const t of [0, 7, 40, 95]) {
    space.update({}, { time: t }, null);
    space.root.traverse((o) => {
      if (!o.isInstancedMesh) return;
      o.geometry.computeBoundingSphere();
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        sphere.copy(o.geometry.boundingSphere).applyMatrix4(m);
        box.set(new THREE.Vector3(...HULL.min), new THREE.Vector3(...HULL.max));
        assert.ok(!box.intersectsSphere(sphere), `${o.name} #${i} reaches the hull at t=${t}`);
      }
    });
  }
  // kit pieces are not loaded here: their placements carry the same margin
  for (const d of debrisPlacements(level)) assert.ok(!inside(d.position, -DEBRIS_PAD[d.kind] * d.scale - 1.2), `${d.kind} too close`);
});

test('vapour is born on the outside faces and leaves', () => {
  const space = build();
  let vapour;
  space.root.traverse((o) => { if (o.name === 'space.vapour') vapour = o; });
  const p = vapour.geometry.attributes.position, v = vapour.geometry.attributes.aVel;
  assert.ok(p.count > 100);
  for (let i = 0; i < p.count; i++) {
    const a = [p.getX(i), p.getY(i), p.getZ(i)], b = a.map((c, k) => c + [v.getX(i), v.getY(i), v.getZ(i)][k]);
    assert.ok(!inside(a) && !inside(b), `grain ${i} starts or heads inside`);
  }
});

test('budgets: draws, triangles, no lights, bytes', () => {
  for (const low of [false, true]) {
    const space = build(low);
    let draws = 0, tris = 0, lights = 0;
    space.root.traverse((o) => {
      if (o.isLight) lights++;
      if (!(o.isMesh || o.isPoints)) return;
      draws++;
      const g = o.geometry, n = g.index ? g.index.count : g.attributes.position.count;
      if (o.isMesh) tris += (n / 3) * (o.count ?? 1);
    });
    // kit pieces loaded at runtime: pipe 288 tris, duct pieces under 1.5k each, at most 3 sub-meshes each
    const kits = debrisPlacements(level, low).filter((d) => ['pipe', 'duct', 'bend'].includes(d.kind)).length;
    console.log(`space${low ? ' (low)' : ''}: ${draws} draws before kits, ${Math.round(tris)} tris + kits ≤ ${kits * 1500}`);
    assert.equal(lights, 0);
    assert.ok(draws + 9 <= 40, `${draws} draws`);
    assert.ok(tris + kits * 1500 <= 300_000, `${tris} tris`);
  }
  const own = [...SPACE_ASSETS.sky, SPACE_ASSETS.day, SPACE_ASSETS.night];
  const bytes = own.reduce((n, f) => n + fs.statSync(new URL(`../../game/${f}`, import.meta.url)).size, 0);
  assert.ok(bytes < 15e6, `${(bytes / 1e6).toFixed(1)} MB`);
});

test('stays original: no imports or transit rigs', () => {
  const src = fs.readFileSync(new URL('../../src/chamber/space.js', import.meta.url), 'utf8');
  assert.ok(!/transit|imports\//.test(src));
});
