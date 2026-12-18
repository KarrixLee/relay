import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { level } from '../../src/level.js';
import { createDispenser, STATUS_COLORS, statusOf, capOffset } from '../../src/chamber/dispenser.js';
import { GLASS_RENDER_ORDER } from '../../src/chamber/glass.js';

const build = (o = {}) => createDispenser(level, { loadTexture: () => new THREE.Texture(), ...o });
const solid = (id) => level.solids.find((s) => s.id === id);
const box3 = (s, pad = 0) => new THREE.Box3(new THREE.Vector3(...s.min), new THREE.Vector3(...s.max)).expandByScalar(pad);
const snap = (state, elapsed = 0, hatch = 0, blocked = false) => ({ dispenser: { state, elapsed, hatch, blocked } });

// world-space vertices of every mesh under root
function eachVertex(root, fn) {
  root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) fn(v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld), o);
  });
}
const isCap = (o) => o.name === 'button.capLens' || o.name === 'button.bezel';

test('pedestal fills its collision box within 1 mm; only the cap rises above it', () => {
  const d = build();
  const s = solid('button.pedestal'), tight = box3(s, 1e-3), body = new THREE.Box3();
  const [cx, , cz] = level.button.position;
  eachVertex(d.group.getObjectByName('button'), (v, o) => {
    if (isCap(o)) {
      assert.ok(v.y >= s.max[1] - 0.02 && v.y <= level.button.position[1] + 1e-3, `${o.name} y ${v.y}`);
      assert.ok(Math.hypot(v.x - cx, v.z - cz) <= Math.min(s.max[0] - cx, s.max[2] - cz), `${o.name} overhangs`);
    } else {
      assert.ok(tight.containsPoint(v), `${o.name} vertex ${v.toArray()} outside pedestal`);
      body.expandByPoint(v);
    }
  });
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(body.min.getComponent(k) - s.min[k]) <= 1e-3, `min[${k}] ${body.min.getComponent(k)}`);
    assert.ok(Math.abs(body.max.getComponent(k) - s.max[k]) <= 1e-3, `max[${k}] ${body.max.getComponent(k)}`);
  }
});

test('tube machinery stays inside the tube footprint and clear of the ceiling rib', () => {
  for (const low of [false, true]) {
    const d = build({ low });
    const tube = box3(solid('dispenser.tube'), 1e-6);
    // sweep the moving parts through their full travel
    for (const s of [snap('ready'), snap('preparing', 0.5), snap('releasing', 0.2, 0.5), snap('releasing', 0.4, 1)]) {
      d.update(s);
      eachVertex(d.group.getObjectByName('dispenser'), (v, o) => {
        assert.ok(tube.containsPoint(v), `${o.name} vertex ${v.toArray()} outside tube solid`);
        if (v.y > 8.4 + 1e-6) assert.ok(v.z >= 4.07, `${o.name} hits the rib at ${v.toArray()}`);
      });
    }
  }
});

test('nothing intrudes into walkable air (floor link at most 2 mm proud)', () => {
  const d = build();
  const air = new THREE.Box3(new THREE.Vector3(-8, 0.002 + 1e-6, 2), new THREE.Vector3(8, 3.2, 11));
  const ped = solid('button.pedestal'), tube = box3(solid('dispenser.tube'), 1e-6);
  const inPedestalColumn = (v) => v.x >= ped.min[0] - 1e-6 && v.x <= ped.max[0] + 1e-6 && v.z >= ped.min[2] - 1e-6 && v.z <= ped.max[2] + 1e-6;
  let floor = 0;
  for (const s of [snap('ready'), snap('preparing', 0.5), snap('releasing', 0.4, 1)]) {
    d.update(s);
    eachVertex(d.group, (v, o) => {
      if (o.name.startsWith('link.')) floor++;
      if (inPedestalColumn(v) || tube.containsPoint(v)) return;
      assert.ok(!air.containsPoint(v), `${o.name} vertex ${v.toArray()} in walkable air`);
    });
  }
  assert.ok(floor > 0, 'floor link exists');
});

test('hatch 0..1 drives the slat pivots from closed to clear of the cell', () => {
  const d = build();
  const slats = [];
  d.group.traverse((o) => { if (/^dispenser\.hatch[LR]\d$/.test(o.name)) slats.push(o); });
  assert.equal(slats.length, 10);
  const minX = () => Math.min(...slats.map((m) => Math.abs(m.position.x)));
  d.update(snap('releasing', 0, 0));
  assert.ok(minX() < 0.05, 'closed slats meet in the middle');
  assert.ok(slats.every((m) => m.rotation.z === 0), 'closed slats lie flat');
  let last = minX();
  for (const h of [0.25, 0.5, 0.75]) {
    d.update(snap('releasing', h, h));
    assert.ok(minX() > last, `opening at ${h}`);
    last = minX();
  }
  d.update(snap('releasing', 1, 1));
  const half = level.cell.size / 2;
  for (const m of slats) {
    assert.ok(Math.abs(m.position.x) - 0.01 > half + 0.06, `${m.name} blocks the cell at x ${m.position.x}`);
    assert.ok(Math.abs(Math.abs(m.rotation.z) - Math.PI / 2) < 1e-9, `${m.name} stowed upright`);
  }
  d.update(snap('cooldown', 0.6, 0));
  assert.ok(minX() < 0.05, 'closes again');
});

