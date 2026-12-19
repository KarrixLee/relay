import * as THREE from 'three';

// Smashed cover glass for a broken level board: one seeded crack layout drives both the 3D shard
// mesh (shards at slightly different angles, a few missing, one sprung out) and a damage map the
// face shader reads (R crack seams + powder, G shard id, B ink bleed / cavity where glass is gone).
// Face coordinates are metres from the film's top-left, y down (the same as signage LAYOUT).

const RINGS = [0.03, 0.07, 0.13, 0.21, 0.32, 0.47, 0.68];
const FAR = 4;

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// Convex polygon clipped to the rectangle [0,w] x [0,h] (Sutherland-Hodgman).
function clipRect(pts, w, h) {
  const edges = [[0, 1, 0], [0, -1, w], [1, 1, 0], [1, -1, h]]; // axis, sign, offset: keep sign*p[axis] + offset >= 0
  for (const [ax, s, o] of edges) {
    const out = [], f = (p) => s * p[ax] + o;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], fa = f(a), fb = f(b);
      if (fa >= 0) out.push(a);
      if ((fa >= 0) !== (fb >= 0)) { const t = fa / (fa - fb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    pts = out;
    if (pts.length < 3) return pts;
  }
  return pts;
}

const area = (pts) => { let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };

/**
 * shatterLayout({ hit, w, h, seed }) → { hit, shards: [{ pts, ring, id, missing, lift }], radials, chords }
 * Radial cracks fan from the impact; ring cracks join neighbouring radials as short chords at
 * staggered radii, cutting the glass into wedge shards. Pure data: no DOM, no three.
 */
export function shatterLayout({ hit = [1.38, 2.0], w, h, seed = 0x0b40c } = {}) {
  const rnd = rng(seed), K = 15, th = [];
  for (let k = 0; k < K; k++) th.push(((k + (rnd() - 0.5) * 0.7) / K) * Math.PI * 2 + 0.4);
  th.push(th[0] + Math.PI * 2);
  // radius at which ring j meets radial k, from either side (staggered, monotonic)
  const rad = (k) => {
    const r = [];
    for (let j = 0; j < RINGS.length; j++) r.push(Math.max(RINGS[j] * (0.72 + 0.56 * rnd()), (r[j - 1] ?? 0) + 0.025));
    r.push(FAR);
    return r;
  };
  const P = (k, r) => [hit[0] + Math.cos(th[k]) * r, hit[1] + Math.sin(th[k]) * r];
  const shards = [], chords = [], radials = [];
  for (let k = 0; k < K; k++) {
    radials.push([P(k, RINGS[0] * 0.6), P(k, FAR)]);
    const a = rad(k), b = rad(k);
    for (let j = 0; j < a.length - 1; j++) {
      if (j < RINGS.length) chords.push([P(k, a[j]), P(k + 1, b[j])]);
      const pts = clipRect([P(k, a[j]), P(k + 1, b[j]), P(k + 1, b[j + 1]), P(k, a[j + 1])], w, h);
      if (pts.length < 3 || Math.abs(area(pts)) < 2e-4) continue;
      const roll = rnd();
      const missing = roll < [0.8, 0.55, 0.3, 0.12, 0.04, 0, 0, 0][j];
      const lift = !missing && (j === 2 || j === 3) && roll > 0.86;
      shards.push({ pts, ring: j, id: 0.08 + 0.92 * rnd(), missing, lift });
    }
  }
  return { hit, shards, radials, chords };
}

/**
 * drawDamage(layout, w, h, px) → canvas (browser only). R: crack seams, chips and powder;
 * G: shard id (0 = no glass); B: LCD ink bleed, 1 = cavity (glass and panel gone).
 */
export function drawDamage({ hit, shards, radials, chords }, w, h, px = 768 / w, seed = 0x51ab) {
  const rnd = rng(seed), W = Math.round(w * px), H = Math.round(h * px);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const m = (p) => [p[0] * px, p[1] * px], hx = hit[0] * px, hy = hit[1] * px;
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
  const poly = (pts) => { c.beginPath(); pts.forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](...m(p))); c.closePath(); c.fill(); };
  for (const s of shards) { c.fillStyle = s.missing ? 'rgb(0,0,255)' : `rgb(0,${Math.round(s.id * 255)},0)`; poly(s.pts); }
  c.globalCompositeOperation = 'lighter';
  // ink bleeding out of the crushed panel round the impact
  for (let i = 0; i < 9; i++) {
    const a = rnd() * 6.283, d = (0.03 + 0.2 * rnd()) * px, r = (0.05 + 0.1 * rnd()) * px, x = hx + Math.cos(a) * d, y = hy + Math.sin(a) * d * 0.8;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(0,0,150,0.9)'); g.addColorStop(0.6, 'rgba(0,0,90,0.5)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  // chipped crack seams: jittered runs of varying width, thicker near the impact
  c.lineCap = 'round';
  const crack = (a, b, w0, chip) => {
    const [x0, y0] = m(a), [x1, y1] = m(b), len = Math.hypot(x1 - x0, y1 - y0);
    if (!len) return;
    const n = Math.max(1, Math.round(len / 5)), nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
    let px0 = x0, py0 = y0;
    for (let i = 1; i <= n; i++) {
      const t = i / n, j = i < n ? (rnd() - 0.5) * 1.4 : 0, qx = x0 + (x1 - x0) * t + nx * j, qy = y0 + (y1 - y0) * t + ny * j;
      const near = Math.max(0, 1 - Math.hypot(qx - hx, qy - hy) / (0.9 * px));
      const lw = w0 * (0.6 + 0.8 * rnd()) * (0.45 + 1.1 * near);
      c.strokeStyle = 'rgba(255,0,0,0.12)'; c.lineWidth = lw * 2.4; c.beginPath(); c.moveTo(px0, py0); c.lineTo(qx, qy); c.stroke(); // stress haze
      c.strokeStyle = 'rgb(255,0,0)'; c.lineWidth = lw; c.beginPath(); c.moveTo(px0, py0); c.lineTo(qx, qy); c.stroke();
      if (rnd() < chip * near) { // a conchoidal chip off the seam
        const s = (1.5 + 3.5 * rnd()) * (rnd() < 0.5 ? -1 : 1);
        c.fillStyle = 'rgba(255,0,0,0.75)'; c.beginPath(); c.moveTo(px0, py0); c.lineTo(qx, qy); c.lineTo((px0 + qx) / 2 + nx * s, (py0 + qy) / 2 + ny * s); c.closePath(); c.fill();
      }
      px0 = qx; py0 = qy;
    }
  };
  for (const [a, b] of radials) crack(a, b, 2.4, 0.5);
  for (const [a, b] of chords) crack(a, b, 2.0, 0.4);
  // short spur cracks off the radials
  for (let i = 0; i < 26; i++) {
    const [a, b] = radials[Math.floor(rnd() * radials.length)], t = 0.004 + 0.12 * rnd();
    const s = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], ang = Math.atan2(b[1] - a[1], b[0] - a[0]) + (rnd() < 0.5 ? -1 : 1) * (0.5 + 0.6 * rnd()), l = 0.03 + 0.12 * rnd();
    crack(s, [s[0] + Math.cos(ang) * l, s[1] + Math.sin(ang) * l], 1.3, 0.2);
  }
  // crushed white powder at the strike
  c.fillStyle = 'rgba(255,0,0,0.9)'; c.beginPath(); c.arc(hx, hy, 0.032 * px, 0, 6.283); c.fill();
  for (let i = 0; i < 420; i++) {
    const a = rnd() * 6.283, d = Math.pow(rnd(), 1.8) * 0.09 * px;
    c.fillStyle = `rgba(255,0,0,${0.3 + 0.6 * rnd()})`; c.fillRect(hx + Math.cos(a) * d, hy + Math.sin(a) * d, 1 + 2 * rnd(), 1 + 2 * rnd());
  }
  // and a hole punched through it
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = 'rgb(0,0,255)'; c.beginPath();
  for (let i = 0; i < 9; i++) { const a = (i / 9) * 6.283, r = (0.01 + 0.01 * rnd()) * px; c[i ? 'lineTo' : 'moveTo'](hx + Math.cos(a) * r, hy + Math.sin(a) * r); }
  c.closePath(); c.fill();
  return cv;
}

