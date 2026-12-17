import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { level } from '../../src/level.js';
import { createLifts, shaftLayout } from '../../src/chamber/lift.js';
import { createMaterials } from '../../src/chamber/materials.js';
import { GLASS_RENDER_ORDER } from '../../src/chamber/glass.js';
import { CAB, LIFT, cabBoxes, liftPose } from '../../src/sim/lift.js';

const stub = () => new THREE.Texture();
const build = (o = {}) => createLifts(level, { loadTexture: stub, ...o });
const snap = (arrival, exit = { phase: 'open', t: 0 }) => ({ lifts: { arrival, exit } });
const KEY = { 'lift.arrival': 'arrival', 'lift.exit': 'exit' };

function eachVertex(root, fn) {
  root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) fn(v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld), o);
  });
}
// poses to sweep: [arrival state, exit state]
const POSES = [
  [{ phase: 'arriving', t: 0 }, { phase: 'open', t: 0 }],
  [{ phase: 'arriving', t: 1.7 }, { phase: 'closing', t: 0.45 }],
  [{ phase: 'arriving', t: LIFT.ride + LIFT.settle + 0.4 }, { phase: 'departing', t: 1.5 }],
  [{ phase: 'open', t: 0 }, { phase: 'gone', t: 0 }],
];

test('every cab vertex stays inside its footprint, from the plinth to the crown', () => {
  for (const low of [false, true]) {
    const lifts = build({ low });
    for (const [a, e] of POSES) {
      const s = snap(a, e);
      lifts.update(s);
      for (const c of lifts.cabs) {
        const def = c.def, { offset } = liftPose(s.lifts[KEY[def.id]].phase, s.lifts[KEY[def.id]].t);
        const [cx, fy, cz] = def.floor, hx = def.size[0] / 2 + 1e-3, hz = def.size[1] / 2 + 1e-3, y = fy + offset;
        eachVertex(c.cab, (v, o) => {
          assert.ok(Math.abs(v.x - cx) <= hx && Math.abs(v.z - cz) <= hz, `${o.name} ${v.toArray()} outside the footprint`);
          assert.ok(v.y >= y - CAB.plinth - 1e-3 && v.y <= y + CAB.height + CAB.crown + 1e-3, `${o.name} y ${v.y}`);
        });
      }
    }
  }
});

test('door leaves match their collision boxes at every opening', () => {
  const lifts = build();
  for (const doors of [0, 0.25, 0.5, 1]) {
    // the closing phase reaches each door fraction; invert the smoothstep by search
    let t = 0;
    while (liftPose('closing', t).doors > doors + 1e-9 && t < LIFT.close) t += 1e-4;
    lifts.update(snap({ phase: 'open', t: 0 }, { phase: 'closing', t }));
    lifts.group.updateMatrixWorld(true);
    const exit = lifts.cabs.find((c) => c.def.id === 'lift.exit');
    const pose = liftPose('closing', t);
    const boxes = cabBoxes(exit.def, pose.offset, pose.doors).filter((b) => b.part === 'leaf');
    const got = exit.leaves.map((l) => new THREE.Box3().setFromObject(l)).sort((p, q) => p.min.x - q.min.x);
    boxes.sort((p, q) => p.min[0] - q.min[0]);
    for (let i = 0; i < 2; i++) for (let k = 0; k < 3; k++) {
      assert.ok(Math.abs(got[i].min.getComponent(k) - boxes[i].min[k]) < 2e-3, `doors ${doors} leaf ${i} min[${k}]`);
      assert.ok(Math.abs(got[i].max.getComponent(k) - boxes[i].max[k]) < 2e-3, `doors ${doors} leaf ${i} max[${k}]`);
    }
  }
});

test('nothing but the handrail, control plate and lamps reaches into the walkable cab', () => {
  const lifts = build();
  lifts.update(snap({ phase: 'open', t: 0 }));
  for (const c of lifts.cabs) {
    // walkable interior from the collision boxes, shrunk by the handrail depth (8 cm)
    const b = cabBoxes(c.def, 0, 1), left = b.find((x) => x.id.endsWith('left')), right = b.find((x) => x.id.endsWith('right'));
    const back = b.find((x) => x.id.endsWith('back')), jamb = b.find((x) => x.id.endsWith('jambL'));
    const z0 = c.def.door < 0 ? jamb.max[2] : back.max[2], z1 = c.def.door < 0 ? back.min[2] : jamb.min[2];
    const inner = new THREE.Box3(new THREE.Vector3(left.max[0], c.def.floor[1] + 0.035, z0), new THREE.Vector3(right.min[0], c.def.floor[1] + CAB.height - 0.02, z1)).expandByScalar(-0.08);
    eachVertex(c.cab, (v, o) => {
      if (o.name.includes('leaf')) return; // leaves sit in the front wall
      assert.ok(!inner.containsPoint(v), `${o.name} ${v.toArray()} intrudes into the cab`);
    });
  }
});

