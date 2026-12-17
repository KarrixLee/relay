import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { createBlockout, emitterParts, receiverParts } from '../../src/chamber/blockout.js';
import { level } from '../../src/level2.js';

const build = () => {
  const scene = new THREE.Scene();
  return { scene, chamber: createBlockout(scene, level, { loadTexture: () => new THREE.Texture() }) };
};

test('builds chamber 2 without a DOM and resolves ready', async () => {
  assert.equal(typeof document, 'undefined');
  const { scene, chamber } = build();
  assert.equal(chamber.root.parent, scene);
  assert.ok(chamber.cellMesh.isObject3D && chamber.materials.host.isMaterial);
  await chamber.ready;
});

test('every host shows the white host finish on its usable face', () => {
  const { chamber } = build();
  chamber.root.updateMatrixWorld(true);
  const meshes = [];
  chamber.root.traverse((o) => o.isMesh && !o.name.startsWith('space.') && meshes.push(o));
  const ray = new THREE.Raycaster();
  for (const h of level.hosts) {
    const n = new THREE.Vector3(...h.normal);
    for (const [du, dv] of [[0, 0], [0.4, 0.4], [-0.4, -0.4]]) {
      const p = new THREE.Vector3(...h.center).addScaledVector(new THREE.Vector3(...h.right), du * h.width)
        .addScaledVector(new THREE.Vector3(...h.up), dv * h.height);
      ray.set(p.clone().addScaledVector(n, 0.2), n.clone().negate()); // 0.2 m: below the grate over C
      const hit = ray.intersectObjects(meshes, false)[0];
      assert.equal(hit?.object.material, chamber.materials.host, `host ${h.id} at ${du},${dv} shows ${hit?.object.name}`);
      assert.ok(Math.abs(hit.distance - 0.2) < 1e-3, `host ${h.id} face is flush with its solid`);
    }
  }
  // and nothing else is white host finish
  const host = meshes.filter((m) => m.material === chamber.materials.host && m.name === 'blockout.host');
  assert.equal(host.length, 1);
});

test('stays original: no transit rigs or imported models', () => {
  const src = fs.readFileSync(new URL('../../src/chamber/blockout.js', import.meta.url), 'utf8');
  assert.ok(!/transit|imports\//.test(src));
  const { chamber } = build();
  chamber.root.traverse((o) => assert.ok(!/transit|import|rig|lift/i.test(o.name), o.name));
});

test('draw calls stay within the chamber budget', () => {
  const { chamber } = build();
  let draws = 0;
  chamber.root.traverse((o) => { if ((o.isMesh || o.isPoints) && o.visible) draws += [o.material].flat().length; });
  console.log(`blockout draw calls: ${draws}`);
  assert.ok(draws <= 28, `${draws} draws`);
});

test('door leaves follow doorFraction, cell follows the snapshot, lamp follows power', () => {
  const { chamber } = build();
  const [l, r] = chamber.doorMeshes;
  chamber.update({ doorFraction: 0, cell: { position: [1, 2, 3] }, powered: false });
  assert.ok(Math.abs(l.position.x) < 1e-9);
  assert.deepEqual(chamber.cellMesh.position.toArray(), [1, 2, 3]);
  const lamp = chamber.root.getObjectByName('indicator.power');
  const idle = lamp.material.color.clone();
  chamber.update({ doorFraction: 0.5, cell: null, powered: true });
  assert.ok(Math.abs(l.position.x + level.door.width / 4) < 1e-9 && Math.abs(r.position.x - level.door.width / 4) < 1e-9);
  assert.equal(chamber.cellMesh.visible, false);
  assert.ok(lamp.material.color.g > idle.g && lamp.material.color.r < idle.r);
});

test('dispose removes the chamber and frees every geometry and material', () => {
  const { scene, chamber } = build();
  const owned = new Set(), freed = new Set();
  chamber.root.traverse((o) => { for (const x of [o.geometry, o.material].flat()) if (x) owned.add(x); });
  for (const x of owned) x.addEventListener('dispose', () => freed.add(x));
  chamber.dispose();
  assert.equal(scene.children.length, 0);
  assert.equal(freed.size, owned.size);
});

test('emitter sits on the beam line at projector scale, receiver shares its parts', () => {
  const bounds = (parts, pick) => {
    const b = new THREE.Box3();
    for (const [role, g] of parts) if (pick(role)) { g.computeBoundingBox(); b.union(g.boundingBox); }
    return b;
  };
  const e = emitterParts(-0.45);
  const lens = bounds(e, (r) => r === 'lens');
  assert.ok(Math.abs(lens.min.x + lens.max.x) < 1e-6 && Math.abs(lens.min.y + lens.max.y) < 1e-6, 'lens centred on the beam');
  const body = bounds(e, (r) => r === 'coated');
  assert.ok(body.max.x - body.min.x >= 0.35 && body.max.x - body.min.x <= 0.45);
  const all = bounds(e, () => true);
  assert.ok(all.max.z >= 0.5 && all.max.z <= 0.6, `depth ${all.max.z}`);
  assert.ok(Math.abs(all.min.y + 0.45) < 1e-6, 'bracket stands on the floor');
  const roles = (parts) => new Set(parts.map(([r]) => r));
  for (const r of ['coated', 'machine', 'trim', 'seam', 'heat', 'lens', 'lamp']) {
    assert.ok(roles(e).has(r) && roles(receiverParts(0.6, -2.45)).has(r), r);
  }
});
