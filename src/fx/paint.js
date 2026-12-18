import * as THREE from 'three';
import { createSparkPool, rand } from './common.js';

// Poured coatings, render only.
// - Pools: every floor height that takes paint gets one coverage field (RG = bounce, speed) over
//   the level's footprint. Each painted cell stamps a soft metaball that grows over GROW seconds,
//   so neighbours melt into one puddle whose edge creeps outward. A glossy shader thresholds the
//   field into a liquid sheet: wobbly rim, meniscus normal, wet reflections. Opaque with
//   alpha-to-coverage, lifted LIFT over the deck so floor scraps and hazard paint stay under it.
// - Stream: glossy spheres on the blobs joined by tubes into one rope that thins as it falls
//   (two InstancedMeshes per coat).
// - Splashes: droplets from a common.js spark pool on splash and coatJump events (skipped on low).
// Nothing allocates per frame; field memory is allocated when a new floor height first gets paint.
const BLOBS = 128, DROPS = 2048, RES = 12, R = 0.3, GROW = 0.7, LIFT = 0.016, DRAIN = 0.7; // DRAIN: s, pool fade while linked
export const PAINT_COLORS = [0x2b62ff, 0xff6a1a]; // cobalt and orange: clear of teal and amber links and the red beam

const prof = (d2, r) => (r > 0 && d2 < r * r ? (1 - d2 / (r * r)) ** 2 : 0);

const POOL_VERT = ['#include <project_vertex>', '#include <project_vertex>\nvPW = (modelMatrix * vec4(transformed, 1.0)).xyz;'];
const POOL_HEAD = /* glsl */`
uniform sampler2D uField; uniform vec2 uOrigin, uSize; uniform vec3 uBounce, uSpeed;
varying vec3 vPW;
float ph(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(ph(i), ph(i + vec2(1, 0)), f.x), mix(ph(i + vec2(0, 1)), ph(i + vec2(1, 1)), f.x), f.y); }
// coverage at a world xz: field plus a little low-frequency wobble so the rim never traces the grid
vec2 fieldAt(vec2 p) { return texture2D(uField, (p - uOrigin) / uSize).rg; }
float cover(vec2 p, vec2 f) {
  return 2.0 * (f.r + f.g) + (vn(p * 3.1) - 0.5) * 0.28 + (vn(p * 9.7) - 0.5) * 0.12; }
`;
const POOL_FRAG = /* glsl */`
vec2 pw = vPW.xz;
vec2 mixF = fieldAt(pw);
// Noise contributes at most 0.20. Dry fragments can skip all eight noise hashes.
if (mixF.r + mixF.g <= 0.109) discard;
float c0 = cover(pw, mixF);
float paintA = smoothstep(0.42, 0.5, c0);
if (paintA < 0.01) discard;

diffuseColor.rgb = 0.5 * mix(uBounce, uSpeed, smoothstep(0.3, 0.7, mixF.g / max(mixF.r + mixF.g, 1e-4)));
diffuseColor.a = paintA;
// rounded edge: height rises over the first part of the field, normal from its slope
const float E = 0.025;
vec2 px = pw + vec2(E, 0.0), pz = pw + vec2(0.0, E);
vec2 fx = fieldAt(px), fz = fieldAt(pz);
vec3 paintN = vec3(0., 1., 0.);
// On the flat interior, even the lowest possible noise saturates both slope samples.
if (c0 < 1.1 || min(fx.r + fx.g, fz.r + fz.g) < 0.651) {
  float h0 = smoothstep(0.42, 1.1, c0);
  vec2 slope = smoothstep(vec2(0.42), vec2(1.1), vec2(cover(px, fx), cover(pz, fz))) - h0;
  paintN = normalize(vec3(-3.0 * slope.x, 1.0, -3.0 * slope.y));
}
`;

function poolMaterial(texture, origin, size, colors) {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.06, metalness: 0, envMapIntensity: 1.2,
    alphaToCoverage: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uField: { value: texture }, uOrigin: { value: origin }, uSize: { value: size },
      uBounce: { value: colors[0] }, uSpeed: { value: colors[1] },
    });
    shader.vertexShader = 'varying vec3 vPW;\n' + shader.vertexShader.replace(...POOL_VERT);
    shader.fragmentShader = POOL_HEAD + shader.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + POOL_FRAG)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize((viewMatrix * vec4(paintN, 0.0)).xyz);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance = diffuseColor.rgb * 0.07;');
  };
  return material;
}