// Thin glass prism: pts (2D, convex) mapped through toWorld(x, y) → Vector3, extruded by -n * thick.
function prism(pos, top, n, thick) {
  const bot = top.map((v) => v.clone().addScaledVector(n, -thick));
  for (let i = 1; i < top.length - 1; i++) pos.push(top[0], top[i], top[i + 1]);
  for (let i = 0; i < top.length; i++) {
    const j = (i + 1) % top.length;
    pos.push(top[i], bot[i], bot[j], top[i], bot[j], top[j]);
  }
}

/**
 * shardGeometry(layout, { toPlane, z, thick }) → non-indexed BufferGeometry.
 * toPlane(fx, fy) maps face metres to the board's wall plane (x along, y up); the shards sit at z
 * (wall plane +z out), tilted more the nearer they are to the impact; missing shards are left out.
 */
export function shardGeometry({ hit, shards }, { toPlane, z, thick = 0.003, seed = 0x5a4d } = {}) {
  const rnd = rng(seed), pos = [], Z = new THREE.Vector3(0, 0, 1), q = new THREE.Quaternion(), axis = new THREE.Vector3();
  for (const s of shards) {
    if (s.missing) continue;
    // shrink toward the centroid so the seam between shards stays open
    const cx = s.pts.reduce((a, p) => a + p[0], 0) / s.pts.length, cy = s.pts.reduce((a, p) => a + p[1], 0) / s.pts.length;
    const pts = s.pts.map(([x, y]) => { const d = Math.hypot(cx - x, cy - y) || 1, k = Math.min(0.0016, d * 0.2) / d; return [x + (cx - x) * k, y + (cy - y) * k]; });
    let top = pts.map(([x, y]) => { const [px, py] = toPlane(x, y); return new THREE.Vector3(px, py, z); });
    if (area(top.map((v) => [v.x, v.y])) < 0) top.reverse();
    const [ccx, ccy] = toPlane(cx, cy), c = new THREE.Vector3(ccx, ccy, z);
    const near = Math.max(0, 1 - Math.hypot(cx - hit[0], cy - hit[1]) / 0.75);
    if (s.lift) { // sprung out on its outer edge
      const a = new THREE.Vector3(...toPlane(...pts[2]), z), b = new THREE.Vector3(...toPlane(...pts[3]), z); // the outer chord
      axis.subVectors(b, a).normalize();
      q.setFromAxisAngle(axis, 0.42);
      const t = c.clone().sub(a).applyQuaternion(q);
      if (t.z < c.z - a.z) q.setFromAxisAngle(axis, -0.42);
      top = top.map((v) => v.sub(a).applyQuaternion(q).add(a));
    } else {
      const ang = rnd() * 6.283;
      axis.set(Math.cos(ang), Math.sin(ang), 0);
      const reach = Math.max(...top.map((v) => v.distanceTo(c))); // big shards stay under the bezel lip
      q.setFromAxisAngle(axis, Math.min((0.04 + 0.14 * rnd()) * (0.25 + near), 0.0035 / reach));
      top = top.map((v) => v.sub(c).applyQuaternion(q).add(c));
    }
    const n = Z.clone().applyQuaternion(q), lo = Math.min(...top.map((v) => v.z)) - thick;
    if (lo < z - thick) for (const v of top) v.z += z - thick - lo; // never sink into the face
    prism(pos, top, n, thick);
  }
  return toGeometry(pos);
}

