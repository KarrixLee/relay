import { loadRig } from '../fixtures/load-rig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createBlockout, emitterParts, receiverParts } from '../../src/chamber/blockout.js';
import { hullParts } from '../../src/chamber/hull.js';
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
    if (level.swing?.hosts.includes(h.id)) continue; // B's hinged slab: swing.js (tests/chamber/swing.test.js)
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

test('Breach uses the shared signed exit and opens both leaves away from the seam', async () => {
  const paths = [];
  const chamber = createBlockout(new THREE.Scene(), level, {
    loadTexture: () => new THREE.Texture(),
    loadModel: path => { paths.push(path); return loadRig(path); },
  });
  await chamber.ready;
  assert.ok(paths.includes('assets/relay/imports/door.glb'));
  assert.ok(chamber.root.getObjectByName('door.socket'));
  chamber.update({ doorFraction: 1, powered: true });
  const [left, right] = chamber.doorMeshes;
  assert.ok(left.position.x < -1 && right.position.x > 1);
  assert.equal(left.position.x, -right.position.x);
  chamber.dispose();
});

test('draw calls stay within the chamber budget', () => {
  const { chamber } = build();
  let draws = 0;
  chamber.root.traverse((o) => { if ((o.isMesh || o.isPoints) && o.visible) draws += [o.material].flat().length; });
  console.log(`blockout draw calls: ${draws}`);
  // the lab kit (corridor, labs, TEST CONTROL) merges per material; the frame total (~180 with
  // shadows, measured in the browser) is the real budget
  // + the cell pad (18) and its dots (2), which are not drawn from the arrival corridor (spawn)
  assert.ok(draws <= 70, `${draws} draws`);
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

test('hull stays within its budget: 40 draws, 300k triangles, 2 lights', () => {
  const { chamber } = build();
  const hull = chamber.root.getObjectByName('hull');
  let draws = 0, tris = 0, lights = 0;
  hull.traverse((o) => {
    if (o.isLight) lights++;
    if (!o.isMesh && !o.isLineSegments) return;
    draws++;
    if (o.isMesh) tris += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
  });
  console.log(`hull: ${draws} draws, ${Math.round(tris)} triangles, ${lights} lights`);
  assert.ok(draws <= 40 && tris <= 300_000 && lights <= 2, `${draws} draws, ${tris} tris, ${lights} lights`);
});

// Every vertex of the hull's geometry, with its role.
const hullVerts = () => {
  const { parts, glass } = hullParts(level);
  const out = [];
  for (const [role, g] of [...parts, ...[...glass.caps, ...glass.edges].map((g) => ['glass', g])]) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = [p.getX(i), p.getY(i), p.getZ(i)];
      assert.ok(v.every(Number.isFinite), `${role} has a NaN vertex`);
      out.push([role, v]);
    }
  }
  return out;
};

test('hull geometry stays out of the keep-out volumes', () => {
  const verts = hullVerts();
  const bad = (why, pick) => {
    const hit = verts.find(([, v]) => pick(v));
    assert.ok(!hit, `${why}: ${hit?.[0]} at ${hit?.[1].map((c) => c.toFixed(3))}`);
  };
  const inside = (v, x0, x1, z0, z1) => v[0] > x0 && v[0] < x1 && v[2] > z0 && v[2] < z1;
  // walkable air: 6 cm to 2.2 m over each deck, more than 3 cm off the walls (floor scatter is under 6 cm);
  // the leg's deck runs from the lab block's face (the hall is an L round it)
  const leg = level.hall.cut.max[0];
  for (const [x0, z0, z1, top] of [[leg, -4, 12, 0], [-10, -14, -10, 0], [-10, -20, -14, 2.2]]) {
    bad(`walkable air over the deck at ${z0}`, (v) => inside(v, x0 + 0.03, 9.97, z0 + 0.03, z1 - 0.03) && v[1] > top + 0.06 && v[1] < top + 2.2);
  }
  // the pit rim is the collision edge: nothing over the pit near deck height
  // (west of the leg the pit's south side is the block's wall: its panels sit up to 6 cm proud)
  bad('over the pit rim', (v) => (inside(v, leg, 9.75, -9.97, -4.03) || inside(v, -9.75, leg, -9.97, -4.06)) && v[1] > -0.03 && v[1] < 3);
  // beam lines, radius 0.4 (wall faces excepted: the beam starts and ends on them)
  for (const [x0, y, z] of [[level.emitters[0].position[0] + 0.05, 0.45, 4], [-9.9, 4.65, level.receivers[0].position[2]]]) bad(`beam line y ${y} z ${z}`, (v) => v[0] > x0 && v[0] < 9.9 && Math.hypot(v[1] - y, v[2] - z) < 0.4);
  // paint streams, the cell dispenser tube and the button
  for (const [p, r, y1] of [[level.pourers[0].position, 1, 4], [level.pourers[1].position, 1, level.pourers[1].position[1]], [level.dispenser.position, 0.6, 9.6], [level.button.position, 0.6, 1.5]]) {
    bad(`clear column at ${p}`, (v) => Math.hypot(v[0] - p[0], v[2] - p[2]) < r && v[1] > 0.005 && v[1] < y1);
  }
  // 0.3 m in front of every host face
  for (const h of level.hosts) {
    const a = h.normal.findIndex((c) => c !== 0), u = h.right, w = h.up;
    bad(`in front of host ${h.id}`, (v) => {
      const d = v.map((c, k) => c - h.center[k]);
      const n = d[a] * h.normal[a], du = d.reduce((s, c, k) => s + c * u[k], 0), dv = d.reduce((s, c, k) => s + c * w[k], 0);
      return n > 0.001 && n < 0.3 && Math.abs(du) < h.width / 2 && Math.abs(dv) < h.height / 2;
    });
  }
});

test('every breach gets its own tear, and the floor pit keeps a straight rim', () => {
  const { parts } = hullParts(level);
  // the hot-edge ribbon of each tear, in its own bounding box: no two the same shape
  const sig = (g) => {
    g.computeBoundingBox();
    const { min, max } = g.boundingBox, p = g.attributes.position, size = max.clone().sub(min);
    return Array.from({ length: 24 }, (_, i) => ['x', 'y', 'z'].map((k) => Math.round(((p.getComponent(i * 2, 'xyz'.indexOf(k)) - min[k]) / (size[k] || 1)) * 20)).join()).join(';');
  };
  const glow = parts.filter(([r]) => r === 'glow').map(([, g]) => sig(g));
  // ceiling tears and window one ribbon each, both pit edges ragged; only the straight deck-plate glow repeats
  assert.ok(new Set(glow).size >= level.breaches.length + 3, `${new Set(glow).size} distinct tears`);
  const deck = parts.filter(([r]) => r === 'deck');
  for (const [, g] of deck) {
    g.computeBoundingBox();
    const b = g.boundingBox;
    assert.ok(b.min.z >= -4 - 1e-6 || b.max.z <= -10 + 1e-6, 'deck plates stop at the pit edges');
  }
});
