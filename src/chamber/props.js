import { fitDoor, latchBurst } from './transit.js';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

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

// Cube-sized pressure button: a low square collar whose inner chamfer dishes down to the plate,
// so the cell sits in a tray. A glow groove rings the plate; when charged, a soft additive aura and
// a slow rising ring wrap the cell. Pivot 'pad.plate' (top at y 0 at rest) moves down by padDepth.
const RIM = 0.06; // collar height above the deck (render only; the sim has no collar)
function squareRing(profile) { // [[halfWidth, y], ...] lathed into a flat-shaded square ring
  const g = new THREE.LatheGeometry(profile.map(([w, y]) => new THREE.Vector2(w * Math.SQRT2, y)), 4, Math.PI / 4).toNonIndexed();
  g.computeVertexNormals();
  return g;
}
// vertical teal-to-black fade on any geometry (additive: black is invisible)
function fadeUp(g, y0, y1, k = 1) {
  const p = g.attributes.position, c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const f = k * (1 - THREE.MathUtils.clamp((p.getY(i) - y0) / (y1 - y0), 0, 1)) ** 1.6; c.set([0.22 * f, f, 0.8 * f], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
const additive = (name, extra = {}) => new THREE.MeshBasicMaterial({ name, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, ...extra });
// A flat square band whose colour peaks mid-band and fades to black at both edges: an additive
// ring that reads as blurred light. inner = half-width of the bright line, width = total feather.
function softRing(inner, width, rgb) {
  const loops = [[inner - width * 0.35, 0], [inner, 1], [inner + width * 0.65, 0]], pos = [], col = [], idx = [];
  for (const [h, k] of loops) for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(x * h, 0, z * h); col.push(rgb[0] * k, rgb[1] * k, rgb[2] * k); }
  for (let l = 0; l < 2; l++) for (let c = 0; c < 4; c++) {
    const a = l * 4 + c, b = l * 4 + ((c + 1) % 4), a2 = a + 4, b2 = b + 4;
    idx.push(a, b, b2, a, b2, a2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}
// Hologram: additive and mostly see-through. Light comes from per-face blueprint lines (edge, an
// inset square, a ring), a fresnel rim, world-space scanlines drifting up, interlace dropout bands,
// grain and a slow sweep; back faces show dimmer through the front. glitch (0..1) shears one slice.
function hologramMaterial(size) {
  return new THREE.ShaderMaterial({
    name: 'padHoloBody', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: { time: { value: 0 }, opacity: { value: 0 }, glitch: { value: 0 }, glitchY: { value: 0 }, color: { value: new THREE.Color(0x56dcff) }, size: { value: size } },
    vertexShader: `uniform float time, glitch, glitchY, size; varying vec3 vN; varying vec3 vView; varying vec2 vUv; varying vec3 vW; varying float vY;
      void main(){
        vec3 p = position;
        float slice = 1.0 - smoothstep(0.0, 0.06, abs(p.y / size - glitchY));
        p.x += glitch * slice * 0.045 * sign(sin(time * 53.0));
        vec4 w = modelMatrix * vec4(p, 1.0), mv = viewMatrix * w;
        vN = normalize(normalMatrix * normal); vView = normalize(-mv.xyz); vUv = uv; vW = w.xyz; vY = p.y / size + 0.5;
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float time, opacity; uniform vec3 color; varying vec3 vN; varying vec3 vView; varying vec2 vUv; varying vec3 vW; varying float vY;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        float rim = pow(1.0 - abs(dot(normalize(vN), vView)), 2.2);
        vec2 q = vUv - 0.5; float e = 0.5 - max(abs(q.x), abs(q.y));
        float edge = 1.0 - smoothstep(0.0, 0.022, e);
        float inset = 1.0 - smoothstep(0.0, 0.01, abs(e - 0.16));
        float ring = 1.0 - smoothstep(0.0, 0.01, abs(length(q) - 0.2));
        float lines = smoothstep(0.35, 1.0, sin((vW.y * 70.0 - time * 0.9) * 6.2832) * 0.5 + 0.5);
        float drop = 0.55 + 0.45 * smoothstep(0.15, 0.5, fract(vW.y * 3.0 - time * 0.45));
        float band = exp(-pow((fract(time * 0.28) - vY) * 7.0, 2.0));
        float grain = hash(floor(gl_FragCoord.xy * 0.5) + floor(time * 24.0)) * 0.6 + 0.7;
        float k = 0.02 + 0.32 * rim + 0.9 * edge + 0.4 * inset + 0.3 * ring + 0.1 * lines + 0.22 * band;
        k *= drop * grain * (gl_FrontFacing ? 1.0 : 0.4);
        vec3 c = mix(color, vec3(0.85, 1.0, 1.0), edge * 0.45);
        gl_FragColor = vec4(c * k * opacity, 1.0);
      }`,
  });
}
export function buildPad(pad, mats, glow, cube = 0.6) {
  const g = new THREE.Group();
  g.name = 'pad';
  g.position.fromArray(pad.position);
  const plateHalf = cube / 2 + 0.05, groove = 0.022, outer = PAD_SOCKET / 2;
  const well = mesh(new THREE.BoxGeometry(PAD_SOCKET, 0.12, PAD_SOCKET), mats.trim, 'pad.well');
  well.position.y = -0.1;
  g.add(well);
  // outer ramp up to a flat rim, then the chamfer down into the dish
  // machined base: a low lip, a bolted ledge with a light channel, a step up to the rim, the dish
  const ledge = 0.03, rimOut = plateHalf + groove + 0.19;
  const collar = mesh(squareRing([[outer, 0], [outer - 0.02, ledge], [rimOut + 0.04, ledge], [rimOut, RIM], [plateHalf + groove + 0.1, RIM], [plateHalf + groove, -0.01], [plateHalf + groove, -0.06]]), mats.coated, 'pad.collar');
  g.add(collar);
  const chan = (outer + rimOut + 0.04) / 2 + 0.01;
  const channel = mesh(squareRing([[chan + 0.01, ledge + 0.001], [chan - 0.01, ledge + 0.001]]), glow, 'pad.channel');
  channel.castShadow = false;
  g.add(channel);
  // bolts along the ledge and four corner posts, merged into one steel draw; lit caps on the posts
  const steel = [], caps = [], post = outer - 0.075, boltAt = outer - 0.035;
  for (let side = 0; side < 4; side++) for (const u of [-0.36, -0.12, 0.12, 0.36]) {
    const b = new THREE.CylinderGeometry(0.014, 0.014, 0.012, 6).translate(u, ledge + 0.006, boltAt).rotateY((side * Math.PI) / 2);
    steel.push(b.toNonIndexed());
  }
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    steel.push(new RoundedBoxGeometry(0.1, 0.17, 0.1, 2, 0.015).translate(sx * post, ledge + 0.085, sz * post));
    caps.push(new THREE.BoxGeometry(0.104, 0.018, 0.104).translate(sx * post, ledge + 0.16, sz * post));
  }
  for (const gm of steel) gm.deleteAttribute('uv');
  g.add(mesh(mergeGeometries(steel), mats.trim, 'pad.posts'));
  const capMesh = mesh(mergeGeometries(caps), glow, 'pad.caps');
  capMesh.castShadow = false;
  g.add(capMesh);
  const grooveRing = mesh(squareRing([[plateHalf + groove, -0.035], [plateHalf, -0.035]]), glow, 'pad.groove');
  grooveRing.castShadow = false;
  g.add(grooveRing);
  // corner ticks on the rim: the cell's footprint, lit with the groove
  const tick = new THREE.BoxGeometry(0.16, 0.006, 0.03);
  for (let i = 0; i < 8; i++) {
    const t = mesh(tick, glow, `pad.tick${i}`), r = plateHalf + groove + 0.05, s = i & 1 ? 1 : -1, corner = (i >> 1) * (Math.PI / 2);
    t.castShadow = false;
    t.position.set(0, RIM + 0.003, 0);
    t.rotation.y = corner + (i & 1 ? Math.PI / 2 : 0);
    t.translateX(s * (r - 0.08)).translateZ(r);
    g.add(t);
  }
  const plate = mesh(new RoundedBoxGeometry(plateHalf * 2, 0.1, plateHalf * 2, 2, 0.012), mats.trim, 'pad.plate');
  plate.position.y = -0.05;
  const inlay = mesh(squareRing([[plateHalf - 0.06, 0.051], [plateHalf - 0.08, 0.051]]), glow, 'pad.light');
  inlay.castShadow = false;
  plate.add(inlay);
  g.add(plate);
  // charged: one soft glowing ring around the cell's foot, blurred by a feathered vertex fade
  const haloMat = additive('padHalo', { vertexColors: true });
  const halo = new THREE.Mesh(softRing(plateHalf + groove + 0.145, 0.2, [0.22, 1, 0.8]), haloMat);
  halo.name = 'pad.halo';
  halo.position.y = RIM + 0.004;
  halo.visible = false;
  g.add(halo);
  // idle: a hologram of the cell turning over the dish, fed by a faint projector cone
  const holo = new THREE.Group(), hs = cube * 0.9;
  const faceMat = hologramMaterial(hs);
  const faces = new THREE.Mesh(new THREE.BoxGeometry(hs, hs, hs, 1, 24, 1), faceMat);
  faces.name = 'pad.holo';
  holo.add(faces);
  const holoY = cube * 0.5 + 0.32;
  holo.position.y = holoY;
  g.add(holo);
  const coneMat = additive('padCone', { vertexColors: true });
  const coneH = holoY - hs * 0.5;
  const cone = new THREE.Mesh(fadeUp(new THREE.CylinderGeometry(hs * 0.45, plateHalf * 1.15, coneH, 4, 1, true).rotateY(Math.PI / 4).translate(0, coneH / 2, 0), 0, coneH * 1.4, 0.5), coneMat);
  cone.name = 'pad.cone';
  g.add(cone);
  let charge = 0, t = 0, glitch = 0, nextGlitch = 2.3;
  // slow ramps only: a ~0.6 Hz breathe, a soft waver, and a 2-3 s glitch jump; nothing reads as a flash
  function step(powered, dt) {
    charge = THREE.MathUtils.clamp(charge + (powered ? dt / 0.6 : -dt / 0.4), 0, 1);
    t += dt;
    const idle = 1 - charge;
    holo.visible = cone.visible = idle > 0;
    if (holo.visible) {
      if (t > nextGlitch) { glitch = 0.12; faceMat.uniforms.glitchY.value = ((t * 0.618) % 1) - 0.5; nextGlitch = t + 2 + 1.5 * (((t * 0.381) % 1)); }
      glitch = Math.max(0, glitch - dt);
      holo.rotation.y = t * 0.5;
      holo.rotation.x = 0.18 * Math.sin(t * 0.37);
      holo.position.y = holoY + 0.03 * Math.sin(t * 1.3);
      const hum = 0.9 + 0.1 * Math.sin(t * 5.1) * Math.sin(t * 1.7);
      faceMat.uniforms.time.value = t;
      faceMat.uniforms.glitch.value = glitch > 0 ? 1 : 0;
      faceMat.uniforms.opacity.value = idle * 0.75 * hum;
      coneMat.opacity = idle * 0.18 * hum;
    }
    halo.visible = charge > 0;
    if (!halo.visible) return 1;
    const breathe = 0.5 + 0.5 * Math.sin(t * Math.PI * 1.2);
    haloMat.opacity = charge * (0.45 + 0.3 * breathe);
    return breathe;
  }
  return { group: g, plate, step };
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

// Dots for a pad's trail: the level's own runs if it gives them (level.shutter.trail: [{ n, path }],
// dots every ~DOT_STEP along each run, lying on its surface n), else floor dots from pad to door.
export function padTrail(level) {
  const runs = level.shutter?.trail;
  if (!runs) { const y = level.pad.position[1]; return { pts: trailPoints(level).map(([x, z]) => [x, y, z]), normals: null }; }
  const pts = [], normals = [];
  for (const { n, path } of runs) {
    pts.push(path[0]); normals.push(n);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], k = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / DOT_STEP));
      for (let j = 1; j <= k; j++) { pts.push(a.map((v, m) => v + ((b[m] - v) * j) / k)); normals.push(n); }
    }
  }
  return { pts, normals };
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
// speed: a multiplier on the dots-per-second rates (a long trail can light quicker)
export function stepTrail(trail, powered, dt, speed = 1) {
  const p = trail.uniforms.uProgress, target = powered ? trail.count : 0;
  p.value = target > p.value ? Math.min(target, p.value + TRAIL_ON_RATE * speed * dt) : Math.max(target, p.value - TRAIL_OFF_RATE * speed * dt);
  trail.uniforms.uHead.value = target > p.value ? 1 : 0;
}