/** Fallen glass: count small flat shards scattered by toFloor(u, v) → Vector3 (u, v in 0..1). */
export function debrisGeometry(toFloor, count = 16, seed = 0xd3b) {
  const rnd = rng(seed), pos = [], q = new THREE.Quaternion(), e = new THREE.Euler();
  const n0 = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < count; i++) {
    const c = toFloor(rnd(), rnd()), s = 0.012 + 0.04 * Math.pow(rnd(), 2), k = 3 + Math.floor(rnd() * 2), a0 = rnd() * 6.283;
    e.set((rnd() - 0.5) * 0.25, 0, (rnd() - 0.5) * 0.25);
    q.setFromEuler(e);
    const top = [];
    for (let j = 0; j < k; j++) { const a = a0 + (j / k) * 6.283 + (rnd() - 0.5) * 0.9, r = s * (0.5 + rnd()); top.push(new THREE.Vector3(Math.cos(a) * r, 0, -Math.sin(a) * r).applyQuaternion(q).add(c)); }
    const lift = c.y + 0.004 - Math.min(...top.map((v) => v.y)); // resting on the floor, never through it
    top.forEach((v) => { v.y += lift; });
    prism(pos, top, n0.clone().applyQuaternion(q), 0.003);
  }
  return toGeometry(pos);
}

function toGeometry(pos) {
  const a = new Float32Array(pos.length * 3);
  pos.forEach((v, i) => v.toArray(a, i * 3));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(a, 3));
  g.computeVertexNormals();
  return g;
}
