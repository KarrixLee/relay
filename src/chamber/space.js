import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { boxUV } from './index.js';

// Space beyond Breach's hull: everything seen through the breaches (docs/breach-assets-space.md).
// One sky draw carries the sourced nebula cubemap, the sun and a textured planet with its
// atmosphere; stars, the ship's own exterior, tumbling wreckage and venting ice are cheap
// extra draws. Nothing here sits inside the hull, and nothing adds a light.
// createSpace(scene, level, { renderer, low, load }) → { root, ready, update(state, frame, camera), dispose }

const DIR = 'assets/relay/breach/space/';
export const SPACE_ASSETS = {
  sky: ['px', 'nx', 'py', 'ny', 'pz', 'nz'].map((f) => `${DIR}nebula_${f}.jpg`),
  day: `${DIR}planet_day.jpg`,
  night: `${DIR}planet_night.jpg`,
  plates: 'assets/relay/materials/metalPlates004/metalplates004_', // shared with the chamber's trim
  pipes: 'assets/relay/models/modularPipes/modularPipes.glb',
  ducts: 'assets/relay/models/modularAirductRectangular01/modularAirductRectangular01.glb',
};
// The hull's outside faces: render geometry here stays out of this box (tests/chamber/space.test.js).
export const HULL = { min: [-10.5, -3, -20.5], max: [10.5, 10.5, 12.5] };
const SKY_R = 90, STAR_R = 85; // inside relay's camera far plane (100)
const PLANET = new THREE.Vector3(0.7, -0.63, -0.33).normalize(); // low east: fills the window's lower third and the pit
const PLANET_R = 0.85; // angular radius (rad): a low orbit, the limb sits on the window sill
const PLANET_TILT = 1.38; // rad between planet-centre-to-us and the light on its face, so a terminator shows
const SPIN = 0.004; // planet turn (rad/s)
const DEFAULT_SUN = new THREE.Vector3(-0.35, 0.9, 0.15).normalize();

const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const v3 = (a) => new THREE.Vector3(...a);

