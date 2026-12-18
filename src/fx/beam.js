import * as THREE from 'three';
import { additive, createRibbons, createSparkPool, glowTexture, rand } from './common.js';

// Beam render: reads snapshot.beams / lit / contact, owns no rules.
// - Beam: one InstancedMesh (8 segments max). Each instance is a camera-facing capsule built in
//   the vertex shader per view, so portal views see it correctly: a thin near-white core in a
//   tight red glow, with a faint shimmer scrolling toward the far end. Deliberately plain.
// - Glows: one InstancedMesh of soft quads for emitter lenses, impact hot spots, portal flares,
//   receiver rings and the contact glow.
// - Impacts: sparks and embers from a common.js pool, plus a scorch mark that chars while the beam
//   holds and cools after it leaves (skipped on low).
// - Dust motes drift round the beam and catch its light (skipped on low).
// - One PointLight, always in the scene, at the main impact (skipped on low); while the player is
//   in the beam it jumps to the contact point and flickers with the arcs.
// - Contact arcs: jagged, forking bolts crawling over the body and the floor from where the beam
//   crosses it. Re-shaped on crackle ticks; more, brighter and longer as contact rises.
// Nothing is added for a level without emitters. Nothing allocates per frame.
const MAX = 8, MOTES = 110, SCORCH = 8, HALF_WIDTH = 0.1, ARC_PTS = 10, ARC_SEGS = 400;
export const BEAM_COLOR = 0xff2a16; // warm red: apart from teal/amber links and orange speed paint

class Float1 { constructor(value) { this.value = value; } } // see common.js: avoids boxing
const f1 = value => new Float1(value);

function shaderMaterial(uniforms, vertexShader, fragmentShader, extra = {}) {
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false, ...extra,
  });
  material.clipping = true; // honour the portal pass's clipping plane
  return material;
}

const BEAM_VERTEX = /* glsl */`
  uniform float uWidth;
  attribute vec4 aSeg; // chain distance at the start (m), unused, intensity, unused
  varying vec3 vQuad;  // across (m), along (m), segment length (m)
  varying vec3 vInfo;  // chain distance at the start, intensity, distance to the eye
  #include <clipping_planes_pars_vertex>
  void main() {
    // instanceMatrix carries the start in column 3 and (end - start) in column 1.
    vec3 a = (modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
    vec3 b = (modelViewMatrix * vec4(instanceMatrix[3].xyz + instanceMatrix[1].xyz, 1.0)).xyz;
    vec3 axis = b - a;
    float len = length(axis);
    vec3 dir = len > 1e-5 ? axis / len : vec3(0.0, 1.0, 0.0);
    float along = mix(-uWidth, len + uWidth, position.y + 0.5);
    vec3 c = a + dir * clamp(along, 0.0, len);
    // Each row faces the eye on its own, so a long beam stays broadside right up to the camera.
    vec3 side = cross(dir, c);
    float sl = length(side);
    side = sl > 1e-6 ? side / sl : vec3(1.0, 0.0, 0.0);
    float across = position.x * 2.0 * uWidth;
    vec4 mvPosition = vec4(a + dir * along + side * across, 1.0);
    vQuad = vec3(across, along, len);
    vInfo = vec3(aSeg.x, aSeg.z, length(c));
    #include <clipping_planes_vertex>
    gl_Position = projectionMatrix * mvPosition;
  }`;
const BEAM_FRAGMENT = /* glsl */`
  uniform float uTime, uWidth;
  uniform vec3 uCore, uGlow;
  varying vec3 vQuad;
  varying vec3 vInfo;
  #include <clipping_planes_pars_fragment>
  float hash1(float n) { return fract(sin(n) * 43758.5453123); }
  float noise1(float x) {
    float i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(hash1(i), hash1(i + 1.0), f);
  }
  void main() {
    #include <clipping_planes_fragment>
    float len = vQuad.z, along = vQuad.y, dist = vInfo.z;
    float d = length(vec2(vQuad.x, along - clamp(along, 0.0, len))); // capsule distance
    float chain = vInfo.x + along;
    // Faint shimmer (about 8%) scrolling toward the far end; flicker is barely there.
    float flow = 0.6 * noise1(chain * 1.7 - uTime * 3.5) + 0.4 * noise1(chain * 4.3 - uTime * 7.0);
    // Uneven haze: the glow only shows where the air scatters it, and that drifts slowly.
    float haze = 0.35 + 0.65 * (0.6 * noise1(chain * 0.45 + uTime * 0.12) + 0.4 * noise1(chain * 1.3 - uTime * 0.2));
    float flick = 0.985 + 0.015 * sin(uTime * 47.0 + vInfo.x * 3.0);
    // Widen the core with distance so it never falls below a pixel and shimmers.
    float coreR = max(0.006, dist * 0.0009);
    float core = exp(-(d * d) / (coreR * coreR));
    float glow = (exp(-d * d / 0.0005) * 0.5 + exp(-d / 0.03) * 0.12) * smoothstep(uWidth, uWidth * 0.5, d);
    vec3 col = uCore * core * (0.96 + 0.08 * flow) + uGlow * glow * haze * (0.92 + 0.16 * flow);
    gl_FragColor = vec4(col * flick * vInfo.y * smoothstep(0.08, 0.5, dist), 1.0);
    #include <colorspace_fragment>
  }`;

