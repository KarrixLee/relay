import { fitDoor, latchBurst } from './transit.js';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Original procedural props. Every pose comes from the snapshot; nothing here owns collision.
export const PAD_SOCKET = 1.5; // square cutout in the deck panels around the pad (m)
export const DOOR_SLOT = 0.16; // pocket slot width cut into each door jamb (m)

const IDLE = new THREE.Color(0x5a1410);
const POWERED = new THREE.Color(0x38ffc8);

function mesh(geometry, material, name) {
  const m = new THREE.Mesh(geometry, material);
  m.name = name;
  m.castShadow = m.receiveShadow = true;
  return m;
}

// Beveled 0.6 m power cell: graphite shell, pale end caps, a glowing core seen through
// a vertical slot on each side. Pivot at the body centre (matches the simulation body).
export function buildCell(size, mats, glow) {
  const g = new THREE.Group();
  g.name = 'cell';
  g.add(mesh(new RoundedBoxGeometry(size, size * 0.86, size, 3, size * 0.06), mats.coated, 'cell.shell'));
  const cap = new RoundedBoxGeometry(size * 0.9, size * 0.08, size * 0.9, 2, size * 0.03);
  for (const s of [1, -1]) {
    const c = mesh(cap, mats.host, s > 0 ? 'cell.capTop' : 'cell.capBottom');
    c.position.y = s * size * 0.46;
    g.add(c);
  }
  const core = mesh(new THREE.CylinderGeometry(size * 0.16, size * 0.16, size * 0.7, 24), glow, 'cell.core');
  g.add(core);
  const slot = new THREE.BoxGeometry(size * 0.1, size * 0.56, size * 0.02);
  for (let i = 0; i < 4; i++) {
    const s = mesh(slot, glow, `cell.window${i}`);
    const a = (i * Math.PI) / 2;
    s.position.set(Math.sin(a) * size * 0.501, 0, Math.cos(a) * size * 0.501);
    s.rotation.y = a;
    g.add(s);
  }
  return g;
}

// Square pressure plate in a flush socket. Pivot 'pad.plate' moves down by padDepth.
function buildPad(pad, mats, glow) {
  const g = new THREE.Group();
  g.name = 'pad';
  g.position.fromArray(pad.position);
  const outer = PAD_SOCKET, inner = PAD_SOCKET - 0.22, depth = 0.18;
  const bar = (w, d, x, z, i) => {
    const b = mesh(new THREE.BoxGeometry(w, depth, d), mats.trim, `pad.frame${i}`);
    b.position.set(x, -depth / 2, z);
    g.add(b);
  };
  const t = (outer - inner) / 2, o = (outer + inner) / 4;
  bar(outer, t, 0, o, 0); bar(outer, t, 0, -o, 1); bar(t, inner, o, 0, 2); bar(t, inner, -o, 0, 3);
  const plateSize = inner - 0.03;
  const plate = mesh(new RoundedBoxGeometry(plateSize, 0.1, plateSize, 2, 0.015), mats.coated, 'pad.plate');
  plate.position.y = -0.05;
  const ring = mesh(new THREE.BoxGeometry(plateSize * 0.7, 0.004, plateSize * 0.7), glow, 'pad.light');
  ring.position.y = 0.051;
  plate.add(ring);
  g.add(plate);
  return { group: g, plate };
}

// Two leaves sliding along ±right into pockets inside the wall. Pivots 'door.leafL/R'.
export function buildDoor(door, mats) {
  const g = new THREE.Group();
  g.name = 'door';
  g.position.fromArray(door.position);
  const w = door.width / 2;
  const leafGeo = new RoundedBoxGeometry(w, door.height, door.leafDepth, 2, 0.01);
  const leaves = [-1, 1].map((s) => {
    const pivot = new THREE.Group();
    pivot.name = s < 0 ? 'door.leafL' : 'door.leafR';
    const leaf = mesh(leafGeo, mats.wall, pivot.name + '.panel');
    leaf.position.set((s * w) / 2, door.height / 2, 0);
    const edge = mesh(new THREE.BoxGeometry(0.04, door.height, door.leafDepth + 0.01), mats.trim, pivot.name + '.edge');
    edge.position.set(s * 0.02, door.height / 2, 0);
    pivot.add(leaf, edge);
    pivot.userData.closedX = 0;
    pivot.userData.openX = s * w;
    g.add(pivot);
    return pivot;
  });
  return { group: g, leaves };
}

