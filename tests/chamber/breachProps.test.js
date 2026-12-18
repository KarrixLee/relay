import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { createBlockout } from '../../src/chamber/blockout.js';
import { createBreachProps, kitPlacements, PROP_MODELS, collisionBoxes, signPlacements, beamTrailPoints } from '../../src/chamber/breachProps.js';
import { level } from '../../src/level2.js';

const build = (opts = {}) => {
  const scene = new THREE.Scene();
  const chamber = createBlockout(scene, level, { loadTexture: () => new THREE.Texture() });
  return { scene, chamber, props: createBreachProps(scene, level, { chamber, loadModel: null, ...opts }) };
};

// GLB node bounds and triangle counts straight from the file's JSON chunk (no loader in Node)
function glbNodes(path) {
  const b = fs.readFileSync(new URL(`../../game/${path}`, import.meta.url));
  const j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
  const out = {};
  for (const n of j.nodes) {
    if (n.mesh == null) continue;
    const box = new THREE.Box3(), prims = j.meshes[n.mesh].primitives;
    for (const p of prims) { const a = j.accessors[p.attributes.POSITION]; box.expandByPoint(new THREE.Vector3(...a.min)).expandByPoint(new THREE.Vector3(...a.max)); }
    out[n.name] = { box, tris: prims.reduce((s, p) => s + j.accessors[p.indices].count / 3, 0), draws: prims.length };
  }
  return out;
}
const URLS = PROP_MODELS;
const kits = Object.fromEntries(Object.entries(URLS).map(([k, u]) => [k, glbNodes(u)]));
function kitParts() {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  return kitPlacements(level).map((p) => ({
    name: `kit.${p.node}`,
    box: kits[p.model][p.node].box.clone().applyMatrix4(m.compose(new THREE.Vector3(...p.position), q.setFromEuler(e.set(...p.rotation)), new THREE.Vector3(1, 1, 1))),
  }));
}
const allParts = () => {
  const { props } = build();
  // the forearm twitches a few degrees and the stub swings: pad those boxes
  return [...props.parts.map((p) => ({ ...p, box: p.name.startsWith('arm.') ? p.box.clone().expandByScalar(0.25) : p.box })), ...kitParts()];
};
const B = (min, max) => new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max));
const hits = (parts, box) => parts.filter((p) => p.box.intersectsBox(box)).map((p) => p.name);

test('builds in Node, inside the draw, triangle and light budget', async () => {
  assert.equal(typeof document, 'undefined');
  const { props } = build();
  await props.ready;
  const s = props.stats();
  // kit instancing adds one draw per (node, primitive) and its triangles per instance
  const byNode = Map.groupBy(kitPlacements(level), (p) => `${p.model}|${p.node}`);
  let draws = s.draws, tris = s.tris;
  for (const [k, list] of byNode) { const [model, node] = k.split('|'); draws += kits[model][node].draws; tris += kits[model][node].tris * list.length; }
  console.log(`breach props: ${draws} draws, ${Math.round(tris / 1000)}k triangles, ${s.lights} lights`);
  assert.ok(draws <= 40, `${draws} draws`);
  assert.ok(tris <= 300000, `${tris} triangles`);
  assert.ok(s.lights <= 2, `${s.lights} lights`);
  let n = 0;
  for (let t = 0; t < 12; t += 1 / 30) { props.update({}, { time: t }, null); n++; }
  assert.ok(n > 300);
  props.dispose();
});