// --- sky: nebula cubemap, sun and planet in one pass, drawn after the opaque room (early-z) ---
const SKY_VERT = `varying vec3 vDir;
void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const SKY_FRAG = `uniform samplerCube uSky; uniform sampler2D uDay, uNight;
uniform vec3 uSun, uLight, uPlanet; uniform mat3 uFrame; uniform float uR, uGain;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 neb = textureCube(uSky, vec3(-d.x, d.y, d.z)).rgb;
  vec3 col = neb * neb * uGain * 2.2; // squared: deepens the gaps between the gas
  float s = max(dot(d, uSun), 0.0);
  col += vec3(1.0, 0.95, 0.86) * (smoothstep(0.99988, 0.99994, s) * 40.0 + pow(s, 5000.0) * 2.0 + pow(s, 300.0) * 0.06);
  // planet: unit sphere at distance 1/sin(R) along uPlanet
  float D = 1.0 / sin(uR);
  vec3 C = uPlanet * D;
  float b = dot(d, C), h = b * b - (D * D - 1.0);
  vec3 sky = vec3(0.28, 0.55, 1.0), dusk = vec3(1.0, 0.42, 0.16);
  if (h > 0.0 && b > 0.0) {
    vec3 n = normalize(d * (b - sqrt(h)) - C);
    vec3 l = uFrame * n;
    vec2 uv = vec2(atan(l.z, l.x) * 0.15915494 + 0.5, asin(clamp(l.y, -1.0, 1.0)) * 0.31830989 + 0.5);
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    dx.x -= floor(dx.x + 0.5); dy.x -= floor(dy.x + 0.5); // no mip seam where longitude wraps
    vec3 day = textureGrad(uDay, uv, dx, dy).rgb;
    float city = smoothstep(0.12, 0.55, textureGrad(uNight, uv, dx, dy).r);
    float mu = dot(n, uLight), view = max(dot(n, -d), 0.0);
    float lit = smoothstep(-0.06, 0.3, mu);
    float cloud = smoothstep(0.35, 0.8, min(day.r, day.b));
    float ocean = (1.0 - cloud) * smoothstep(0.02, 0.12, day.b - day.r);
    vec3 surf = pow(day, vec3(1.25)) * (0.03 + 1.2 * max(mu, 0.0)) * mix(dusk * 1.4, vec3(1.0), smoothstep(0.0, 0.14, mu));
    surf += ocean * pow(max(dot(reflect(-uLight, n), -d), 0.0), 40.0) * 0.8 * lit;
    surf += vec3(1.0, 0.7, 0.38) * city * (1.0 - cloud * 0.8) * (1.0 - smoothstep(-0.2, 0.04, mu)) * 1.4;
    float rim = pow(1.0 - view, 3.0);
    col = mix(surf, sky * (0.25 + 1.6 * lit), rim * 0.75 * smoothstep(-0.3, 0.2, mu));
  } else if (b > 0.0) {
    // atmosphere halo beyond the limb: thin, bright on the day side, orange along the terminator
    float alt = sqrt(max(D * D - b * b, 0.0)) - 1.0;
    float mu = dot(normalize(d * b - C), uLight);
    float glow = exp(-alt * 80.0) * smoothstep(-0.25, 0.2, mu);
    col += mix(dusk * 0.6, sky, smoothstep(-0.1, 0.15, mu)) * glow * 1.6 + sky * exp(-alt * 12.0) * 0.05 * smoothstep(-0.1, 0.4, mu);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const STAR_VERT = `attribute float aSize; attribute vec3 aColor; uniform float uPx; varying vec3 vColor;
void main() { vColor = aColor; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * uPx; }`;
const STAR_FRAG = `varying vec3 vColor;
void main() { float r = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vColor * (smoothstep(0.5, 0.0, r) + smoothstep(0.18, 0.0, r)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
// Ice and dust venting out of the breaches; motion is all in the vertex shader.
const VENT_VERT = `attribute vec3 aVel; attribute float aSeed; uniform float uTime, uView; varying float vA;
void main() {
  float life = 6.0 + aSeed * 6.0, age = fract(uTime / life + aSeed * 17.3);
  vec3 p = position + aVel * age * life;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uView * (0.03 + 0.07 * fract(aSeed * 91.7)) / max(-mv.z, 0.1), 1.0, 24.0);
  // fades with age and with distance, so far grains never pass for stars
  vA = smoothstep(0.0, 0.06, age) * (1.0 - age) * (0.55 + 0.45 * sin(uTime * (2.0 + aSeed * 6.0) + aSeed * 50.0)) * smoothstep(30.0, 8.0, -mv.z);
}`;
const VENT_FRAG = `varying float vA;
void main() { float r = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(0.75, 0.86, 1.0) * vA * smoothstep(0.5, 0.0, r) * 0.45, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
// Navigation and status lamps on the ship's exterior: blink in the shader.
const NAV_VERT = `attribute vec3 aColor; attribute vec2 aBlink; uniform float uTime, uView; varying vec3 vColor;
void main() {
  float on = aBlink.x <= 0.0 ? 1.0 : step(fract(uTime / aBlink.x + aBlink.y), 0.1);
  vColor = aColor * on;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = on * clamp(uView * 0.5 / max(-mv.z, 0.1), 2.0, 9.0);
}`;
const NAV_FRAG = `varying vec3 vColor;
void main() { float r = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vColor * (smoothstep(0.5, 0.0, r) * 0.6 + smoothstep(0.2, 0.0, r) * 2.0), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Backdrop that rides on whichever camera draws it (main or portal view): always at infinity.
const follow = (o) => {
  o.frustumCulled = false;
  o.onBeforeRender = (r, s, camera) => o.matrixWorld.setPosition(camera.matrixWorld.elements[12], camera.matrixWorld.elements[13], camera.matrixWorld.elements[14]);
  return o;
};

function starfield(low) {
  const rnd = rng(11), N = low ? 1800 : 4200, pos = [], col = [], size = [];
  const v = new THREE.Vector3(), cosR = Math.cos(PLANET_R + 0.03);
  while (size.length < N) {
    v.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
    const l = v.length();
    if (l > 1 || l < 0.1) continue;
    v.divideScalar(l);
    if (v.dot(PLANET) > cosR) continue; // the planet hides what is behind it
    const bright = rnd() < 0.025, k = bright ? 2 + rnd() * 3 : 0.2 + rnd() ** 4 * 1.4, t = rnd();
    pos.push(v.x * STAR_R, v.y * STAR_R, v.z * STAR_R);
    // spectral spread: a few warm, most white, some blue
    col.push(k * (t < 0.2 ? 1 : 0.8 + 0.1 * t), k * (t < 0.2 ? 0.8 : 0.9), k * (t < 0.2 ? 0.6 : 0.95 + 0.15 * t));
    size.push(bright ? 3 + rnd() * 2 : 1.1 + rnd() * 1.1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
  return g;
}

// --- the ship's exterior: torn skin around each breach, the snapped keel, an engine pod, a mast ---

// Jagged shard outline in (u, v): base [0, w] on v = 0, tip near v = len.
function shardShape(w, len, rnd) {
  const pts = [[0, 0], [w, 0]], n = 3 + Math.floor(rnd() * 3);
  for (let i = 1; i <= n; i++) {
    const f = i / (n + 1); // right side up to the tip, then back down the left
    pts.push([w * (1 - 0.5 * f) + (rnd() - 0.5) * 0.25 * w, len * f * (0.8 + 0.4 * rnd())]);
  }
  pts.push([w * (0.3 + 0.4 * rnd()), len]);
  for (let i = n; i >= 1; i--) pts.push([w * 0.5 * (i / (n + 1)) + (rnd() - 0.3) * 0.2 * w, len * (i / (n + 1)) * (0.7 + 0.5 * rnd())]);
  return new THREE.Shape(pts.map((p) => new THREE.Vector2(...p)));
}

// Torn skin along one edge of a breach: petals hinged on the edge, blown along `push` and
// peeled back `out` (away from the hole). start + edge * [0, length], all in world space.
function petalRow(out, start, edge, length, away, push, rnd, { min = 0.5, max = 2.2, thick = 0.07, skip = 0.15 } = {}) {
  const e = v3(edge).normalize(), o = v3(away), p = v3(push), m = new THREE.Matrix4(), hang = new THREE.Vector3(), z = new THREE.Vector3();
  for (let s = 0; s < length - 0.4;) {
    const w = Math.min(0.5 + rnd() * 1.6, length - s), len = min + rnd() ** 1.5 * (max - min), a = 0.3 + rnd() * 1.0;
    if (rnd() > skip) {
      hang.copy(p).multiplyScalar(Math.cos(a)).addScaledVector(o, Math.sin(a)).normalize();
      z.crossVectors(e, hang);
      const g = new THREE.ExtrudeGeometry(shardShape(w, len, rnd), { depth: thick, bevelEnabled: false, curveSegments: 1 });
      // droop further along the blast as it leaves the hinge (always away from the hull);
      // soot-black at the hinge, the hull's paint further out
      const pos = g.attributes.position, sign = z.dot(p) > 0 ? 1 : -1, col = [], paint = 0.12 + rnd() * 0.45;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i), k = Math.min(1, y / (0.6 * len)) ** 1.5;
        pos.setZ(i, pos.getZ(i) + sign * 0.1 * y * y * (0.5 + a));
        const c = 0.04 + (paint - 0.04) * k;
        col.push(c, c * 0.97, c * 0.93);
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      m.makeBasis(e, hang, z).setPosition(v3(start).addScaledVector(e, s).addScaledVector(p, 0.02));
      out.push(g.applyMatrix4(m));
    }
    s += w * (0.75 + rnd() * 0.2);
  }
}

// Square box truss from a to b: four chords, rungs and diagonals. `snap` frays the b end.
function truss(out, a, b, width, rnd, snap = false) {
  const A = v3(a), B = v3(b), axis = B.clone().sub(A), L = axis.length(), m = new THREE.Matrix4(), q = new THREE.Quaternion();
  axis.normalize();
  q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
  const place = (g) => out.push(g.applyMatrix4(m.compose(A, q, new THREE.Vector3(1, 1, 1))));
  const hw = width / 2, c = 0.16, corners = [[-hw, -hw], [hw, -hw], [hw, hw], [-hw, hw]];
  for (const [x, y] of corners) {
    const l = snap ? L - rnd() * width * 1.5 : L, g = new THREE.BoxGeometry(c, c, l).translate(x, y, l / 2);
    if (snap) g.translate(0, 0, -l).rotateX((rnd() - 0.5) * 0.25).rotateY((rnd() - 0.5) * 0.25).translate(0, 0, l); // bent at the break
    place(g);
  }
  const step = width * 1.2;
  for (let s = 0; s <= L - (snap ? width * 1.6 : 0); s += step) {
    for (let k = 0; k < 4; k++) {
      const [x0, y0] = corners[k], [x1, y1] = corners[(k + 1) % 4], len = Math.hypot(x1 - x0, y1 - y0);
      const rung = new THREE.BoxGeometry(len, c * 0.6, c * 0.6), ang = Math.atan2(y1 - y0, x1 - x0);
      place(rung.rotateZ(ang).translate((x0 + x1) / 2, (y0 + y1) / 2, s));
      if (s + step <= L - (snap ? width * 1.6 : 0)) {
        const dl = Math.hypot(len, step), diag = new THREE.BoxGeometry(c * 0.5, c * 0.5, dl);
        diag.rotateY(Math.atan2(len, step)).rotateZ(ang).translate((x0 + x1) / 2, (y0 + y1) / 2, s + step / 2);
        place(diag);
      }
    }
  }
}

// Plain-data layout of the exterior: [geometry] for the hull metal, windows and nav lamps.
export function shipParts(level, seed = 3) {
  const rnd = rng(seed), metal = [], windows = [], nav = [], solar = [];
  // torn skin: floor pit (blown down), ceiling tears (blown up), the east window (blown out)
  for (const b of level.breaches ?? []) {
    const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max;
    if (b.kind === 'floor') {
      const y = y0;
      petalRow(metal, [x0, y, z1], [1, 0, 0], x1 - x0, [0, 0, 1], [0, -1, 0], rnd, { max: 2.6 });
      petalRow(metal, [x1, y, z0], [-1, 0, 0], x1 - x0, [0, 0, -1], [0, -1, 0], rnd, { max: 2.6 });
      petalRow(metal, [x0, y, z0], [0, 0, 1], z1 - z0, [-1, 0, 0], [0, -1, 0], rnd, { max: 2.2 });
      petalRow(metal, [x1, y, z1], [0, 0, -1], z1 - z0, [1, 0, 0], [0, -1, 0], rnd, { max: 2.2 });
    } else if (b.kind === 'ceiling') {
      const y = y1;
      petalRow(metal, [x1, y, z1], [-1, 0, 0], x1 - x0, [0, 0, 1], [0, 1, 0], rnd, { max: 1.6, skip: 0.3 });
      petalRow(metal, [x0, y, z0], [1, 0, 0], x1 - x0, [0, 0, -1], [0, 1, 0], rnd, { max: 1.6, skip: 0.3 });
      petalRow(metal, [x0, y, z1], [0, 0, -1], z1 - z0, [-1, 0, 0], [0, 1, 0], rnd, { max: 1.6, skip: 0.3 });
      petalRow(metal, [x1, y, z0], [0, 0, 1], z1 - z0, [1, 0, 0], [0, 1, 0], rnd, { max: 1.6, skip: 0.3 });
    } else if (b.kind === 'window') {
      const x = x1;
      petalRow(metal, [x, y0, z0], [0, 0, 1], z1 - z0, [0, -1, 0], [1, 0, 0], rnd, { min: 0.3, max: 0.9, thick: 0.05 });
      petalRow(metal, [x, y1, z1], [0, 0, -1], z1 - z0, [0, 1, 0], [1, 0, 0], rnd, { min: 0.3, max: 0.9, thick: 0.05 });
      petalRow(metal, [x, y1, z0], [0, -1, 0], y1 - y0, [0, 0, -1], [1, 0, 0], rnd, { min: 0.3, max: 0.8, thick: 0.05 });
      petalRow(metal, [x, y0, z1], [0, 1, 0], y1 - y0, [0, 0, 1], [1, 0, 0], rnd, { min: 0.3, max: 0.8, thick: 0.05 });
    }
  }
  // ventral keel under the deck, snapped where the bomb went off; a cross member to the south
  truss(metal, [-3, -12, -60], [-3, -12, -15], 2.4, rnd, true);
  truss(metal, [-3, -12, 45], [-3, -12, -1], 2.4, rnd, true);
  truss(metal, [-40, -12, -32], [30, -12, -32], 1.8, rnd);
  nav.push([-3, -10.6, -16.5, 1, 0.15, 0.1, 1.3, 0], [-3, -10.6, 0.5, 1, 0.15, 0.1, 1.3, 0.5], [30.5, -12, -32, 1, 1, 1, 2.1, 0.2]);
  // a neighbouring station module out east, tied back to the ship by a long truss: the planet
  // fills the window behind it, so its silhouette gives the scale
  const pod = { x: 78, y: -2, z0: -46, z1: -10, r: 6.5 }, zc = (pod.z0 + pod.z1) / 2;
  metal.push(new THREE.CylinderGeometry(pod.r, pod.r, pod.z1 - pod.z0, 48, 1, true).rotateX(Math.PI / 2).translate(pod.x, pod.y, zc));
  for (const [z, s] of [[pod.z1, 1], [pod.z0, -1]]) metal.push(new THREE.SphereGeometry(pod.r, 48, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.45, 1).rotateX(s * Math.PI / 2).translate(pod.x, pod.y, z));
  for (let z = pod.z0 + 2; z < pod.z1; z += 4.5) metal.push(new THREE.CylinderGeometry(pod.r + 0.2, pod.r + 0.2, 0.5, 48).rotateX(Math.PI / 2).translate(pod.x, pod.y, z));
  for (let a = 0; a < 12; a++) metal.push(new THREE.BoxGeometry(0.3, 0.3, pod.z1 - pod.z0).translate(pod.x + Math.cos(a * 0.5236) * (pod.r + 0.1), pod.y + Math.sin(a * 0.5236) * (pod.r + 0.1), zc));
  metal.push(new THREE.CylinderGeometry(2.2, 2.2, 3, 24).rotateX(Math.PI / 2).translate(pod.x, pod.y, pod.z1 + 3.6)); // docking collar
  truss(metal, [10.6, pod.y - 0.5, -30], [pod.x - pod.r, pod.y - 0.5, -30], 2, rnd);
  // solar wings above and below on a mast, and a radiator fin
  metal.push(new THREE.BoxGeometry(0.6, 64, 0.6).translate(pod.x, pod.y, zc - 6));
  for (const s of [1, -1]) for (let k = 0; k < 3; k++) solar.push(new THREE.BoxGeometry(0.12, 9, 7).translate(pod.x, pod.y + s * (pod.r + 2.5 + k * 9.6 + 4.5), zc - 6));
  metal.push(new THREE.BoxGeometry(0.2, 4, 22).translate(pod.x + pod.r + 2.2, pod.y, zc + 4), new THREE.BoxGeometry(2, 0.4, 0.4).translate(pod.x + pod.r + 1, pod.y, zc + 4));
  // rows of lit ports along the module's inboard flank
  for (let z = pod.z0 + 3; z < pod.z1 - 2; z += 1.6) for (const a of [Math.PI * 0.94, Math.PI * 1.06]) {
    if (rnd() < 0.35) continue;
    windows.push(new THREE.PlaneGeometry(0.5, 0.35).rotateY(-Math.PI / 2).translate(pod.x + Math.cos(a) * (pod.r + 0.03), pod.y + Math.sin(a) * (pod.r + 0.03), z));
  }
  nav.push([pod.x - 0.5, pod.y + pod.r + 32, zc - 6, 1, 0.12, 0.06, 1.6, 0], [pod.x - 0.5, pod.y - pod.r - 32, zc - 6, 1, 0.12, 0.06, 1.6, 0.5],
    [pod.x - pod.r - 0.3, pod.y, pod.z1 + 5.2, 0.2, 1, 0.35, 0, 0], [pod.x - pod.r - 0.3, pod.y, pod.z0 - 2, 1, 1, 1, 2.3, 0.3]);
  // dorsal mast and radiator fin over the ceiling tears, with a beacon on top
  metal.push(new THREE.CylinderGeometry(0.35, 0.5, 22, 10).translate(-14, 21.5, -6));
  for (let y = 13; y < 32; y += 3) metal.push(new THREE.BoxGeometry(3, 0.12, 0.12).translate(-14, y, -6));
  metal.push(new THREE.BoxGeometry(0.25, 9, 26).translate(-18, 15, -10)); // radiator fin
  nav.push([-14, 32.8, -6, 1, 0.1, 0.05, 1.1, 0.7]);
  // skin of the ship around the breached module, stepping out east and west at deck level
  metal.push(new THREE.BoxGeometry(30, 1, 80).translate(-26, -3.6, -10), new THREE.BoxGeometry(21, 1, 30).translate(0, 11, -40));
  return { metal, windows, nav, solar };
}

// Bounding radius per unit scale of each wreckage kind (kit pieces are about 2 m long).
export const DEBRIS_PAD = { plate: 1.6, beam: 2.6, pipe: 1.2, duct: 1.4, bend: 1.4, bit: 0.4 };

// --- wreckage: instanced kit pieces and torn plate, each with a tumble and a slow drift ---
// → [{ kind, position:[x,y,z], scale, axis:[x,y,z], spin (rad/s), phase, drift:[x,y,z] }]
export function debrisPlacements(level, low = false, seed = 7) {
  const rnd = rng(seed), out = [];
  const blast = level.blast?.position ?? [0, -3, -7];
  const kinds = [['plate', 0.45], ['beam', 0.15], ['pipe', 0.15], ['duct', 0.1], ['bend', 0.05], ['bit', 0.1]];
  const pick = () => { let r = rnd(); for (const [k, w] of kinds) if ((r -= w) < 0) return k; return 'bit'; };
  const size = { plate: [0.8, 3], beam: [0.6, 1.3], pipe: [1, 1], duct: [1, 1], bend: [1, 1], bit: [0.15, 0.5] };
  const cloud = (n, centre, spread, away) => {
    for (let i = 0; i < n; i++) {
      const kind = pick(), [s0, s1] = size[kind], scale = s0 + rnd() * (s1 - s0);
      const p = centre.map((c, k) => c + (rnd() - 0.5) * 2 * spread[k]);
      const axis = v3([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]).normalize().toArray();
      const drift = away.map((a) => (a + (rnd() - 0.5) * 0.6) * (0.4 + rnd() * 0.8));
      out.push({ kind, position: p, scale, axis, spin: (0.04 + rnd() * 0.25) * (kind === 'bit' ? 3 : 1), phase: rnd() * 6.283, drift });
    }
  };
  const k = low ? 0.5 : 1;
  cloud(Math.round(26 * k), [blast[0], -9, blast[2]], [12, 4, 6], [0, -1, 0]); // just under the pit
  cloud(Math.round(34 * k), [blast[0], -20, blast[2] - 4], [20, 10, 16], [0, -1, 0]); // falling away below
  cloud(Math.round(18 * k), [26, 4, -14], [12, 9, 12], [1, 0, 0]); // past the window
  cloud(Math.round(20 * k), [-2, 24, -4], [14, 10, 12], [0, 1, 0]); // over the ceiling tears
  // keep every piece clear of the hull, with room for its tumble
  return out.filter((d) => {
    const r = DEBRIS_PAD[d.kind] * d.scale + 1.2; // + drift amplitude
    return d.position.some((c, i) => c < HULL.min[i] - r || c > HULL.max[i] + r);
  });
}

function plateGeometry(rnd) {
  // unit torn plate (about 1 m), curled and crumpled, with box UVs at that scale
  const pts = [];
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2, r = 0.5 * (0.55 + 0.45 * rnd()) * (i % 2 ? 1 : 0.75);
    pts.push(new THREE.Vector2(Math.cos(a) * r * 1.2, Math.sin(a) * r));
  }
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: 0.035, bevelEnabled: false, curveSegments: 1 });
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + 0.35 * p.getX(i) ** 2 + 0.06 * Math.sin(p.getY(i) * 9 + p.getX(i) * 5));
  g.computeVertexNormals();
  return boxUV(g, 1);
}

function beamGeometry() {
  // 4 m I-beam, bent and twisted by the blast
  const s = new THREE.Shape([[-0.15, -0.2], [0.15, -0.2], [0.15, -0.17], [0.02, -0.17], [0.02, 0.17], [0.15, 0.17], [0.15, 0.2], [-0.15, 0.2], [-0.15, 0.17], [-0.02, 0.17], [-0.02, -0.17], [-0.15, -0.17]].map((p) => new THREE.Vector2(...p)));
  const g = new THREE.ExtrudeGeometry(s, { depth: 4, steps: 8, bevelEnabled: false, curveSegments: 1 }).translate(0, 0, -2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i), t = z * 0.2, x = p.getX(i), y = p.getY(i);
    p.setXYZ(i, x * Math.cos(t) - y * Math.sin(t) + 0.25 * Math.max(0, z) ** 2, x * Math.sin(t) + y * Math.cos(t), z);
  }
  g.computeVertexNormals();
  return boxUV(g, 1);
}

// wreckage finishes (linear multipliers): soot, bare steel, hull paint, primer, half-burnt
const TINTS = [[0.07, 0.065, 0.06], [0.07, 0.065, 0.06], [0.4, 0.41, 0.43], [0.85, 0.86, 0.88], [0.85, 0.86, 0.88], [0.55, 0.3, 0.17], [0.22, 0.2, 0.19]];
const BIT = () => new THREE.IcosahedronGeometry(0.5, 0).scale(1, 0.25, 0.7);

/**
 * createSpace(scene, level, opts) adds the view beyond the hull to `scene`.
 * opts.low: fewer stars, vapour and wreckage. opts.load = false skips every download (tests).
 */
export function createSpace(scene, level, { renderer, low = false, load = true } = {}) {
  const root = new THREE.Group();
  root.name = 'space';
  scene.add(root);
  const disposables = [];
  const keep = (...xs) => (disposables.push(...xs), xs[0]);

  // the sun comes from the chamber's directional light, so the disc lines up with the shafts
  const sunLight = scene.getObjectByName('light.sun');
  const sun = sunLight ? sunLight.position.clone().sub(sunLight.target.position).normalize() : DEFAULT_SUN.clone();
  // light on the planet: the sun's side, swung round so the visible face has a terminator
  const face = PLANET.clone().negate(), perp = sun.clone().addScaledVector(face, -sun.dot(face)).normalize();
  const planetLight = face.multiplyScalar(Math.cos(PLANET_TILT)).addScaledVector(perp, Math.sin(PLANET_TILT)).normalize();
  // planet frame: world → (equator x/z, pole y), spun about the pole in update
  const pole = new THREE.Vector3(0.3, 1, -0.25).normalize(), east = new THREE.Vector3(1, 0, 0).cross(pole).normalize();
  const toPlanet = new THREE.Matrix4().makeBasis(pole.clone().cross(east), pole, east).transpose(), spinM = new THREE.Matrix4();

  const skyMat = keep(new THREE.ShaderMaterial({
    name: 'space.sky', vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false,
    uniforms: {
      uSky: { value: null }, uDay: { value: null }, uNight: { value: null }, uGain: { value: 0.9 },
      uSun: { value: sun }, uLight: { value: planetLight }, uPlanet: { value: PLANET }, uR: { value: PLANET_R }, uFrame: { value: new THREE.Matrix3() },
    },
  }));
  const sky = follow(new THREE.Mesh(keep(new THREE.SphereGeometry(SKY_R, 48, 24)), skyMat));
  sky.name = 'space.sky';
  sky.renderOrder = 900; // after the opaque room, so the walls reject most of its pixels
  const px = { value: 1 }, view = { value: 500 }, time = { value: 0 }; // view: pixels per metre at 1 m
  const stars = follow(new THREE.Points(keep(starfield(low)), keep(new THREE.ShaderMaterial({
    name: 'space.stars', vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, uniforms: { uPx: px },
    blending: THREE.AdditiveBlending, depthWrite: false,
  }))));
  stars.name = 'space.stars';
  stars.renderOrder = 901;
  root.add(sky, stars);

  // ship exterior: one draw each for metal, lit ports, solar cells and lamps
  const metalMat = keep(new THREE.MeshStandardMaterial({ name: 'space.debris', color: 0xffffff, roughness: 0.7, metalness: 0.25, envMapIntensity: 0.3, side: THREE.DoubleSide }));
  const parts = shipParts(level);
  const merge = (list) => mergeGeometries(list.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'color'].includes(k)) n.deleteAttribute(k);
    if (!n.attributes.color) n.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n.attributes.position.count * 3).fill(0.8), 3));
    return n;
  }));
  const hullMat = keep(metalMat.clone());
  hullMat.name = 'space.hull';
  hullMat.vertexColors = true;
  const hull = new THREE.Mesh(keep(boxUV(merge(parts.metal), 3)), hullMat);
  hull.name = 'space.hull';
  const glowMat = keep(new THREE.MeshBasicMaterial({ name: 'space.ports', color: 0xffd9a0, side: THREE.DoubleSide }));
  const ports = new THREE.Mesh(keep(merge(parts.windows)), glowMat);
  ports.name = 'space.ports';
  // solar cells: a tiny generated grid texture, glossy dark blue
  const cells = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < 32 * 32; i++) {
    const x = i % 32, y = (i / 32) | 0, line = x % 16 === 0 || y % 8 === 0;
    cells.set(line ? [150, 155, 165, 255] : [28, 40, 82, 255], i * 4);
  }
  const cellTex = keep(new THREE.DataTexture(cells, 32, 32));
  cellTex.wrapS = cellTex.wrapT = THREE.RepeatWrapping;
  cellTex.colorSpace = THREE.SRGBColorSpace;
  cellTex.magFilter = THREE.LinearFilter;
  cellTex.generateMipmaps = true;
  cellTex.minFilter = THREE.LinearMipmapLinearFilter;
  cellTex.needsUpdate = true;
  const solar = new THREE.Mesh(keep(boxUV(merge(parts.solar), 2)), keep(new THREE.MeshStandardMaterial({ name: 'space.solar', map: cellTex, roughness: 0.35, metalness: 0.5, envMapIntensity: 0.6 })));
  solar.name = 'space.solar';
  root.add(solar);
  const navGeo = keep(new THREE.BufferGeometry());
  navGeo.setAttribute('position', new THREE.Float32BufferAttribute(parts.nav.flatMap((n) => n.slice(0, 3)), 3));
  navGeo.setAttribute('aColor', new THREE.Float32BufferAttribute(parts.nav.flatMap((n) => n.slice(3, 6).map((c) => c * 3)), 3));
  navGeo.setAttribute('aBlink', new THREE.Float32BufferAttribute(parts.nav.flatMap((n) => n.slice(6, 8)), 2));
  const nav = new THREE.Points(navGeo, keep(new THREE.ShaderMaterial({
    name: 'space.nav', vertexShader: NAV_VERT, fragmentShader: NAV_FRAG, uniforms: { uTime: time, uView: view },
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
  })));
  nav.name = 'space.nav';
  root.add(hull, ports, nav);

  // venting ice: born on each breach's outside face, carried outward
  const vent = [], vel = [], seed = [], vr = rng(23), V = low ? 220 : 650;
  const breaches = level.breaches ?? [];
  const share = { floor: 0.55, ceiling: 0.13, window: 0.06 };
  for (const b of breaches) {
    const n = Math.round(V * (share[b.kind] ?? 0.1));
    for (let i = 0; i < n; i++) {
      const p = b.min.map((lo, k) => lo + vr() * (b.max[k] - lo));
      const dir = b.kind === 'floor' ? [0, -1, 0] : b.kind === 'ceiling' ? [0, 1, 0] : [1, 0, 0];
      const axis = dir.findIndex((c) => c !== 0);
      p[axis] = dir[axis] > 0 ? b.max[axis] + 0.05 : b.min[axis] - 0.05;
      const speed = 0.6 + vr() * 1.8;
      vent.push(...p);
      vel.push(...dir.map((c) => (c + (vr() - 0.5) * 0.5) * speed));
      seed.push(vr());
    }
  }
  const ventGeo = keep(new THREE.BufferGeometry());
  ventGeo.setAttribute('position', new THREE.Float32BufferAttribute(vent, 3));
  ventGeo.setAttribute('aVel', new THREE.Float32BufferAttribute(vel, 3));
  ventGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  ventGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 4, -4), 60);
  const vapour = new THREE.Points(ventGeo, keep(new THREE.ShaderMaterial({
    name: 'space.vapour', vertexShader: VENT_VERT, fragmentShader: VENT_FRAG, uniforms: { uTime: time, uView: view },
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
  })));
  vapour.name = 'space.vapour';
  root.add(vapour);

  // wreckage: one InstancedMesh per (kind, sub-mesh); matrices rebuilt each frame from data
  const placements = debrisPlacements(level, low);
  const sets = []; // { mesh, items, local }
  const rd = rng(31);
  const addSet = (kind, geometry, material, local = null) => {
    const items = placements.filter((p) => p.kind === kind);
    if (!items.length) return;
    const mesh = new THREE.InstancedMesh(geometry, material, items.length);
    mesh.name = `space.debris.${kind}`;
    items.forEach((d, i) => {
      if (!d.base) { // shared by every sub-mesh of the piece
        d.base = new THREE.Quaternion().setFromAxisAngle(v3([rd() - 0.5, rd() - 0.5, rd() - 0.5]).normalize(), rd() * 6.283);
        d.axisV = v3(d.axis);
        d.pos = v3(d.position);
        d.driftV = v3(d.drift);
        d.scaleV = new THREE.Vector3(d.scale, d.scale, d.scale);
        d.tint = new THREE.Color(...TINTS[Math.floor(rd() * TINTS.length)]);
      }
      mesh.setColorAt(i, d.tint);
    });
    sets.push({ mesh, items, local });
    root.add(mesh);
  };
  addSet('plate', keep(plateGeometry(rng(5))), metalMat);
  addSet('beam', keep(beamGeometry()), metalMat);
  addSet('bit', keep(boxUV(BIT(), 0.5)), metalMat);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3();
  const place = (t) => {
    for (const { mesh, items, local } of sets) {
      for (let i = 0; i < items.length; i++) {
        const d = items[i];
        q.setFromAxisAngle(d.axisV, d.spin * t + d.phase).multiply(d.base);
        p.copy(d.pos).addScaledVector(d.driftV, Math.sin(t * 0.05 + d.phase));
        m4.compose(p, q, d.scaleV);
        if (local) m4.multiply(local);
        mesh.setMatrixAt(i, m4);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (!mesh.boundingSphere) { mesh.computeBoundingSphere(); mesh.boundingSphere.radius += 4; }
    }
  };
  place(0);

  // downloads: nebula, planet maps, plate texture for the hull, and the pipe and duct kits
  let ready = Promise.resolve();
  if (load) {
    const tex = new THREE.TextureLoader();
    const map = (url, srgb, repeat) => tex.loadAsync(url).then((t) => {
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      if (renderer) t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      return keep(t);
    });
    const kits = new GLTFLoader();
    const kitPieces = (url, pieces) => kits.loadAsync(url).then((gltf) => {
      for (const [kind, node] of pieces) {
        const src = gltf.scene.getObjectByName(node);
        if (!src) continue;
        src.position.set(0, 0, 0);
        src.updateMatrixWorld(true);
        const inv = new THREE.Matrix4().copy(src.matrixWorld).invert(), centre = new THREE.Box3().setFromObject(src).getCenter(new THREE.Vector3()).applyMatrix4(inv);
        src.traverse((o) => {
          if (!o.isMesh) return;
          // pivot at the piece's middle so it tumbles about its own centre
          addSet(kind, o.geometry, o.material, new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z).multiply(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)));
          for (const m of [o.material].flat()) keep(m, ...['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'].map((k) => m[k]).filter(Boolean));
          keep(o.geometry);
        });
      }
    });
    ready = Promise.all([
      new THREE.CubeTextureLoader().loadAsync(SPACE_ASSETS.sky).then((t) => { t.colorSpace = THREE.SRGBColorSpace; skyMat.uniforms.uSky.value = keep(t); }),
      map(SPACE_ASSETS.day, true).then((t) => { skyMat.uniforms.uDay.value = t; }),
      map(SPACE_ASSETS.night, true).then((t) => { skyMat.uniforms.uNight.value = t; }),
      map(`${SPACE_ASSETS.plates}baseColor.jpg`, true, true).then((t) => { for (const m of [metalMat, hullMat]) { m.map = t; m.needsUpdate = true; } }),
      map(`${SPACE_ASSETS.plates}normal.jpg`, false, true).then((t) => { for (const m of [metalMat, hullMat]) { m.normalMap = t; m.needsUpdate = true; } }),
      map(`${SPACE_ASSETS.plates}roughness.jpg`, false, true).then((t) => { for (const m of [metalMat, hullMat]) { m.roughnessMap = t; m.needsUpdate = true; } }),
      kitPieces(SPACE_ASSETS.pipes, [['pipe', 'pipe_200cm_metal']]),
      kitPieces(SPACE_ASSETS.ducts, [['duct', 'modular_airduct_rectangular_01_single_01'], ['bend', 'modular_airduct_rectangular_01_bend_01']]),
    ]).then(() => place(0));
  }

  return {
    root,
    ready,
    update(state, info, camera) {
      const t = info?.time ?? 0;
      time.value = t;
      if (renderer) px.value = renderer.getPixelRatio();
      if (renderer && camera) view.value = renderer.domElement.height * 0.5 * camera.projectionMatrix.elements[5];
      skyMat.uniforms.uFrame.value.setFromMatrix4(spinM.makeRotationY(-t * SPIN).multiply(toPlanet));
      place(t);
    },
    dispose() {
      scene.remove(root);
      for (const { mesh } of sets) mesh.dispose();
      for (const d of disposables) d.dispose?.();
    },
  };
}
