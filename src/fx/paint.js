import * as THREE from 'three';
import { createSparkPool, rand } from './common.js';

// Poured coatings, render only.
// - Blobs: one InstancedMesh per coat, glossy drops stretched along their velocity.
// - Splats: one InstancedMesh per coat, exactly one soft-edged quad per painted floor cell. A Map
//   key -> coat * CAP + index finds a cell; a cell repainted with the other coat moves across
//   (swap-remove), a full mesh recycles its oldest splat, a new paintEpoch clears everything.
// - Splashes: droplets from a common.js spark pool on paint and coatJump events (skipped on low).
// Nothing allocates per frame; splat bookkeeping only runs on paint events.
const BLOBS = 128, CAP = 1024, CELL = 0.25;
const COATS = ['bounce', 'speed'];
export const PAINT_COLORS = [0x2b62ff, 0xff6a1a]; // cobalt and orange: clear of teal and amber links and the red beam

// Lumpy soft-edged disc, white with the shape in every channel. Neighbours overlap into one coat.
function splatTexture(size = 64) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x + 0.5) / size * 2 - 1, v = (y + 0.5) / size * 2 - 1;
    const d = Math.hypot(u, v), t = Math.atan2(v, u);
    const r = 0.84 + 0.07 * Math.sin(3 * t + 1) + 0.05 * Math.sin(5 * t + 2.3) + 0.03 * Math.sin(9 * t + 0.4);
    const a = 1 - smooth(r - 0.22, r, d);
    const i = (y * size + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = data[i + 3] = Math.round(255 * a);
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
function smooth(e0, e1, x) { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }

export function createPaintEffects(scene, { level, low = false } = {}) {
  const pourers = level?.pourers ?? [];
  const empty = { bounce: 0, speed: 0 };
  if (!pourers.length) return { update() {}, dispose() {}, stats: () => ({ splats: empty, blobs: empty, total: 0, cells: 0 }) };

  const colors = PAINT_COLORS.map(hex => new THREE.Color(hex));
  const mask = splatTexture();
  const objects = [];

  const blobGeometry = new THREE.IcosahedronGeometry(1, 2);
  const blobs = colors.map(color => {
    const material = new THREE.MeshStandardMaterial({
      color, roughness: 0.12, metalness: 0, emissive: color, emissiveIntensity: 0.25,
    });
    const mesh = new THREE.InstancedMesh(blobGeometry, material, BLOBS);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    objects.push(mesh);
    return mesh;
  });

  // Floor quad facing +y. Instance colour carries a small per-splat shade so the grid doesn't read.
  const splatGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const splats = colors.map(color => {
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.18, metalness: 0, emissive: color, emissiveIntensity: 0.12,
      alphaMap: mask, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
    });
    const mesh = new THREE.InstancedMesh(splatGeometry, material, CAP);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, color);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.count = 0;
    objects.push(mesh);
    return mesh;
  });
  // Per coat: the cell key and birth order of each splat index.
  const keys = COATS.map(() => new Array(CAP).fill(null));
  const births = COATS.map(() => new Float64Array(CAP));
  const where = new Map(); // key -> coat * CAP + index
  const st = { epoch: null, serial: 0, dirty0: false, dirty1: false, time: 0 };

  const splash = low ? null : createSparkPool(256);
  if (splash) objects.push(splash.mesh);
  scene.add(...objects);

  function removeAt(coat, index) {
    const mesh = splats[coat], last = mesh.count - 1, K = keys[coat];
    where.delete(K[index]);
    if (index !== last) {
      const M = mesh.instanceMatrix.array, C = mesh.instanceColor.array;
      M.copyWithin(index * 16, last * 16, last * 16 + 16);
      C.copyWithin(index * 3, last * 3, last * 3 + 3);
      K[index] = K[last];
      births[coat][index] = births[coat][last];
      where.set(K[index], coat * CAP + index);
    }
    K[last] = null;
    mesh.count = last;
  }
  function add(coat, key, x, y, z) {
    const mesh = splats[coat];
    if (mesh.count >= CAP) { // full: recycle the oldest
      const B = births[coat];
      let oldest = 0;
      for (let i = 1; i < CAP; i++) if (B[i] < B[oldest]) oldest = i;
      removeAt(coat, oldest);
    }
    const i = mesh.count++, M = mesh.instanceMatrix.array, o = i * 16;
    // Slightly oversized, turned and stretched at random, nudged off the cell centre.
    const t = rand() * Math.PI * 2, sx = CELL * (2.1 + rand() * 0.3), sz = CELL * (2.1 + rand() * 0.3);
    const cs = Math.cos(t), sn = Math.sin(t);
    M[o] = cs * sx; M[o + 1] = 0; M[o + 2] = -sn * sx; M[o + 3] = 0;
    M[o + 4] = 0; M[o + 5] = 1; M[o + 6] = 0; M[o + 7] = 0;
    M[o + 8] = sn * sz; M[o + 9] = 0; M[o + 10] = cs * sz; M[o + 11] = 0;
    M[o + 12] = x + (rand() - 0.5) * 0.04; M[o + 13] = y + 0.004; M[o + 14] = z + (rand() - 0.5) * 0.04; M[o + 15] = 1;
    const shade = 0.96 + rand() * 0.08, C = mesh.instanceColor.array, c = colors[coat];
    C[i * 3] = c.r * shade; C[i * 3 + 1] = c.g * shade; C[i * 3 + 2] = c.b * shade;
    keys[coat][i] = key;
    births[coat][i] = ++st.serial;
    where.set(key, coat * CAP + i);
  }
  function paint(coat, cells) {
    for (let k = 0; k + 3 < cells.length; k += 4) {
      const key = cells[k], found = where.get(key);
      if (found !== undefined) {
        const was = found >= CAP ? 1 : 0;
        if (was === coat) continue; // never stack: one splat per cell
        removeAt(was, found - was * CAP);
        if (was) st.dirty1 = true; else st.dirty0 = true;
      }
      add(coat, key, cells[k + 1], cells[k + 2], cells[k + 3]);
    }
    if (coat) st.dirty1 = true; else st.dirty0 = true;
  }
  function clear() {
    where.clear();
    for (let coat = 0; coat < 2; coat++) { splats[coat].count = 0; keys[coat].fill(null); }
  }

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

  function update(state, frame) {
    const dt = Math.min(Math.max(frame?.dt || 0, 0), 0.1);
    st.time += dt;
    if (state && state.paintEpoch !== undefined && state.paintEpoch !== st.epoch) {
      if (st.epoch !== null) { clear(); st.dirty0 = st.dirty1 = true; }
      st.epoch = state.paintEpoch;
    }
    const events = frame?.events ?? [];
    for (let k = 0; k < events.length; k++) {
      const e = events[k];
      if (e.kind === 'paint') {
        const coat = e.coat === 'speed' ? 1 : 0;
        if (e.cells) paint(coat, e.cells);
      } else if (e.kind === 'splash') {
        droplets(e.position, e.coat === 'speed' ? 1 : 0, 4, 1.4, 1.4);
      } else if (e.kind === 'coatJump') {
        droplets(e.position, e.coat === 'speed' ? 1 : 0, 14, 2.2, 0.8);
      }
    }
    for (let coat = 0; coat < 2; coat++) {
      if (!(coat ? st.dirty1 : st.dirty0)) continue;
      splats[coat].instanceMatrix.needsUpdate = true;
      splats[coat].instanceColor.needsUpdate = true;
    }
    st.dirty0 = st.dirty1 = false;

    // Blobs: stretch along velocity, keep the volume. Low quality draws every second one.
    const list = state?.blobs, total = list ? list.length / 7 : 0, step = low ? 2 : 1;
    blobs[0].count = blobs[1].count = 0;
    for (let b = 0; b < total; b += step) {
      const o = b * 7, coat = list[o + 6] > 0.5 ? 1 : 0, mesh = blobs[coat];
      if (mesh.count >= BLOBS) continue;
      const vx = list[o + 3], vy = list[o + 4], vz = list[o + 5];
      const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
      const stretch = Math.min(2.2, 1 + speed * 0.08), r = 0.055 / Math.sqrt(stretch), len = 0.055 * stretch;
      let dx = 0, dy = 1, dz = 0;
      if (speed > 1e-4) { dx = vx / speed; dy = vy / speed; dz = vz / speed; }
      // e = normalize(cross(dir, y or x axis)), f = cross(e, dir): (e, dir, f) is right-handed
      let ex, ey, ez;
      if (Math.abs(dy) < 0.9) { ex = -dz; ey = 0; ez = dx; } else { ex = 0; ey = dz; ez = -dy; }
      const el = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1;
      ex /= el; ey /= el; ez /= el;
      const fx = ey * dz - ez * dy, fy = ez * dx - ex * dz, fz = ex * dy - ey * dx;
      const i = mesh.count++, M = mesh.instanceMatrix.array, m = i * 16;
      M[m] = ex * r; M[m + 1] = ey * r; M[m + 2] = ez * r; M[m + 3] = 0;
      M[m + 4] = dx * len; M[m + 5] = dy * len; M[m + 6] = dz * len; M[m + 7] = 0;
      M[m + 8] = fx * r; M[m + 9] = fy * r; M[m + 10] = fz * r; M[m + 11] = 0;
      M[m + 12] = list[o]; M[m + 13] = list[o + 1]; M[m + 14] = list[o + 2]; M[m + 15] = 1;
    }
    blobs[0].instanceMatrix.needsUpdate = blobs[1].instanceMatrix.needsUpdate = true;
    if (splash) splash.update(st.time);
  }

  function stats() {
    return {
      splats: { bounce: splats[0].count, speed: splats[1].count },
      blobs: { bounce: blobs[0].count, speed: blobs[1].count },
      total: splats[0].count + splats[1].count,
      cells: where.size,
      splashes: splash ? splash.emitted : 0,
      cap: CAP,
    };
  }

  function dispose() {
    scene.remove(...objects);
    blobGeometry.dispose();
    splatGeometry.dispose();
    mask.dispose();
    for (const mesh of [...blobs, ...splats]) { mesh.material.dispose(); mesh.dispose(); }
    splash?.dispose();
  }
  return { update, dispose, stats, meshes: { blobs, splats } };
}