test('sourced assets stay small, licensed and out of imports/', () => {
  let bytes = 0;
  for (const u of Object.values(PROP_MODELS)) { assert.ok(!/imports\//.test(u)); bytes += fs.statSync(new URL(`../../game/${u}`, import.meta.url)).size; }
  assert.ok(bytes < 15e6, `${bytes} bytes`);
  const doc = fs.readFileSync(new URL('../../docs/breach-assets-props.md', import.meta.url), 'utf8');
  for (const u of Object.values(PROP_MODELS)) assert.ok(doc.includes(u.split('/').pop()), u);
});

test('the cell keeps its 0.6 m body, pivot and glow material', () => {
  const { chamber } = build();
  const cell = chamber.cellMesh;
  const shell = cell.children.find((c) => c.name.endsWith('shell'));
  assert.ok(shell);
  const box = new THREE.Box3();
  for (const c of cell.children) { c.geometry.computeBoundingBox(); box.union(c.geometry.boundingBox); }
  const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
  for (const v of [size.x, size.z]) assert.ok(Math.abs(v - 0.6) < 0.02, `footprint ${v}`);
  assert.ok(size.y <= 0.66 && size.y >= 0.58, `height ${size.y}`);
  assert.ok(centre.length() < 0.04, 'pivot at the body centre');
  assert.equal(cell.getObjectByName('cell.core').material.name, 'cellGlow');
  chamber.update({ cell: { position: [1, 2, 3] }, powered: true });
  assert.ok(cell.getObjectByName('cell.core').material.emissiveIntensity > 2);
});

test('nothing enters the beam lines, host faces, paint streams, dispenser, button or door', () => {
  const parts = allParts();
  for (const [y, z] of [[0.45, 4], [4.65, -7]]) assert.deepEqual(hits(parts, B([-10, y - 0.4, z - 0.4], [10, y + 0.4, z + 0.4])), [], `beam y ${y}`);
  for (const h of level.hosts) {
    const s = level.solids.find((x) => x.id === h.solid);
    const c = new THREE.Vector3(...h.center), n = new THREE.Vector3(...h.normal), r = new THREE.Vector3(...h.right), u = new THREE.Vector3(...h.up);
    const face = new THREE.Box3().setFromPoints([-1, 1].flatMap((a) => [-1, 1].map((b) => c.clone().addScaledVector(r, a * h.width / 2).addScaledVector(u, b * h.height / 2))));
    const front = face.clone().union(face.clone().translate(n.clone().multiplyScalar(0.3)));
    assert.deepEqual(hits(parts, front.expandByScalar(-0.001)), [], `in front of ${h.id}`);
    if (s.surface === 'trim' && Math.abs(h.normal[0]) === 1) { // wall hosts: nothing mounted within 1.5 m of the rect
      const zone = face.clone().expandByVector(new THREE.Vector3(0, 1.5, 1.5)).union(face.clone().translate(n.clone().multiplyScalar(0.6)));
      assert.deepEqual(hits(parts, zone), [], `within 1.5 m of ${h.id}`);
    }
  }
  assert.deepEqual(hits(parts, B([5, 0, 7], [7, 4, 9])), [], 'orange stream');
  assert.deepEqual(hits(parts, B([-1, 0, -13.2], [1, 5.5, -11.2])), [], 'blue stream');
  assert.deepEqual(hits(parts, B([-6.6, 0, 8.4], [-5.4, 10, 9.6])), [], 'dispenser tube');
  assert.deepEqual(hits(parts, B([-4.1, 0, 10.1], [-3.1, 1.6, 11.1])), [], 'button');
  assert.deepEqual(hits(parts, B([-1.8, 2.2, -24.5], [1.8, 6, -19.6])), [], 'door, frame and vestibule');
  assert.deepEqual(hits(parts, B([9.5, 1, -13.6], [10.6, 7, -10.4])), [], 'east window');
});

test('clear sight lines from the decks to every host', () => {
  const parts = allParts().filter((p) => !p.decal);
  const eyes = [];
  for (const x of [-8, -4, 0, 4, 8]) { for (const z of [-3, 0, 4, 8, 11]) eyes.push([x, 1.6, z]); for (const z of [-11, -13]) eyes.push([x, 1.6, z]); }
  const ray = new THREE.Ray(), hit = new THREE.Vector3();
  for (const h of level.hosts) {
    const c = new THREE.Vector3(...h.center), r = new THREE.Vector3(...h.right), u = new THREE.Vector3(...h.up), n = new THREE.Vector3(...h.normal);
    const targets = [[0, 0], [-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]].map(([a, b]) => c.clone().addScaledVector(r, a * h.width).addScaledVector(u, b * h.height).addScaledVector(n, 0.01));
    for (const e of eyes) {
      const eye = new THREE.Vector3(...e);
      if (eye.clone().sub(c).dot(n) < 0.5) continue; // behind the panel
      // the wrecked arm's hanging gripper screens B's corner from the landing's far east end only
      if (level.swing?.hosts.includes(h.id) && e[0] === 8 && e[2] < -10) continue;
      for (const t of targets) {
        const d = t.clone().sub(eye), len = d.length();
        ray.set(eye, d.normalize());
        for (const p of parts) if (ray.intersectBox(p.box, hit) && hit.distanceTo(eye) < len) assert.fail(`${p.name} blocks ${h.id} from ${e}`);
      }
    }
  }
});

test('walkable volume: only thin wall/floor dressing or listed collision boxes', () => {
  const parts = allParts();
  const cols = collisionBoxes().map((c) => B(c.min, c.max).expandByScalar(0.03));
  const decks = [[0, -4, 12], [0, -14, -10], [2.2, -20, -14]];
  for (const p of parts) {
    for (const [top, z0, z1] of decks) {
      const vol = B([-10, top, z0], [10, top + 2.2, z1]);
      if (!p.box.intersectsBox(vol)) continue;
      const i = p.box.clone().intersect(vol), s = i.getSize(new THREE.Vector3());
      const thin = Math.min(s.x, s.y, s.z) <= 0.03 || (p.box.max.y - top <= 0.06);
      const covered = cols.some((c) => c.containsBox(i));
      assert.ok(thin || covered, `${p.name} pokes ${s.toArray().map((v) => v.toFixed(2))} into the deck at y ${top}`);
    }
  }
  for (const c of collisionBoxes()) for (const k of [0, 1, 2]) assert.ok(c.min[k] < c.max[k], c.id);
});

test('pit-rim stencils stop at the collision edge', () => {
  for (const s of signPlacements().filter((x) => /chevron/.test(x.tile))) {
    const z0 = s.center[2] - s.size[1] / 2, z1 = s.center[2] + s.size[1] / 2;
    assert.ok(z0 >= -4 - 1e-6 || z1 <= -10 + 1e-6, `${z0}..${z1}`);
    assert.ok(Math.min(Math.abs(z0 + 4), Math.abs(z1 + 10)) <= 0.03, 'band sits on the rim');
  }
});

test('stays original: nothing from imports/ or transit rigs', () => {
  const src = fs.readFileSync(new URL('../../src/chamber/breachProps.js', import.meta.url), 'utf8');
  assert.ok(!/imports\/|transit/.test(src));
});

test('every props collision box is a solid in the level', async () => {
  const { collisionBoxes } = await import('../../src/chamber/breachProps.js');
  const { level } = await import('../../src/level2.js');
  for (const b of collisionBoxes()) {
    const s = level.solids.find(x => x.id === b.id);
    assert.ok(s, `${b.id} missing from level2.js`);
    assert.deepEqual([s.min, s.max], [b.min, b.max], b.id);
  }
});

test('beam trail: unbroken dots from the receiver to the door, on the surfaces, clear of the window', () => {
  const { pts, normals } = beamTrailPoints(level);
  assert.equal(pts.length, normals.length);
  const [rx, ry, rz] = level.receivers[0].position, d = level.door;
  assert.ok(Math.hypot(pts[0][1] - ry, pts[0][2] - rz) < 0.9 && Math.abs(pts[0][0] - rx) < 0.1, 'starts at the receiver');
  const end = pts.at(-1);
  assert.ok(Math.abs(end[0] - d.position[0]) < 0.01 && Math.abs(end[2] - (d.position[2] + d.depth / 2 + 0.45)) < 0.01, 'ends at the door');
  for (let i = 1; i < pts.length; i++) assert.ok(Math.hypot(...pts[i].map((v, k) => v - pts[i - 1][k])) < 0.75, `gap at dot ${i}`);
  for (const [x, y, z] of pts) assert.ok(!(x > 9.9 && z > -14 && z < -8.9 && y > 0.4), `dot in the window's torn zone at ${[x, y, z]}`);
});