// Soft quads. kind 0 glow, 1 six-ray flare, 2 receiver rings (oriented by the instance basis).
const GLOW_VERTEX = /* glsl */`
  attribute vec4 aShape; // kind, charge, seed, unused
  varying vec3 vColor;
  varying vec2 vUv;
  varying vec4 vShape;
  #include <clipping_planes_pars_vertex>
  void main() {
    vUv = uv;
    vShape = aShape;
    vec4 mvPosition;
    if (aShape.x > 1.5) mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    else {
      mvPosition = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0);
      mvPosition.xy += position.xy * length(instanceMatrix[0].xyz);
    }
    #include <clipping_planes_vertex>
    gl_Position = projectionMatrix * mvPosition;
    vColor = instanceColor * smoothstep(0.08, 0.4, -mvPosition.z);
  }`;
const GLOW_FRAGMENT = /* glsl */`
  uniform float uTime;
  varying vec3 vColor;
  varying vec2 vUv;
  varying vec4 vShape;
  #include <clipping_planes_pars_fragment>
  void main() {
    #include <clipping_planes_fragment>
    vec2 q = vUv * 2.0 - 1.0;
    float d = length(q), soft = max(0.0, 1.0 - d), a;
    if (vShape.x < 0.5) {
      a = soft * soft * (0.4 + 0.6 * exp(-d * d * 12.0));
    } else if (vShape.x < 1.5) {
      float ang = atan(q.y, q.x) + uTime * 0.7 + vShape.z;
      float rays = pow(abs(cos(ang * 2.0)), 40.0) * soft;
      a = soft * soft * soft * 1.2 + rays * 0.2;
    } else {
      // Three rings light outside-in as the charge climbs, then the centre fills.
      float k = vShape.y;
      a = 0.0;
      for (int i = 0; i < 3; i++) {
        float r = 0.86 - 0.24 * float(i), on = clamp(k * 3.0 - float(i), 0.0, 1.0);
        a += on * 0.6 * exp(-pow((d - r) / 0.025, 2.0));
      }
      a += k * k * (0.55 * exp(-d * d * 9.0) + 0.08 * soft);
    }
    gl_FragColor = vec4(vColor * a, 1.0);
    #include <colorspace_fragment>
  }`;

// Premultiplied output: alpha darkens the surface, the hot glow adds on top.
const SCORCH_VERTEX = /* glsl */`
  attribute vec3 aMark; // char, heat, seed
  varying vec2 vUv;
  varying vec3 vMark;
  #include <clipping_planes_pars_vertex>
  void main() {
    vUv = uv;
    vMark = aMark;
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    #include <clipping_planes_vertex>
    gl_Position = projectionMatrix * mvPosition;
  }`;
const SCORCH_FRAGMENT = /* glsl */`
  uniform vec3 uHot;
  varying vec2 vUv;
  varying vec3 vMark;
  #include <clipping_planes_pars_fragment>
  void main() {
    #include <clipping_planes_fragment>
    vec2 q = vUv * 2.0 - 1.0;
    float d = length(q), ang = atan(q.y, q.x), s = vMark.z * 6.2832;
    float edge = 0.08 * sin(ang * 5.0 + s) + 0.05 * sin(ang * 11.0 + s * 3.0) + 0.03 * sin(ang * 23.0 - s);
    float burn = smoothstep(1.0, 0.0, d + edge) * vMark.x * 0.55;
    float alpha = burn;
    vec3 glow = uHot * vMark.y * (exp(-d * d * 60.0) * 1.2 + exp(-d * d * 14.0) * 0.3); // lingers after the beam moves
    gl_FragColor = vec4(vec3(0.03, 0.022, 0.02) * alpha + glow, alpha);
    #include <colorspace_fragment>
  }`;

