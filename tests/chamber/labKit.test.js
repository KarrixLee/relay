import test from 'node:test';
import assert from 'node:assert/strict';
import { level } from '../../src/level2.js';
import { kitParts, kitFaces } from '../../src/chamber/labKit.js';
import { controls } from '../sim/rig.js';

const verts = (parts) => {
  const out = [];
  for (const [role, g] of parts) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) out.push([role, [p.getX(i), p.getY(i), p.getZ(i)]]);
  }
  return out;
};
const kit = kitParts(level, { damage: () => 0.4 });
const all = verts([...kit.parts, ...kit.glass.caps.map((g) => ['glass', g]), ...kit.glass.edges.map((g) => ['glass', g])]);

test('Breach kit builds in Node: finite, within its triangle share', () => {
  assert.ok(all.every(([, v]) => v.every(Number.isFinite)));
  const tris = [...kit.parts.map(([, g]) => g), ...kit.glass.caps, ...kit.glass.edges].reduce((n, g) => n + (g.index ? g.index.count : g.attributes.position.count) / 3, 0);
  assert.ok(tris < 150000, `${tris} triangles`);
});

test('corridor air stays clear: relief within 3 cm of the walls, nothing standing on the floor', () => {
  const hit = all.find(([, [x, y, z]]) => x > -1.97 && x < 1.97 && z > 12.53 && z < 23.97 && y > 0.06 && y < 2.2);
  assert.ok(!hit, `${hit?.[0]} at ${hit?.[1].map((c) => c.toFixed(3))}`);
});

test('the sealed bulkhead door stays within 3 cm of its wall', () => {
  const door = level.solids.find((s) => s.door);
  const near = all.filter(([, [x, y, z]]) => x > door.min[0] && x < door.max[0] && y > 0.06 && y < 2.2 && z < door.min[2] + 0.001);
  assert.ok(near.length && near.every(([, v]) => v[2] >= door.min[2] - 0.03 - 1e-6));
});

test('glass walls seal the labs: walking at them from the corridor and the hall stops at the glass', () => {
  for (const [x, z, ok] of [[-6, 18, (p) => p[0] > -2.05], [6, 18, (p) => p[0] < 2.05]]) {
    const c = controls(level);
    c.walk(x, z);
    const p = c.sim.snapshot().player.position;
    assert.ok(ok(p), `reached ${p.map((v) => v.toFixed(2))}`);
  }
  const c = controls(level);
  c.walk(0, 10); c.walk(-0.5, 0.3); c.walk(-5, 0.3); // at the hydroponics glass in the lab block's face
  assert.ok(c.sim.snapshot().player.position[0] > -2.05);
});

test('general: any box room with a space gets dressed walls, floor and ceiling', () => {
  const room = {
    solids: [
      { id: 'f', surface: 'deck', min: [-3, -0.5, -3], max: [3, 0, 3], kit: true },
      { id: 'c', surface: 'ceiling', min: [-3, 3, -3], max: [3, 3.5, 3], kit: true },
      { id: 'w', surface: 'wall', min: [-3.5, 0, -3], max: [-3, 3, 3], kit: true },
      { id: 'e', surface: 'wall', min: [3, 0, -3], max: [3.5, 3, 3], kit: true },
      { id: 'n', surface: 'wall', min: [-3, 0, -3.5], max: [3, 3, -3], kit: true },
      { id: 's', surface: 'wall', min: [-3, 0, 3], max: [3, 3, 3.5], kit: true },
    ],
    spaces: [{ id: 'room', min: [-3, 0, -3], max: [3, 3, 3] }],
    hosts: [],
  };
  const faces = kitFaces(room);
  assert.deepEqual([...new Set(faces.map((f) => f.kind))].sort(), ['ceiling', 'floor', 'wall']);
  assert.equal(faces.filter((f) => f.kind === 'wall').length, 4);
  const roles = new Set(kitParts(room).parts.map(([r]) => r));
  for (const r of ['panel', 'floor', 'ceiling', 'seam', 'trim']) assert.ok(roles.has(r), r);
});

test('kit floors leave the cell pad socket open (no tile coplanar with the plate)', async () => {
  const { level } = await import('../../src/level.js');
  const [px, py, pz] = level.pad.position;
  const over = kitFaces(level).filter((f) => f.kind === 'floor' && Math.abs(f.plane - py) < 1e-6 &&
    pz > f.rect[0] && pz < f.rect[1] && px > f.rect[2] && px < f.rect[3]);
  assert.equal(over.length, 0, 'a kit floor tile covers the pad');
});

test('wall panels stay inside their own face (a wall above a window grows nothing below it)', async () => {
  const { wallFace } = await import('../../src/chamber/labKit.js');
  for (const lv of [level, (await import('../../src/level.js')).level, (await import('../../src/level3.js')).level]) {
    for (const f of kitFaces(lv).filter((f) => f.kind === 'wall')) {
      const parts = []; wallFace(f, (role, g) => parts.push([role, g]), {});
      for (const [role, g] of parts) {
        if (role !== 'panel') continue;
        g.computeBoundingBox();
        const [lo, hi] = f.a === 0 ? f.rect.slice(0, 2) : f.rect.slice(2, 4); // y is u on x-facing walls, v on z-facing
        assert.ok(g.boundingBox.min.y >= lo - 0.02 && g.boundingBox.max.y <= hi + 0.02,
          `${f.solid.id} (${f.space.id}) panel y ${g.boundingBox.min.y.toFixed(2)}..${g.boundingBox.max.y.toFixed(2)} outside ${lo}..${hi}`);
      }
    }
  }
});