export function createPaintEffects(scene, { level, low = false } = {}) {
  const pourers = level?.pourers ?? [];
  const empty = { bounce: 0, speed: 0 };
  if (!pourers.length) return { update() {}, dispose() {}, stats: () => ({ blobs: empty, cells: 0, drops: 0, layers: 0 }) };

  const colors = PAINT_COLORS.map(hex => new THREE.Color(hex));
  const objects = [];

  // ---------- stream ----------
  const blobGeometry = new THREE.SphereGeometry(1, 12, 8), segGeometry = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
  const streamMaterials = colors.map(color => new THREE.MeshStandardMaterial({
    color: color.clone().multiplyScalar(0.5), roughness: 0.05, metalness: 0, emissive: color, emissiveIntensity: 0.07, envMapIntensity: 1.2 }));
  const instanced = (geometry, coat) => {
    const mesh = new THREE.InstancedMesh(geometry, streamMaterials[coat], BLOBS);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    objects.push(mesh);
    return mesh;
  };
  const blobs = [0, 1].map(coat => instanced(blobGeometry, coat)); // joints and loose drops
  const segs = [0, 1].map(coat => instanced(segGeometry, coat)); // rope between neighbouring blobs
  const stream = [...blobs, ...segs];

  // ---------- pools ----------
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const s of level.solids) { x0 = Math.min(x0, s.min[0]); z0 = Math.min(z0, s.min[2]); x1 = Math.max(x1, s.max[0]); z1 = Math.max(z1, s.max[2]); }
  const W = 2 * Math.ceil((x1 - x0) * RES / 2), H = Math.ceil((z1 - z0) * RES); // even width: RG8 rows stay 4-byte aligned
  const origin = new THREE.Vector2(x0, z0), size = new THREE.Vector2(W / RES, H / RES);
  const solidById = new Map(level.solids.map(s => [s.id, s]));
  // Sparse metre tiles keep the expensive wet shader off the empty deck between
  // separate pours. One indexed draw per height, no overlapping triangles.
  const cols = Math.ceil(size.x), rows = Math.ceil(size.y);
  const plane = new THREE.PlaneGeometry(cols, rows, cols, rows).rotateX(-Math.PI / 2);
  const tileIndices = plane.index.array;
  function addTiles(L, x, z) {
    const margin = R + 1 / RES; // include bilinear filtering beyond the stamp
    const right = Math.min(cols - 1, Math.floor(x - x0 + margin));
    const bottom = Math.min(rows - 1, Math.floor(z - z0 + margin));
    const geo = L.mesh.geometry;
    for (let j = Math.max(0, Math.floor(z - z0 - margin)); j <= bottom; j++) {
      for (let i = Math.max(0, Math.floor(x - x0 - margin)); i <= right; i++) {
        const tile = j * cols + i;
        if (L.tiles[tile]) continue;
        L.tiles[tile] = 1;
        const offset = geo.drawRange.count;
        for (let n = 0; n < 6; n++) geo.index.array[offset+n] = tileIndices[tile*6+n];
        geo.drawRange.count += 6;
        geo.index.needsUpdate = true;
      }
    }
  }
  const layers = [], layerOf = new Map(); // y (cm) -> layer
  function layer(y) {
    const key = Math.round(y * 100);
    let L = layerOf.get(key);
    if (L) return L;
    const bytes = new Uint8Array(W * H * 2), texture = new THREE.DataTexture(bytes, W, H, THREE.RGFormat, THREE.UnsignedByteType);
    texture.magFilter = texture.minFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    const mesh = new THREE.Mesh(plane.clone(), poolMaterial(texture, origin, size, colors));
    mesh.position.set(x0 + cols / 2, y + LIFT, z0 + rows / 2);
    mesh.geometry.setDrawRange(0, 0);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
    L = { y, field: new Float32Array(W * H * 2), bytes, texture, mesh, tiles: new Uint8Array(cols * rows), dirty: false };
    layers.push(L); layerOf.set(key, L);
    return L;
  }
  // floor panels a linked portal drains: host id -> its basin (the panel's solid)
  const basins = new Map((level.hosts ?? []).filter(h => h.normal[1] > 0.5 && solidById.has(h.solid)).map(h => [h.id, solidById.get(h.solid)]));
  function encode(L, p) {
    const red = Math.min(255, L.field[p] * 127.5) | 0;
    const green = Math.min(255, L.field[p + 1] * 127.5) | 0;
    if (red === L.bytes[p] && green === L.bytes[p + 1]) return;
    L.bytes[p] = red; L.bytes[p + 1] = green;
    L.dirty = true;
  }
  // fade a basin's pool, fastest over the middle, so it reads as running down the hole
  function drainBasin(box, dt) {
    const L = layerOf.get(Math.round(box.max[1] * 100));
    if (!L) return;
    const cx = (box.min[0] + box.max[0]) / 2, cz = (box.min[2] + box.max[2]) / 2, hx = (box.max[0] - box.min[0]) / 2, hz = (box.max[2] - box.min[2]) / 2;
    const ia = Math.max(0, Math.floor((box.min[0] - x0) * RES)), ib = Math.min(W - 1, Math.ceil((box.max[0] - x0) * RES));
    const ja = Math.max(0, Math.floor((box.min[2] - z0) * RES)), jb = Math.min(H - 1, Math.ceil((box.max[2] - z0) * RES));
    const F = L.field;
    for (let j = ja; j <= jb; j++) {
      const dz = Math.abs(z0 + (j + 0.5) / RES - cz) / hz;
      for (let i = ia; i <= ib; i++) {
        const p = (j * W + i) * 2;
        if (F[p] + F[p + 1] < 1e-3) continue;
        const r = Math.max(Math.abs(x0 + (i + 0.5) / RES - cx) / hx, dz), k = Math.exp(-dt * (1 - 0.5 * Math.min(1, r)) / DRAIN);
        F[p] *= k; F[p + 1] *= k;
        encode(L, p);
      }
    }
  }
  layer(0); // the decks: created up front so its shader warms behind the loading screen

  // growing drops, one per painted cell; index i in every array
  const D = { x: new Float32Array(DROPS), z: new Float32Array(DROPS), age: new Float32Array(DROPS), r: new Float32Array(DROPS),
    clip: new Float32Array(DROPS * 4), coat: new Uint8Array(DROPS), layer: new Array(DROPS), n: 0 };
  const st = { epoch: null, cells: 0, time: 0 };

  function stamp(L, i, r1) {
    const x = D.x[i], z = D.z[i], r0 = D.r[i], c = D.coat[i], o = 1 - c, k = i * 4;
    D.r[i] = r1;
    const ia = Math.max(0, Math.floor((Math.max(x - r1, D.clip[k]) - x0) * RES)), ib = Math.min(W - 1, Math.ceil((Math.min(x + r1, D.clip[k + 1]) - x0) * RES));
    const ja = Math.max(0, Math.floor((Math.max(z - r1, D.clip[k + 2]) - z0) * RES)), jb = Math.min(H - 1, Math.ceil((Math.min(z + r1, D.clip[k + 3]) - z0) * RES));
    const F = L.field;
    for (let j = ja; j <= jb; j++) {
      const dz = z0 + (j + 0.5) / RES - z;
      for (let ii = ia; ii <= ib; ii++) {
        const dx = x0 + (ii + 0.5) / RES - x, d2 = dx * dx + dz * dz, delta = prof(d2, r1) - prof(d2, r0);
        if (delta <= 0) continue;
        const p = (j * W + ii) * 2;
        F[p + c] += delta;
        F[p + o] = Math.max(0, F[p + o] - delta);
        encode(L, p);
      }
    }
  }
  function finish(i) { // grow to full size now and drop from the list (swap-remove)
    stamp(D.layer[i], i, R);
    const last = --D.n;
    if (i === last) return;
    D.x[i] = D.x[last]; D.z[i] = D.z[last]; D.age[i] = D.age[last]; D.r[i] = D.r[last]; D.coat[i] = D.coat[last]; D.layer[i] = D.layer[last];
    D.clip.copyWithin(i * 4, last * 4, last * 4 + 4);
  }
  function paint(coat, cells, sourceId) {
    const box = solidById.get(sourceId);
    for (let k = 0; k + 3 < cells.length; k += 4) {
      if (D.n >= DROPS) finish(0);
      const L = layer(cells[k + 2]), i = D.n++, x = cells[k + 1], z = cells[k + 3];
      D.x[i] = x + (rand() - 0.5) * 0.05; D.z[i] = z + (rand() - 0.5) * 0.05; D.age[i] = 0; D.r[i] = 0; D.coat[i] = coat; D.layer[i] = L;
      const offset = i * 4;
      D.clip[offset] = box ? box.min[0] : -Infinity; D.clip[offset+1] = box ? box.max[0] : Infinity;
      D.clip[offset+2] = box ? box.min[2] : -Infinity; D.clip[offset+3] = box ? box.max[2] : Infinity;
      addTiles(L, D.x[i], D.z[i]);
      st.cells++;
    }
  }
  function clear() {
    D.n = 0; st.cells = 0;
    for (const L of layers) {
      L.field.fill(0); L.bytes.fill(0); L.texture.needsUpdate = true;
      L.tiles.fill(0); L.mesh.geometry.setDrawRange(0, 0);
    }
  }

  const splash = low ? null : createSparkPool(256);
  if (splash) objects.push(splash.mesh);
  scene.add(...objects);
  function droplets(position, coat, count, speed, up) {
    if (!splash || !position) return;
    const p = splash.p, c = colors[coat];
    for (let i = 0; i < count; i++) {
      const t = rand() * Math.PI * 2, out = speed * (0.4 + rand() * 0.6);
      p.x = position[0]; p.y = position[1] + 0.03; p.z = position[2];
      p.vx = Math.cos(t) * out; p.vz = Math.sin(t) * out; p.vy = up * (0.5 + rand() * 0.8);
      p.r = c.r * 0.7; p.g = c.g * 0.7; p.b = c.b * 0.7;
      p.life = 0.3 + rand() * 0.25; p.size = 0.025 + rand() * 0.015;
      p.drag = 1.5; p.gravity = 1; p.stretch = 0.03; p.flicker = 0;
      splash.emit();
    }
  }

  // One instance: unit shape scaled by r across and h along direction d.
  const Q = new Float64Array(8); // put()'s arguments: px py pz dx dy dz r len (typed: no boxing per call)
  function put(mesh) {
    if (mesh.count >= BLOBS) return;
    const px = Q[0], py = Q[1], pz = Q[2], dx = Q[3], dy = Q[4], dz = Q[5], r = Q[6], h = Q[7];
    // e = normalize(cross(dir, y or x axis)), f = cross(e, dir): (e, dir, f) is right-handed
    let ex, ey, ez;
    if (Math.abs(dy) < 0.9) { ex = -dz; ey = 0; ez = dx; } else { ex = 0; ey = dz; ez = -dy; }
    const el = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1;
    ex /= el; ey /= el; ez /= el;
    const fx = ey * dz - ez * dy, fy = ez * dx - ex * dz, fz = ex * dy - ey * dx;
    const M = mesh.instanceMatrix.array, m = mesh.count++ * 16;
    M[m] = ex * r; M[m + 1] = ey * r; M[m + 2] = ez * r; M[m + 3] = 0;
    M[m + 4] = dx * h; M[m + 5] = dy * h; M[m + 6] = dz * h; M[m + 7] = 0;
    M[m + 8] = fx * r; M[m + 9] = fy * r; M[m + 10] = fz * r; M[m + 11] = 0;
    M[m + 12] = px; M[m + 13] = py; M[m + 14] = pz; M[m + 15] = 1;
  }
  function blobJoined(list, b, coat) {
    const reach = low ? 1.2 : 0.6; // was blob b joined to the one after it?
    const o = b * 7, n = o + 7 * (low ? 2 : 1);
    if (n >= list.length || (list[n + 6] > 0.5 ? 1 : 0) !== coat || (list[o + 6] > 0.5 ? 1 : 0) !== coat) return false;
    const gx = list[n] - list[o], gy = list[n + 1] - list[o + 1], gz = list[n + 2] - list[o + 2];
    return gx * gx + gy * gy + gz * gz < reach * reach;
  }

  function update(state, frame) {
    const dt = Math.min(Math.max(frame?.dt || 0, 0), 0.1);
    st.time += dt;
    if (state && state.paintEpoch !== undefined && state.paintEpoch !== st.epoch) {
      if (st.epoch !== null) clear();
      st.epoch = state.paintEpoch;
    }
    const events = frame?.events ?? [];
    for (let k = 0; k < events.length; k++) {
      const e = events[k], coat = e.coat === 'speed' ? 1 : 0;
      if (e.kind === 'paint') { if (e.cells) paint(coat, e.cells, e.sourceId); }
      else if (e.kind === 'splash') droplets(e.position, coat, 4, 1.4, 1.4);
      else if (e.kind === 'coatJump') droplets(e.position, coat, 14, 2.2, 0.8);
    }
    const slots = state?.slots;
    if (slots?.[0] && slots[1]) for (const s of slots) { const box = basins.get(s.host?.id ?? s.hostId); if (box) drainBasin(box, dt); }
    // spread: each drop eases out to full size; finished ones leave the list
    for (let i = D.n - 1; i >= 0; i--) {
      D.age[i] += dt;
      const t = Math.min(1, D.age[i] / GROW);
      if (t >= 1) finish(i);
      else stamp(D.layer[i], i, R * (1 - (1 - t) ** 3));
    }

    for (let i = 0; i < layers.length; i++) {
      const L = layers[i];
      if (L.dirty) { L.texture.needsUpdate = true; L.dirty = false; }
    }

    // Stream: a sphere on every blob plus a tube to the next blob of its tap (the sim lists them
    // in pour order), so a pour reads as one smooth rope that thins as it speeds up. A blob with no
    // close neighbour (the tip, or just out of a portal) is a drop stretched along its velocity.
    // Low quality joins every second blob.
    const list = state?.blobs, total = list ? list.length / 7 : 0, step = low ? 2 : 1, reach = 0.6 * step;
    blobs[0].count = blobs[1].count = segs[0].count = segs[1].count = 0;
    for (let b = 0; b < total; b += step) {
      const o = b * 7, coat = list[o + 6] > 0.5 ? 1 : 0;
      if (blobs[coat].count >= BLOBS) continue;
      const vx = list[o + 3], vy = list[o + 4], vz = list[o + 5], px = list[o], py = list[o + 1], pz = list[o + 2];
      const speed = Math.sqrt(vx * vx + vy * vy + vz * vz), r = Math.max(0.02, 0.05 / Math.sqrt(Math.max(1, speed)));
      const n = (b + step) * 7, next = n < list.length && (list[n + 6] > 0.5 ? 1 : 0) === coat;
      const gx = next ? list[n] - px : 0, gy = next ? list[n + 1] - py : 0, gz = next ? list[n + 2] - pz : 0;
      const gap = Math.sqrt(gx * gx + gy * gy + gz * gz), joined = next && gap > 1e-4 && gap < reach;
      if (joined) { Q[0] = px + gx / 2; Q[1] = py + gy / 2; Q[2] = pz + gz / 2; Q[3] = gx / gap; Q[4] = gy / gap; Q[5] = gz / gap; Q[6] = r; Q[7] = gap + 0.004; put(segs[coat]); } // the cylinder is 1 tall
      const loose = !joined && !(b >= step && blobJoined(list, b - step, coat));
      Q[0] = px; Q[1] = py; Q[2] = pz; Q[6] = r;
      if (loose && speed > 1e-4) { Q[3] = vx / speed; Q[4] = vy / speed; Q[5] = vz / speed; Q[7] = r + speed * 0.012; put(blobs[coat]); }
      else { Q[3] = 0; Q[4] = 1; Q[5] = 0; Q[7] = r; put(blobs[coat]); }
    }
    for (let k = 0; k < 4; k++) if (stream[k].count) stream[k].instanceMatrix.needsUpdate = true;
    if (splash) splash.update(st.time);
  }

  function stats() {
    return {
      blobs: { bounce: blobs[0].count, speed: blobs[1].count },
      cells: st.cells, drops: D.n, layers: layers.length,
      splashes: splash ? splash.emitted : 0,
      coverage: (y, x, z) => { // field per coat at a point, for tests
        const L = layerOf.get(Math.round(y * 100)), i = Math.floor((x - x0) * RES), j = Math.floor((z - z0) * RES);
        return L ? [L.field[(j * W + i) * 2], L.field[(j * W + i) * 2 + 1]] : [0, 0];
      },
    };
  }

  function dispose() {
    scene.remove(...objects, ...layers.map(L => L.mesh));
    blobGeometry.dispose(); segGeometry.dispose();
    plane.dispose();
    for (const L of layers) { L.texture.dispose(); L.mesh.geometry.dispose(); L.mesh.material.dispose(); }
    for (const m of streamMaterials) m.dispose();
    for (const mesh of [...blobs, ...segs]) mesh.dispose();
    splash?.dispose();
  }
  return { update, dispose, stats, meshes: { blobs, segs, pools: layers.map(L => L.mesh) } };
}