const MOTE_VERTEX = /* glsl */`
  uniform float uTime, uCount, uSize;
  uniform vec3 uFrom[${MAX}], uTo[${MAX}], uColor;
  uniform float uLen[${MAX}];
  attribute vec4 aSeed; // place along the whole beam, drift speed, radial phase, angle
  varying vec3 vColor;
  varying vec2 vUv;
  #include <clipping_planes_pars_vertex>
  void main() {
    vUv = uv;
    float total = 0.0;
    for (int i = 0; i < ${MAX}; i++) if (float(i) < uCount) total += uLen[i];
    if (total < 0.05) { vColor = vec3(0.0); gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
    // Spread evenly over the whole path, whichever segments it is cut into.
    float target = fract(aSeed.x + uTime * 0.004 * aSeed.y) * total, acc = 0.0, s = 0.0, L = 1.0;
    vec3 a = vec3(0.0), b = vec3(0.0, 1.0, 0.0);
    for (int i = 0; i < ${MAX}; i++) {
      if (float(i) >= uCount) break;
      if (target <= acc + uLen[i]) { a = uFrom[i]; b = uTo[i]; L = uLen[i]; s = target - acc; break; }
      acc += uLen[i];
    }
    vec3 d = (b - a) / max(L, 1e-4);
    vec3 e1 = normalize(cross(abs(d.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), d));
    vec3 e2 = cross(d, e1);
    float r = 0.16 * (0.5 + 0.5 * sin(uTime * (0.25 + 0.35 * aSeed.z) + aSeed.w * 5.0));
    float ang = aSeed.w * 6.2832 + uTime * 0.15 * (aSeed.z - 0.5);
    vec3 p = a + d * s + (e1 * cos(ang) + e2 * sin(ang)) * r;
    p.y += 0.04 * sin(uTime * 0.5 + aSeed.x * 40.0);
    // Dust only shows while it drifts through the light.
    float lit = exp(-r * r / 0.0018) * smoothstep(0.0, 0.25, s) * smoothstep(0.0, 0.25, L - s);
    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    mvPosition.xy += position.xy * uSize * (0.6 + 0.8 * aSeed.z);
    #include <clipping_planes_vertex>
    gl_Position = projectionMatrix * mvPosition;
    float twinkle = 0.7 + 0.3 * sin(uTime * 9.0 + aSeed.x * 60.0);
    vColor = uColor * lit * twinkle * smoothstep(0.1, 0.5, -mvPosition.z);
  }`;
const MOTE_FRAGMENT = /* glsl */`
  varying vec3 vColor;
  varying vec2 vUv;
  #include <clipping_planes_pars_fragment>
  void main() {
    #include <clipping_planes_fragment>
    float d = length(vUv * 2.0 - 1.0), a = max(0.0, 1.0 - d);
    gl_FragColor = vec4(vColor * a * a, 1.0);
    #include <colorspace_fragment>
  }`;

const NONE = Object.freeze([]);
const isImpact = end => end === 'solid' || end === 'cell';