// Floor dots from the pad socket to the door: centres along the strip's old L-shaped route.
const DOT_STEP = 0.45, DOT_R = 0.075;
export function trailPoints(level) {
  const [px, , pz] = level.pad.position;
  const [dx, , dz] = level.door.position;
  const legs = [[px - PAD_SOCKET / 2 - 0.2, pz, dx, pz], [dx, pz, dx, dz + 0.45]];
  const out = [];
  legs.forEach(([x0, z0, x1, z1], leg) => {
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / DOT_STEP));
    for (let k = leg ? 1 : 0; k <= n; k++) out.push([x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n]); // the corner dot once
  });
  return out;
}

// Inset discs: an instanced metal bezel plus an instanced glass core. The core colour is a
// shader of uProgress (dots lit so far), so lighting up in sequence costs one uniform per frame.
// pts: [[x, y, z]] in order; normals (optional, per dot): the surface each disc lies on (default up).
export function buildTrail(pts, mats, normals = null) {
  const bezelGeo = new THREE.RingGeometry(DOT_R * 0.92, DOT_R * 1.45, 32).rotateX(-Math.PI / 2);
  const coreGeo = new THREE.CircleGeometry(DOT_R, 32).rotateX(-Math.PI / 2);
  coreGeo.setAttribute('aIndex', new THREE.InstancedBufferAttribute(new Float32Array(pts.map((_, i) => i)), 1));
  const bezelMat = mats.trim.clone();
  bezelMat.name = 'trailBezel';
  const uniforms = {
    uProgress: { value: 0 }, uHead: { value: 0 },
    uIdle: { value: new THREE.Color(0x5a1410).multiplyScalar(0.9) },
    uOn: { value: POWERED.clone().multiplyScalar(1.5) },
  };
  const coreMat = new THREE.MeshBasicMaterial({ name: 'trailGlow' });
  coreMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aIndex;\nvarying float vIndex;\nvarying vec2 vDot;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvIndex = aIndex;\nvDot = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uProgress, uHead;\nuniform vec3 uIdle, uOn;\nvarying float vIndex;\nvarying vec2 vDot;')
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `
  float on = clamp(uProgress - vIndex, 0.0, 1.0);
  float head = uHead * exp(-pow((uProgress - vIndex - 0.5) * 1.3, 2.0));
  float r = length(vDot - 0.5) * 2.0;
  vec3 glow = mix(uIdle, uOn, on) * (1.0 + 1.6 * head) * (1.15 - 0.55 * r * r);
  vec4 diffuseColor = vec4(mix(glow, vec3(0.015), smoothstep(0.72, 0.86, r)), opacity);`);
  };
  coreMat.customProgramCacheKey = () => 'trail-dots';
  for (const m of [bezelMat, coreMat]) Object.assign(m, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const inst = (geo, mat, name, lift) => {
    const im = new THREE.InstancedMesh(geo, mat, pts.length);
    pts.forEach(([x, y, z], i) => {
      const n = normals?.[i];
      if (!n || n[1] === 1) im.setMatrixAt(i, m4.makeTranslation(x, y + lift, z));
      else im.setMatrixAt(i, m4.makeRotationFromQuaternion(q.setFromUnitVectors(UP, v.fromArray(n))).setPosition(x + n[0] * lift, y + n[1] * lift, z + n[2] * lift));
    });
    im.name = name;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    return im;
  };
  const g = new THREE.Group();
  g.name = 'indicator.trail';
  const dots = inst(coreGeo, coreMat, 'indicator.trailDots', 0.002);
  dots.userData.progress = uniforms.uProgress; // dots lit so far (tests, debug)
  g.add(inst(bezelGeo, bezelMat, 'indicator.trailBezel', 0.0015), dots);
  return { group: g, uniforms, count: pts.length };
}