test('the shafts stay below the floors they serve', () => {
  const lifts = build();
  const shaft = lifts.group.getObjectByName('lift.shafts');
  for (const def of Object.values(level.lifts)) {
    const { cx, cz, wx, wz } = shaftLayout(def);
    eachVertex(shaft, (v, o) => {
      if (o.name.endsWith('cables')) return;
      if (Math.abs(v.x - cx) > wx + 0.2 || Math.abs(v.z - cz) > wz + 0.2) return;
      assert.ok(v.y <= def.floor[1] + 0.0041, `${o.name} ${v.toArray()} stands above the ${def.id} floor`);
    });
  }
});

test('cabs, leaves, cables and lamps follow the snapshot and only the snapshot', () => {
  const lifts = build();
  const s = snap({ phase: 'arriving', t: 1.3 }, { phase: 'departing', t: 2 });
  lifts.update(s);
  const a = lifts.cabs.find((c) => c.def.id === 'lift.arrival'), e = lifts.cabs.find((c) => c.def.id === 'lift.exit');
  const pa = liftPose('arriving', 1.3), pe = liftPose('departing', 2);
  assert.equal(a.cab.position.y, a.def.floor[1] + pa.offset);
  assert.equal(e.cab.position.y, e.def.floor[1] + pe.offset);
  assert.ok(Math.abs(a.cables.position.y - (a.cab.position.y - CAB.plinth)) < 1e-9);
  assert.ok(a.cables.scale.y > 0 && a.cables.position.y - a.cables.scale.y === a.pit);
  assert.equal(Math.abs(a.leaves[0].position.x), CAB.door / 4, 'closed while riding');
  const colors = a.emit.color.slice();
  for (let i = 0; i < 5; i++) lifts.update(s, { dt: 0.1 });
  assert.deepEqual(a.emit.color, colors, 'same snapshot, same lamps');
  assert.equal(a.cab.position.y, a.def.floor[1] + pa.offset);
  lifts.update(snap({ phase: 'open', t: 0 }));
  assert.equal(a.cab.position.y, a.def.floor[1]);
  assert.equal(Math.abs(a.leaves[0].position.x), CAB.door / 4 + CAB.door / 2, 'open');
  assert.notDeepEqual(a.emit.color, colors, 'lamps change with the phase');
});

test('glass follows the shared glass contract; one light, none in low quality', () => {
  const scene = new THREE.Scene();
  const lifts = build();
  scene.add(lifts.group);
  const glass = [];
  scene.traverse((o) => o.isMesh && o.material.name === 'glass' && glass.push(o));
  assert.ok(glass.length >= 6);
  for (const g of glass) {
    assert.equal(g.renderOrder, GLASS_RENDER_ORDER);
    assert.equal(g.castShadow, false);
    assert.equal(g.material.transparent, true);
    assert.equal(g.material.depthWrite, false);
  }
  const lights = [];
  scene.traverse((o) => o.isLight && lights.push(o));
  assert.equal(lights.length, 1);
  const low = build({ low: true });
  const none = [];
  low.group.traverse((o) => o.isLight && none.push(o));
  assert.equal(none.length, 0);
});

test('no scene-graph growth over 30 rides and clean dispose of owned resources only', () => {
  const mats = createMaterials(stub);
  const lifts = build({ materials: mats });
  const census = () => { const ids = []; lifts.group.traverse((o) => ids.push(o.uuid, o.geometry?.uuid, o.material?.uuid)); return ids.join(); };
  const before = census();
  for (let i = 0; i < 30; i++) {
    for (let t = 0; t < LIFT.arrive; t += 0.05) lifts.update(snap({ phase: 'arriving', t }), { dt: 0.05 });
    for (let t = 0; t < LIFT.descend; t += 0.05) lifts.update(snap({ phase: 'open', t: 0 }, { phase: 'departing', t }), { dt: 0.05 });
  }
  assert.equal(census(), before);
  const owned = new Set(), shared = new Set(Object.values(mats).filter((m) => m.isMaterial));
  lifts.group.traverse((o) => { if (o.geometry) owned.add(o.geometry); if (o.material && !shared.has(o.material)) owned.add(o.material); });
  const disposed = new Set(), sharedDisposed = [];
  for (const x of owned) x.addEventListener('dispose', () => disposed.add(x));
  for (const m of shared) m.addEventListener('dispose', () => sharedDisposed.push(m));
  for (const t of mats.textures) t.addEventListener('dispose', () => sharedDisposed.push(t));
  const scene = new THREE.Scene();
  scene.add(lifts.group);
  lifts.dispose();
  assert.equal(disposed.size, owned.size);
  assert.equal(sharedDisposed.length, 0, 'chamber materials and textures untouched');
  assert.equal(scene.children.length, 0);
});