export function createProps(level, mats, opts = {}) {
  const glow = (name) => new THREE.MeshStandardMaterial({ name, color: 0x101214, emissive: IDLE, emissiveIntensity: 1.5, roughness: 0.3 });
  const cellGlow = glow('cellGlow'), padGlow = glow('padGlow'), lockGlow = glow('lockGlow');

  const cell = buildCell(level.cell.size ?? 0.6, mats, cellGlow);
  cell.position.fromArray(level.cell.position);
  const pad = buildPad(level.pad, mats, padGlow, level.cell.size ?? 0.6);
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
    // with a shutter the pad's own circuit is the shutter: it lights when the pad holds the cell
    const live = level.shutter ? snapshot.shutterFraction > 0 || (snapshot.padDepth ?? 0) > 0.03 : powered === true;
    if (level.shutter) for (const m of [cellGlow, padGlow]) { m.emissive.copy(live ? POWERED : IDLE); m.emissiveIntensity = live ? 3 : 1.5; }
    const breathe = pad.step(live, dt);
    if (live) padGlow.emissiveIntensity = 2.6 + 1.6 * breathe;
    stepTrail(trail, live, dt);
  }

  return { ready: transit.ready, dispose: transit.dispose, cell, pad: pad.group, padPlate: pad.plate, doorLeaves: door.leaves, groups: [cell, pad.group, door.group, indicators.group], trail, update };
}