// Dots from the pad to the door, plus a lock ring above the door.
function buildIndicators(level, mats, glow) {
  const g = new THREE.Group();
  g.name = 'indicators';
  const y = level.pad.position[1];
  const trail = buildTrail(trailPoints(level).map(([x, z]) => [x, y, z]), mats);
  g.add(trail.group);
  const [dx, , dz] = level.door.position;
  const lock = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.3, 40), glow);
  lock.name = 'indicator.lock';
  const front = dz + (level.door.depth ?? 0.5) / 2 + 0.01;
  lock.position.set(dx, level.door.position[1] + level.door.height + 0.6, front);
  g.add(lock);
  return { group: g, trail };
}

// Sequence speeds in dots per second: a quick travelling switch-on, a slightly quicker fade-out.
const TRAIL_ON_RATE = 16, TRAIL_OFF_RATE = 22;
// Advance a trail's light-up sequence towards all on (powered) or all off.
export function stepTrail(trail, powered, dt) {
  const p = trail.uniforms.uProgress, target = powered ? trail.count : 0;
  p.value = target > p.value ? Math.min(target, p.value + TRAIL_ON_RATE * dt) : Math.max(target, p.value - TRAIL_OFF_RATE * dt);
  trail.uniforms.uHead.value = target > p.value ? 1 : 0;
}

export function createProps(level, mats, opts = {}) {
  const glow = (name) => new THREE.MeshStandardMaterial({ name, color: 0x101214, emissive: IDLE, emissiveIntensity: 1.5, roughness: 0.3 });
  const cellGlow = glow('cellGlow'), padGlow = glow('padGlow'), lockGlow = glow('lockGlow');

  const cell = buildCell(level.cell.size ?? 0.6, mats, cellGlow);
  cell.position.fromArray(level.cell.position);
  const pad = buildPad(level.pad, mats, padGlow);
  const door = buildDoor(level.door, mats);
  const burst = latchBurst(door,level.door);
  const transit = fitDoor(door, level.door, opts.loadModel);
  const indicators = buildIndicators(level, mats, lockGlow);
  const trail = indicators.trail;

  let powered = null;
  function update(snapshot, dt = 0) {
    // no body while the dispenser destroys a cell: hide it rather than leave a ghost
    cell.visible = snapshot.cell !== null;
    if (snapshot.cell) {
      cell.position.fromArray(snapshot.cell.position);
      if (snapshot.cell.quaternion) cell.quaternion.fromArray(snapshot.cell.quaternion);
    }
    if (snapshot.padDepth != null) pad.plate.position.y = -0.05 - snapshot.padDepth;
    if (snapshot.doorFraction != null) {
      const f = THREE.MathUtils.clamp(snapshot.doorFraction, 0, 1);
      for (const l of door.leaves) l.position.x = l.userData.openX * f;
    }
    burst(powered === false && snapshot.powered === true,dt,snapshot.powered ?? powered);
    if (snapshot.powered != null && snapshot.powered !== powered) {
      powered = snapshot.powered;
      for (const m of [cellGlow, padGlow, lockGlow]) {
        m.emissive.copy(powered ? POWERED : IDLE);
        m.emissiveIntensity = powered ? 3 : 1.5;
      }
    }
    stepTrail(trail, powered, dt);
  }

  return { ready: transit.ready, dispose: transit.dispose, cell, pad: pad.group, padPlate: pad.plate, doorLeaves: door.leaves, groups: [cell, pad.group, door.group, indicators.group], trail, update };
}