export function createBeamEffects(scene, { level, low = false } = {}) {
  const emitters = level?.emitters ?? NONE, receivers = level?.receivers ?? NONE;
  const solids = (level?.solids ?? NONE).filter(s => s.surface !== 'grate' && s.surface !== 'glass');
  if (!emitters.length) return { update() {}, dispose() {}, stats: { segments: 0, glows: 0, light: null } };

  const color = new THREE.Color(BEAM_COLOR), white = new THREE.Color(1, 1, 1);
  const coreColor = color.clone().lerp(white, 0.85).multiplyScalar(2);
  const glowColor = color.clone().multiplyScalar(0.9);
  const hot = color.clone().lerp(white, 0.55);
  const objects = [];

  // Beam
  const beamGeometry = new THREE.PlaneGeometry(1, 1, 1, 24);
  const segAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  beamGeometry.setAttribute('aSeg', segAttr);
  const beamUniforms = { uTime: f1(0), uWidth: f1(HALF_WIDTH), uCore: { value: coreColor }, uGlow: { value: glowColor } };
  const beamMaterial = shaderMaterial(beamUniforms, BEAM_VERTEX, BEAM_FRAGMENT, { side: THREE.DoubleSide });
  const beam = new THREE.InstancedMesh(beamGeometry, beamMaterial, MAX);
  beam.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  beam.frustumCulled = false;
  beam.count = 0;
  const B = beam.instanceMatrix.array, S = segAttr.array;
  for (let i = 0; i < MAX; i++) { B[i * 16] = 1; B[i * 16 + 10] = 1; B[i * 16 + 15] = 1; }
  objects.push(beam);

  // Glows
  const GLOWS = emitters.length * 2 + receivers.length * 2 + MAX * 3 + 2;
  const glowGeometry = new THREE.PlaneGeometry(1, 1);
  const shapeAttr = new THREE.InstancedBufferAttribute(new Float32Array(GLOWS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  glowGeometry.setAttribute('aShape', shapeAttr);
  const glowUniforms = { uTime: f1(0) };
  const glowMaterial = shaderMaterial(glowUniforms, GLOW_VERTEX, GLOW_FRAGMENT, { side: THREE.DoubleSide });
  const glows = new THREE.InstancedMesh(glowGeometry, glowMaterial, GLOWS);
  glows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  glows.setColorAt(0, white); // creates instanceColor before the first compile
  glows.instanceColor.setUsage(THREE.DynamicDrawUsage);
  glows.frustumCulled = false;
  glows.count = 0;
  const G = glows.instanceMatrix.array, GC = glows.instanceColor.array, GS = shapeAttr.array;
  objects.push(glows);

  // Impact particles
  const sparks = createSparkPool(low ? 96 : 384);
  const sp = sparks.p;
  objects.push(sparks.mesh);

  // Scorch marks
  let scorch = null, marks = null, markAttr = null;
  if (!low) {
    const geometry = new THREE.PlaneGeometry(1, 1);
    markAttr = new THREE.InstancedBufferAttribute(new Float32Array(SCORCH * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aMark', markAttr);
    const material = shaderMaterial({ uHot: { value: color.clone().lerp(new THREE.Color(1, 0.6, 0.3), 0.6) } },
      SCORCH_VERTEX, SCORCH_FRAGMENT, {
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      });
    scorch = new THREE.InstancedMesh(geometry, material, SCORCH);
    scorch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scorch.frustumCulled = false;
    scorch.count = 0;
    scorch.renderOrder = -1; // under the hot spot glows
    marks = Array.from({ length: SCORCH }, () => ({ x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, char: 0, heat: 0, fed: 0, seed: 0 }));
    objects.push(scorch);
  }

  // Dust motes
  let motes = null, moteUniforms = null;
  if (!low) {
    const quad = new THREE.PlaneGeometry(1, 1), geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('uv', quad.getAttribute('uv'));
    geometry.instanceCount = MOTES;
    const seeds = new Float32Array(MOTES * 4);
    for (let i = 0; i < MOTES * 4; i++) seeds[i] = rand();
    geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    moteUniforms = {
      uTime: f1(0), uCount: f1(0), uSize: f1(0.008), uColor: { value: color.clone().lerp(white, 0.6).multiplyScalar(0.7) },
      uFrom: { value: Array.from({ length: MAX }, () => new THREE.Vector3()) },
      uTo: { value: Array.from({ length: MAX }, () => new THREE.Vector3()) },
      uLen: { value: new Float32Array(MAX) },
    };
    motes = new THREE.Mesh(geometry, shaderMaterial(moteUniforms, MOTE_VERTEX, MOTE_FRAGMENT));
    motes.frustumCulled = false;
    objects.push(motes);
  }

  // The one light. It stays in the scene for the chamber's life; only its intensity changes.
  let light = null;
  if (!low) {
    light = new THREE.PointLight(color, 0, 4, 2);
    light.castShadow = false;
    objects.push(light);
  }
  // Contact arcs: one ribbon draw, glow and core passes.
  const arcTexture = glowTexture(32);
  const arcs = createRibbons(low ? ARC_SEGS / 2 : ARC_SEGS, additive(arcTexture, { vertexColors: true }));
  const arcStyle = arcs.style, arcPts = Array.from({ length: ARC_PTS + 1 }, () => new THREE.Vector3());
  const arcFrom = new THREE.Vector3(), arcTo = new THREE.Vector3(), bulge = new THREE.Vector3();
  objects.push(arcs.mesh);
  scene.add(...objects);

  const charge = new Float64Array(receivers.length);
  const faces = receivers.map(r => new THREE.Vector3().fromArray(r.normal).normalize());
  const lens = emitters.map(e => {
    const d = new THREE.Vector3().fromArray(e.direction).normalize();
    return { d, p: new THREE.Vector3().fromArray(e.position).addScaledVector(d, 0.005) }; // flush with the lens
  });
  const acc = new Float64Array(MAX * 2); // spark and ember emission per segment
  const st = { time: 0, dt: 0, frame: 0, glows: 0, contactAcc: 0, hasContact: false, mainSet: false, bestD: 0,
    arcClock: 0, arcsLit: 0, zap: 0, w: 0, k: 0, light: 0 };
  const a = new THREE.Vector3(), b = new THREE.Vector3(), dir = new THREE.Vector3(), nrm = new THREE.Vector3();
  const eye = new THREE.Vector3(), probe = new THREE.Vector3(), best = new THREE.Vector3(), tmp = new THREE.Vector3();
  const t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), xAxis = new THREE.Vector3(1, 0, 0);
  const contactPoint = new THREE.Vector3(), mainPoint = new THREE.Vector3();
  const gp = { size: 0.3, r: 1, g: 1, b: 1, kind: 0, charge: 0, k: 1 }; // glow parameters, written in place
  const c = new THREE.Color();

  // Tangent basis of a unit normal into t1, t2.
  function basis(n) {
    t1.crossVectors(Math.abs(n.y) < 0.9 ? up : xAxis, n).normalize();
    t2.crossVectors(n, t1);
  }
  function glowTint(source) { const k = gp.k; gp.r = source.r * k; gp.g = source.g * k; gp.b = source.b * k; }
  // Adds one glow at p; kind 2 lies on the plane with normal n.
  function glow(p, n) {
    const i = st.glows;
    if (i >= GLOWS) return;
    st.glows++;
    const o = i * 16, s = gp.size;
    if (gp.kind === 2) {
      basis(n);
      G[o] = t1.x * s; G[o + 1] = t1.y * s; G[o + 2] = t1.z * s; G[o + 3] = 0;
      G[o + 4] = t2.x * s; G[o + 5] = t2.y * s; G[o + 6] = t2.z * s; G[o + 7] = 0;
      G[o + 8] = n.x; G[o + 9] = n.y; G[o + 10] = n.z; G[o + 11] = 0;
    } else {
      G[o] = s; G[o + 1] = 0; G[o + 2] = 0; G[o + 3] = 0;
      G[o + 4] = 0; G[o + 5] = s; G[o + 6] = 0; G[o + 7] = 0;
      G[o + 8] = 0; G[o + 9] = 0; G[o + 10] = s; G[o + 11] = 0;
    }
    G[o + 12] = p.x; G[o + 13] = p.y; G[o + 14] = p.z; G[o + 15] = 1;
    GC[i * 3] = gp.r; GC[i * 3 + 1] = gp.g; GC[i * 3 + 2] = gp.b;
    GS[i * 4] = gp.kind; GS[i * 4 + 1] = gp.charge; GS[i * 4 + 2] = i * 1.7; GS[i * 4 + 3] = 0;
  }

  // Normal of the solid face the beam hit at q, travelling along d. Levels are axis-aligned boxes.
  function faceNormal(q, d) {
    const eps = 2e-3;
    for (let k = 0; k < solids.length; k++) {
      const mn = solids[k].min, mx = solids[k].max;
      if (q.x < mn[0] - eps || q.x > mx[0] + eps || q.y < mn[1] - eps || q.y > mx[1] + eps
        || q.z < mn[2] - eps || q.z > mx[2] + eps) continue;
      if (d.x > 0 && Math.abs(q.x - mn[0]) < eps) return nrm.set(-1, 0, 0);
      if (d.x < 0 && Math.abs(q.x - mx[0]) < eps) return nrm.set(1, 0, 0);
      if (d.y > 0 && Math.abs(q.y - mn[1]) < eps) return nrm.set(0, -1, 0);
      if (d.y < 0 && Math.abs(q.y - mx[1]) < eps) return nrm.set(0, 1, 0);
      if (d.z > 0 && Math.abs(q.z - mn[2]) < eps) return nrm.set(0, 0, -1);
      if (d.z < 0 && Math.abs(q.z - mx[2]) < eps) return nrm.set(0, 0, 1);
    }
    // Door leaves and the cell are not in level.solids: face the dominant axis against the beam.
    const ax = Math.abs(d.x), ay = Math.abs(d.y), az = Math.abs(d.z);
    if (ax >= ay && ax >= az) return nrm.set(d.x > 0 ? -1 : 1, 0, 0);
    if (ay >= az) return nrm.set(0, d.y > 0 ? -1 : 1, 0);
    return nrm.set(0, 0, d.z > 0 ? -1 : 1);
  }

  // Random direction into sp.v*, out of the surface n.
  function scatter(n, ember) {
    const speed = sp.vx, bias = ember ? 0.4 : 1.1;
    let dx = rand() * 2 - 1, dy = rand() * 2 - 1, dz = rand() * 2 - 1;
    const dn = dx * n.x + dy * n.y + dz * n.z;
    if (dn < 0) { dx -= 2 * dn * n.x; dy -= 2 * dn * n.y; dz -= 2 * dn * n.z; }
    dx += n.x * bias; dy += n.y * bias; dz += n.z * bias;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1, s = speed / l;
    sp.vx = dx * s; sp.vy = dy * s; sp.vz = dz * s;
  }
  // Presets (ints, so no doubles cross the call): 0 impact spark, 1 ember, 2 contact, 3 burn burst.
  // Contact sparks run white-hot: they are the electrical short, not the beam's own impact.
  function spark(p, n, kind) {
    const ember = kind === 1;
    let speed, life, size, whiteMix, k;
    if (kind === 0) { speed = 2 + rand() * 2.5; life = 0.08 + rand() * 0.14; size = 0.012 + rand() * 0.008; whiteMix = 0.5 + rand() * 0.4; k = 2.4; }
    else if (ember) { speed = 0.15 + rand() * 0.35; life = 0.9 + rand() * 1.2; size = 0.03 + rand() * 0.02; whiteMix = 0.3; k = 1; }
    else if (kind === 2) { speed = 1.5 + rand() * 3; life = 0.12 + rand() * 0.25; size = 0.014 + rand() * 0.01; whiteMix = 0.75; k = 3.2; }
    else { speed = 1.5 + rand() * 2.5; life = 0.25 + rand() * 0.35; size = 0.022; whiteMix = 0.6; k = 2.4; }
    sp.x = p.x + (rand() - 0.5) * 0.03; sp.y = p.y + (rand() - 0.5) * 0.03; sp.z = p.z + (rand() - 0.5) * 0.03;
    sp.vx = speed; // scatter reads the speed from here
    scatter(n, ember);
    c.copy(color).lerp(white, whiteMix);
    sp.r = c.r * k; sp.g = c.g * k; sp.b = c.b * k;
    sp.life = life; sp.size = size;
    sp.drag = ember ? 1.6 : 2.5; sp.gravity = ember ? -0.04 : 1; // sparks fall, embers drift up on the heat
    sp.stretch = ember ? 0.01 : 0.04; sp.flicker = ember ? 0.6 : 0.2;
    sparks.emit();
  }

  function feedScorch(p, n) {
    let mark = null, weakest = marks[0];
    for (let k = 0; k < SCORCH; k++) {
      const m = marks[k];
      if (m.char > 0 && (m.x - p.x) ** 2 + (m.y - p.y) ** 2 + (m.z - p.z) ** 2 < 0.015
        && m.nx * n.x + m.ny * n.y + m.nz * n.z > 0.9) { mark = m; break; }
      if (m.char < weakest.char) weakest = m;
    }
    if (!mark) {
      mark = weakest;
      mark.x = p.x; mark.y = p.y; mark.z = p.z; mark.nx = n.x; mark.ny = n.y; mark.nz = n.z;
      mark.char = 0.001; mark.seed = rand();
    }
    mark.char = Math.min(1, mark.char + st.dt / 1.2);
    mark.heat = Math.min(1, mark.heat + st.dt / 0.25);
    mark.fed = st.frame;
  }
  function drawScorch() {
    const M = scorch.instanceMatrix.array, A = markAttr.array;
    let count = 0;
    for (let k = 0; k < SCORCH; k++) {
      const m = marks[k];
      if (m.fed !== st.frame) { m.heat *= Math.exp(-st.dt / 0.6); m.char = Math.max(0, m.char - st.dt / 9); }
      if (m.char <= 0) continue;
      nrm.set(m.nx, m.ny, m.nz);
      basis(nrm);
      const o = count * 16, s = 0.26 + 0.08 * m.seed;
      M[o] = t1.x * s; M[o + 1] = t1.y * s; M[o + 2] = t1.z * s; M[o + 3] = 0;
      M[o + 4] = t2.x * s; M[o + 5] = t2.y * s; M[o + 6] = t2.z * s; M[o + 7] = 0;
      M[o + 8] = m.nx; M[o + 9] = m.ny; M[o + 10] = m.nz; M[o + 11] = 0;
      M[o + 12] = m.x + m.nx * 0.003; M[o + 13] = m.y + m.ny * 0.003; M[o + 14] = m.z + m.nz * 0.003; M[o + 15] = 1;
      A[count * 3] = m.char; A[count * 3 + 1] = m.heat; A[count * 3 + 2] = m.seed;
      count++;
    }
    scorch.count = count;
    scorch.instanceMatrix.needsUpdate = true;
    markAttr.needsUpdate = true;
  }

  // One bolt from arcFrom to arcTo, bowed and jittered, as glow and core ribbons, with an optional
  // fork. Width tapers toward the eye so a bolt that lands on the lens is a hairline, not a smear.
  // Raw field math throughout: doubles passed to calls (set, distanceTo, jaggedArc) get boxed.
  function bolt(fork) {
    const fx = arcFrom.x, fy = arcFrom.y, fz = arcFrom.z, dx = arcTo.x - fx, dy = arcTo.y - fy, dz = arcTo.z - fz;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz), jit = 0.2 * len, bow = (rand() - 0.3) * 0.25 * len;
    let bx = rand() - 0.5, by = rand() - 0.5, bz = rand() - 0.5;
    const bl = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
    bx /= bl; by /= bl; bz /= bl;
    for (let i = 0; i <= ARC_PTS; i++) {
      const u = i / ARC_PTS, env = Math.sin(Math.PI * u), bend = bow * env, j = i > 0 && i < ARC_PTS ? jit * env : 0, p = arcPts[i];
      p.x = fx + dx * u + bx * bend + (rand() - 0.5) * j;
      p.y = fy + dy * u + by * bend + (rand() - 0.5) * j;
      p.z = fz + dz * u + bz * bend + (rand() - 0.5) * j;
    }
    for (let pass = 0; pass < 2; pass++) {
      const glowPass = pass === 0, k = st.zap * (glowPass ? 0.5 : 2.4);
      arcStyle.r = k; arcStyle.g = glowPass ? k * 0.12 : k * 0.82; arcStyle.b = glowPass ? k * 0.16 : k * 0.86;
      for (let i = 0; i < ARC_PTS; i++) {
        const p = arcPts[i], ex = p.x - eye.x, ey = p.y - eye.y, ez = p.z - eye.z;
        const near = (Math.sqrt(ex * ex + ey * ey + ez * ez) - 0.1) / 1.2;
        arcStyle.width = st.w * (glowPass ? 5 : 1) * (near > 1 ? 1 : near < 0.35 ? 0.35 : near);
        arcs.segment(p, arcPts[i + 1], eye);
      }
    }
    if (!fork) return;
    const from = arcPts[2 + (rand() * (ARC_PTS - 4) | 0)], r = len * 0.5; // a short fork off the trunk
    arcFrom.copy(from);
    arcTo.x = from.x + (rand() - 0.5) * r; arcTo.y = from.y + (rand() - 0.5) * r; arcTo.z = from.z + (rand() - 0.5) * r;
    st.w *= 0.6;
    bolt(false);
  }
  // Re-shapes every contact arc from st.k; called on crackle ticks only, so a shape holds 1-3 frames.
  // The arcs onto the gun and across the view are drawn in screen space by screen.js, over the
  // viewmodel; these are the ones that belong in the world (and show through portals).
  function zapArcs() {
    const k = st.k;
    arcs.begin();
    st.arcsLit = 0;
    if (rand() >= 0.18) { // otherwise a whole-frame dropout: it crackles
      // crawling over the body around the contact
      for (let i = 0, n = 3 + Math.round(6 * k); i < n; i++) {
        const r = 0.4 + 0.5 * k;
        arcFrom.copy(contactPoint);
        arcTo.x = contactPoint.x + (rand() - 0.5) * r; arcTo.y = contactPoint.y + (rand() * 1.4 - 0.4) * r; arcTo.z = contactPoint.z + (rand() - 0.5) * r;
        st.zap = 0.8 + rand(); st.w = 0.006 + 0.004 * k; bolt(rand() < 0.5); st.arcsLit++;
      }
    }
    arcs.end();
  }

  function update(state, frame, camera) {
    const dt = Math.min(Math.max(frame?.dt || 0, 0), 0.1);
    st.dt = dt;
    st.time += dt;
    st.frame++;
    st.glows = 0;
    st.mainSet = false;
    const time = st.time, segs = state?.beams ?? NONE, lit = state?.lit ?? NONE;
    if (camera) camera.getWorldPosition(eye);
    const n = Math.min(segs.length, MAX);
    const flick = 0.95 + 0.05 * Math.sin(time * 41) * Math.sin(time * 17.3);

    // Emitters: lens glow and a slow housing pulse.
    for (let k = 0; k < emitters.length; k++) {
      a.copy(lens[k].p);
      b.copy(lens[k].d);
      gp.kind = 0; gp.charge = 0; gp.size = 0.09; gp.k = 0.7; glowTint(coreColor);
      glow(a, b);
      const pulse = 0.5 + 0.5 * Math.sin(time * 3.1 + k);
      gp.size = 0.22 + 0.02 * pulse; gp.k = 0.05 + 0.04 * pulse; glowTint(glowColor);
      glow(a, b);
    }

    let chain = 0;
    st.bestD = Infinity;
    const contact = (state?.contact ?? 0) > 0;
    if (contact) { probe.copy(eye); probe.y -= 0.75; } // roughly the body centre under the eye
    for (let i = 0; i < n; i++) {
      const s = segs[i], from = s.from, to = s.to, after = i > 0 && segs[i - 1].end === 'portal';
      if (!after) chain = i * 7.31; // a fresh emitter: offset its noise
      a.fromArray(from); b.fromArray(to);
      dir.subVectors(b, a);
      const len = Math.sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z);
      if (len > 1e-6) { dir.x /= len; dir.y /= len; dir.z /= len; }
      const o = i * 16;
      B[o + 4] = b.x - a.x; B[o + 5] = b.y - a.y; B[o + 6] = b.z - a.z;
      B[o + 12] = a.x; B[o + 13] = a.y; B[o + 14] = a.z;
      S[i * 4] = chain; S[i * 4 + 2] = 1;
      chain += len;
      if (moteUniforms) {
        moteUniforms.uFrom.value[i].copy(a);
        moteUniforms.uTo.value[i].copy(b);
        moteUniforms.uLen.value[i] = len;
      }

      gp.charge = 0;
      if (after) { // leaving the other opening
        gp.kind = 1; gp.size = 0.24; gp.k = 0.6 * flick; glowTint(hot);
        tmp.copy(a).addScaledVector(dir, 0.02);
        glow(tmp, dir);
      }
      if (s.end === 'portal') { // entering an opening
        gp.kind = 1; gp.size = 0.26; gp.k = 0.65 * flick; glowTint(hot);
        tmp.copy(b).addScaledVector(dir, -0.02);
        glow(tmp, dir);
      } else if (isImpact(s.end)) {
        faceNormal(b, dir);
        tmp.copy(b).addScaledVector(nrm, 0.02);
        gp.kind = 0; gp.size = 0.18; gp.k = 0.9 * flick; glowTint(hot);
        glow(tmp, nrm);
        gp.size = 0.05; gp.k = 2.2; glowTint(white);
        glow(tmp, nrm);
        if (dt > 0) {
          acc[i * 2] += dt * (low ? 10 : 24);
          acc[i * 2 + 1] += dt * (low ? 0.5 : 1.5);
          for (; acc[i * 2] >= 1; acc[i * 2]--) spark(tmp, nrm, 0);
          for (; acc[i * 2 + 1] >= 1; acc[i * 2 + 1]--) spark(tmp, nrm, 1);
          if (marks && s.end === 'solid') feedScorch(b, nrm);
        }
        if (!st.mainSet) { st.mainSet = true; mainPoint.copy(b).addScaledVector(nrm, 0.3); }
      } else if (s.end === 'receiver') {
        gp.kind = 0; gp.size = 0.26; gp.k = 0.8 * flick; glowTint(hot);
        tmp.copy(b).addScaledVector(dir, -0.03);
        glow(tmp, dir);
        if (!st.mainSet) { st.mainSet = true; mainPoint.copy(b).addScaledVector(dir, -0.3); }
      }
      if (contact && len > 1e-6) { // nearest beam point to the body
        const t = Math.min(len, Math.max(0, (probe.x - a.x) * dir.x + (probe.y - a.y) * dir.y + (probe.z - a.z) * dir.z));
        const qx = a.x + dir.x * t - probe.x, qy = a.y + dir.y * t - probe.y, qz = a.z + dir.z * t - probe.z;
        const d2 = qx * qx + qy * qy + qz * qz;
        if (d2 < st.bestD) { st.bestD = d2; best.set(qx + probe.x, qy + probe.y, qz + probe.z); }
      }
    }
    for (let i = n * 2; i < MAX * 2; i++) acc[i] = 0;
    beam.count = n;
    beam.instanceMatrix.needsUpdate = true;
    segAttr.needsUpdate = true;
    if (moteUniforms) moteUniforms.uCount.value = n;

    // Receivers: rings charge over 0.3 s while lit and fade over 0.6 s when the beam leaves.
    for (let k = 0; k < receivers.length; k++) {
      const r = receivers[k], on = lit.includes(r.id);
      charge[k] = on ? Math.min(1, charge[k] + dt / 0.3) : Math.max(0, charge[k] - dt / 0.6);
      if (charge[k] <= 0) continue;
      const q = charge[k];
      nrm.copy(faces[k]);
      a.fromArray(r.position).addScaledVector(nrm, 0.012);
      gp.kind = 2; gp.charge = q; gp.size = r.radius * 2.3; gp.k = 0.8 * (on ? 1 : q); glowTint(hot);
      glow(a, nrm);
      gp.kind = 0; gp.charge = 0; gp.size = r.radius * 2.6; gp.k = 0.15 * q * q; glowTint(glowColor);
      a.addScaledVector(nrm, 0.05);
      glow(a, nrm);
    }

    // Player contact: a crackling short where the beam crosses the body, arcing up onto the gun and
    // the view. The screen-space side (edge arcs, jitter, flashes) lives in screen.js.
    let zapping = false;
    if (contact && st.bestD < Infinity) {
      st.hasContact = true;
      contactPoint.copy(best);
      const k = Math.min(1, state.contact / 2);
      gp.kind = 1; gp.charge = 0; gp.size = 0.3 + 0.25 * k; gp.k = (0.8 + 0.6 * rand()) * (0.6 + 0.6 * k); glowTint(white);
      glow(contactPoint, up);
      st.contactAcc += dt * (24 + 60 * k) * (low ? 0.4 : 1);
      tmp.subVectors(eye, contactPoint).normalize();
      for (; st.contactAcc >= 1; st.contactAcc--) spark(contactPoint, tmp, 2);
      st.arcClock -= dt;
      if (dt > 0 && st.arcClock <= 0) {
        st.arcClock = 0.02 + 0.035 * rand();
        st.k = k;
        zapArcs();
        st.light = st.arcsLit ? 2.5 + 3 * k * rand() : 0.4;
      }
      zapping = true;
    } else {
      st.contactAcc = 0;
      if (st.arcClock !== 0) { st.arcClock = 0; arcs.begin(); arcs.end(); }
    }
    const events = frame?.events ?? NONE;
    for (let k = 0; k < events.length; k++) {
      if (events[k].kind !== 'burned' || !st.hasContact) continue;
      for (let j = 0; j < (low ? 8 : 24); j++) spark(contactPoint, up, 3);
      st.hasContact = false;
    }

    glows.count = st.glows;
    glows.instanceMatrix.needsUpdate = true;
    glows.instanceColor.needsUpdate = true;
    shapeAttr.needsUpdate = true;
    if (marks) drawScorch();
    if (light && zapping) {
      light.position.copy(contactPoint).addScaledVector(tmp, 0.4);
      light.intensity = st.light;
    } else if (light) {
      light.position.copy(mainPoint);
      light.intensity = st.mainSet ? 1.6 * flick : 0;
    }
    beamUniforms.uTime.value = time;
    glowUniforms.uTime.value = time;
    if (moteUniforms) moteUniforms.uTime.value = time;
    sparks.update(time);
  }

  function dispose() {
    scene.remove(...objects);
    arcTexture.dispose();
    for (const o of objects) {
      if (o.isLight) { o.dispose(); continue; }
      o.geometry.dispose();
      o.material.dispose();
      if (o.isInstancedMesh) o.dispose();
    }
  }

  const stats = {
    get segments() { return beam.count; },
    get glows() { return glows.count; },
    get scorch() { return scorch ? scorch.count : 0; },
    get sparks() { return sparks.emitted; },
    get arcs() { return arcs.count; },
    light, beam, objects,
  };
  return { update, dispose, stats };
}