test('clamps engage while preparing and release while dispensing', () => {
  const d = build();
  const clamp = d.group.getObjectByName('dispenser.clamp0');
  const r = () => Math.hypot(clamp.position.x, clamp.position.z);
  d.update(snap('ready'));
  const open = r();
  d.update(snap('preparing', 0.5));
  assert.ok(open - r() > 0.08, 'latch travels inward');
  d.update(snap('dispensing', 0.3));
  assert.equal(r(), open);
});

test('cap presses ~1.5 cm and springs back to rest, frame-rate independent', () => {
  const run = (dt, seconds) => {
    const d = build();
    const cap = d.group.getObjectByName('button.cap');
    const rest = cap.position.y;
    d.update(snap('ready'), { dt, events: [{ kind: 'button', position: level.button.position, accepted: true }] });
    let deepest = rest - cap.position.y;
    for (let i = 1; i < Math.round(seconds / dt); i++) {
      d.update(snap('ready'), { dt, events: [] });
      deepest = Math.max(deepest, rest - cap.position.y);
    }
    return { y: cap.position.y, rest, deepest };
  };
  const a = run(1 / 30, 0.2), b = run(1 / 150, 0.2);
  assert.ok(Math.abs(a.y - b.y) < 1e-9, `same pose at 0.2 s: ${a.y} vs ${b.y}`);
  const fine = run(1 / 240, 1.5);
  assert.ok(fine.deepest > 0.0145 && fine.deepest <= 0.0151, `travel ${fine.deepest}`);
  assert.equal(fine.y, fine.rest);
  assert.equal(capOffset(5), 0);
});

test('every dispenser state maps to its status colour', () => {
  const expect = { ready: 'ready', destroying: 'active', preparing: 'active', dispensing: 'active', releasing: 'active', cooldown: 'cooldown' };
  const d = build();
  const mat = d.group.getObjectByName('dispenser.lights').material;
  const light = d.group.getObjectByName('dispenser.lightGlow');
  for (const [state, key] of Object.entries(expect)) {
    assert.equal(statusOf(state), key);
    d.update(snap(state, 0.1));
    assert.equal(mat.emissive.getHex(), STATUS_COLORS[key], state);
    assert.equal(light.color.getHex(), STATUS_COLORS[key], state);
    assert.equal(d.group.getObjectByName('button.capLens').material.emissive.getHex(), STATUS_COLORS[key], `${state} cap`);
  }
  d.update({});
  assert.equal(mat.emissive.getHex(), STATUS_COLORS.ready, 'missing dispenser reads as ready');
  // status colours differ from each other and from the portal pair (teal, amber)
  const hsl = [...Object.values(STATUS_COLORS), 0x29e8f1, 0xffac38].map((c) => new THREE.Color(c).getHSL({}));
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < hsl.length; j++) {
    const dh = Math.min(Math.abs(hsl[i].h - hsl[j].h), 1 - Math.abs(hsl[i].h - hsl[j].h));
    assert.ok(dh > 0.06 || Math.abs(hsl[i].s - hsl[j].s) > 0.3, `colour ${i} too close to ${j}`);
  }
});

test('denied press flashes the cap red without changing the status lights', () => {
  const d = build();
  const cap = d.group.getObjectByName('button.capLens').material;
  d.update(snap('dispensing', 0.1), { dt: 1 / 60, events: [{ kind: 'button', position: level.button.position, accepted: false }] });
  assert.equal(cap.emissive.getHex(), STATUS_COLORS.cooldown);
  assert.equal(d.group.getObjectByName('dispenser.lights').material.emissive.getHex(), STATUS_COLORS.active);
  for (let i = 0; i < 60; i++) d.update(snap('dispensing', 0.2), { dt: 1 / 60, events: [] });
  assert.equal(cap.emissive.getHex(), STATUS_COLORS.active);
});

test('no allocation growth over 30 simulated cycles', () => {
  const d = build();
  const census = () => {
    const objs = [], geos = new Set(), mats = new Set();
    d.group.traverse((o) => { objs.push(o.uuid); if (o.geometry) geos.add(o.geometry.uuid); if (o.material) mats.add(o.material.uuid); });
    return JSON.stringify([objs, [...geos], [...mats]]);
  };
  const before = census();
  const timeline = [['ready', 0.3], ['destroying', 0.55], ['preparing', 0.55], ['dispensing', 0.65], ['releasing', 0.4], ['cooldown', 0.6]];
  const dt = 1 / 60;
  const tick = (state, t, hatch, events = []) => d.update(snap(state, t, hatch), { dt, events });
  for (let c = 0; c < 30; c++) {
    tick('ready', 0, 0, [{ kind: 'button', position: level.button.position, accepted: true }, { kind: 'dispenser', state: 'destroying' }]);
    for (const [state, len] of timeline) {
      for (let t = 0; t < len; t += dt) tick(state, t, state === 'releasing' ? t / len : state === 'cooldown' ? 1 - t / len : 0);
    }
  }
  assert.equal(census(), before);
});

test('dispose releases every owned geometry and material, not borrowed ones', () => {
  const borrowedGlass = new THREE.MeshPhysicalMaterial();
  const scene = new THREE.Scene();
  const d = build({ glassMaterial: borrowedGlass });
  scene.add(d.group);
  const disposed = new Set(), seen = new Set();
  d.group.traverse((o) => {
    for (const r of [o.geometry, o.material]) {
      if (!r || seen.has(r) || r === borrowedGlass) continue;
      seen.add(r);
      const orig = r.dispose.bind(r);
      r.dispose = () => { disposed.add(r); orig(); };
    }
  });
  let borrowed = false;
  borrowedGlass.dispose = () => { borrowed = true; };
  assert.equal(d.group.getObjectByName('dispenser.glass').material, borrowedGlass);
  d.dispose();
  assert.equal(d.group.parent, null);
  for (const r of seen) assert.ok(disposed.has(r), `${r.name || r.type} not disposed`);
  assert.equal(borrowed, false, 'passed-in glass left alone');
});

test('glass follows the shared glass contract; low quality is lighter with no extra light', () => {
  const tris = (d) => { let n = 0; d.group.traverse((o) => { if (o.isMesh) n += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3; }); return n; };
  const lights = (d) => { let n = 0; d.group.traverse((o) => { if (o.isLight) n++; }); return n; };
  const hi = build(), lo = build({ low: true });
  assert.equal(lights(hi), 1);
  assert.equal(lights(lo), 0);
  assert.ok(tris(lo) < tris(hi));
  const g = hi.group.getObjectByName('dispenser.glass');
  assert.equal(g.castShadow, false);
  assert.equal(g.renderOrder, GLASS_RENDER_ORDER);
  assert.equal(g.material.name, 'glass');
});

test('both supply links stay lit and electrical faults follow the struck pillar across a supply swap', async () => {
  const { level: arena } = await import('../../src/level4.js');
  const rig = createDispenser(arena, { loadTexture: () => new THREE.Texture() });
  const arcs = rig.group.getObjectByName('button.faults');
  const lamp = rig.group.getObjectByName('button.lights').material;
  const frame = (supply, disabled) => rig.update({ eye: { position: [0, 1.6, 14] }, dispenser: { supply, state: 'ready', disabled } });
  frame(0, [4, 0]);
  assert.ok(arcs.geometry.drawRange.count > 0);
  assert.notEqual(lamp.emissive.getHex(), STATUS_COLORS.ready);
  frame(1, [3, 0]);
  assert.equal(lamp.emissive.getHex(), STATUS_COLORS.ready);
  const positions = arcs.geometry.attributes.position;
  for (let i = 0; i < arcs.geometry.drawRange.count / 6 * 4; i++) {
    assert.ok(Math.abs(positions.getX(i) - arena.supplies[0].button.position[0]) < 1.25);
  }
  frame(1, [0, 0]);
  assert.equal(arcs.geometry.drawRange.count, 0);
  const west = rig.group.getObjectByName('supply.' + arena.supplies[0].name);
  assert.ok(west.visible && west.children.some(m => m.material.emissive?.getHex() === STATUS_COLORS.ready));
  rig.dispose();
});

test('outage glow fades in place and returns the shared light to the working tube', async () => {
  const {level:arena} = await import('../../src/level4.js');
  const rig = createDispenser(arena, { loadTexture: () => new THREE.Texture() });
  const halos = rig.group.getObjectsByProperty('name','button.aura');
  const light = rig.group.getObjectByName('dispenser.lightGlow');
  const frame = disabled => rig.update({dispenser:{state:'ready',supply:0,disabled}});
  frame([0,4]);
  assert.deepEqual(halos.map(h=>h.visible),[false,true]);
  assert.equal(light.position.x,arena.supplies[1].button.position[0]);
  frame([2,3]);
  assert.ok(halos.every(h=>h.visible));
  assert.equal(light.position.x,arena.supplies[1].button.position[0]);
  frame([0,.04]);
  assert.ok(halos[1].material.uniforms.strength.value < .05);
  frame([0,0]);
  assert.ok(halos.every(h=>!h.visible));
  assert.equal(light.position.x,arena.supplies[0].dispenser.position[0]);
  assert.equal(light.color.getHex(),STATUS_COLORS.ready);
  rig.dispose();
});
