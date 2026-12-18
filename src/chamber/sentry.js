import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SENTRY } from '../sim/security.js';

// Chamber 3's security units, drawn from the sim's per-unit view (snapshot.robots).
// Design: a ship's security camera housing (Poly Haven "Security Camera 01", CC0, its own bracket
// cut away) hung in Relay's own motorised gimbal: a mount plate and arm, a yaw drum, a pitch yoke
// round the housing, and two coil prongs under it that throw the bolts. The housing's glass shows
// the sight lamp: amber while it scans, warming to red over the lock-on; a thin sight line and a
// soft spot of light on what it watches show where it looks. Burned out: lamp dead, head sagged,
// a few sparks. Far away the housing swaps to a plain block (LOD).

export const SENTRY_MODEL = 'assets/relay/lockdown/security_camera_01.glb';
const SCALE = 2.4, BRACKET_Y = 0.105; // mesh-space: triangles centred below this are the original wall bracket
const AMBER = new THREE.Color(1.0, 0.55, 0.12), RED = new THREE.Color(1.0, 0.08, 0.04), DEAD = new THREE.Color(0.02, 0.02, 0.02);
const BOLT = new THREE.Color(0.75, 0.85, 1.0);
const LOD_FAR = 16, SPOT = 160;
const yAxis = new THREE.Vector3(0, 1, 0);

// aimDir as the sim's: yaw 0 looks down -z, pitch > 0 up. The head's local -z is its front.
const coil = (z0, z1, x, y, r = 0.028) => {
  const parts = [new THREE.CylinderGeometry(r * 0.55, r * 0.55, z1 - z0, 10).rotateX(Math.PI / 2).translate(x, y, (z0 + z1) / 2)];
  for (let z = z0 + 0.03; z < z1 - 0.02; z += 0.035) parts.push(new THREE.TorusGeometry(r, r * 0.28, 6, 14).translate(x, y, z));
  return parts;
};
const flat = (g) => { const f = g.index ? g.toNonIndexed() : g; if (f !== g) g.dispose(); for (const k of Object.keys(f.attributes)) if (!['position', 'normal'].includes(k)) f.deleteAttribute(k); return f; };
const merge = (list) => { const g = mergeGeometries(list.map(flat)); return g; };

const CONE_VERT = /* glsl */ `
varying float vAlong;
varying vec3 vN, vV;
void main() {
  vAlong = -position.z / 7.0;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const CONE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlong;
varying vec3 vN, vV;
void main() {
  float fade = pow(1.0 - clamp(vAlong, 0.0, 1.0), 2.0) * smoothstep(0.0, 0.06, vAlong);
  float rim = 0.35 + 0.65 * (1.0 - abs(dot(normalize(vN), normalize(vV)))); // brighter at the cone's edges
  gl_FragColor = vec4(uColor * uOpacity * fade * rim, 1.0);
}`;

/**
 * createSentries(level, { materials, low, calm, loadModel }) → { root, ready, nodes, update(robots, dt), zap(event), dispose() }
 * nodes: per unit { id, group } (the renderer files each under its zone for culling).
 */
export function createSentries(level, { materials: mats, low = false, calm = false, loadModel } = {}) {
  const root = new THREE.Group();
  root.name = 'sentries';
  const owned = [];
  const own = (x) => { owned.push(x); return x; };
  const metal = own(new THREE.MeshStandardMaterial({ name: 'sentry.gimbal', color: 0x3a3f45, roughness: 0.45, metalness: 0.85, map: mats?.machine?.map ?? null, normalMap: mats?.machine?.normalMap ?? null }));
  const dark = own(new THREE.MeshStandardMaterial({ name: 'sentry.dark', color: 0x15181b, roughness: 0.6, metalness: 0.5 }));
  const copper = own(new THREE.MeshStandardMaterial({ name: 'sentry.coil', color: 0xb06a3a, roughness: 0.35, metalness: 1 }));
  const hazard = own(new THREE.MeshStandardMaterial({ name: 'sentry.hazard', color: 0xd99a1c, roughness: 0.6, metalness: 0.2 }));
  const proxy = own(new THREE.MeshStandardMaterial({ name: 'sentry.proxy', color: 0x9a9890, roughness: 0.55, metalness: 0.4 }));

  // shared gimbal geometry (head frame: pivot at the origin, front -z); HW/HH/HL: housing half-sizes
  const HW = 0.085 * SCALE, HH = 0.081 * SCALE, HL = 0.209 * SCALE, W = HW + 0.06, TOP = HH + 0.14;
  const drum = merge([new THREE.CylinderGeometry(0.16, 0.19, 0.18, 28).translate(0, TOP + 0.09, 0), new THREE.CylinderGeometry(0.11, 0.11, 0.08, 24).translate(0, TOP + 0.22, 0),
    ...Array.from({ length: 8 }, (_, i) => new THREE.BoxGeometry(0.03, 0.12, 0.05).translate(0, TOP + 0.09, 0.185).rotateY((i / 8) * Math.PI * 2))]);
  const yoke = merge([
    new RoundedBoxGeometry(2 * W + 0.08, 0.06, 0.2, 2, 0.02).translate(0, TOP, 0),
    ...[-1, 1].flatMap((s) => [new RoundedBoxGeometry(0.05, TOP + 0.02, 0.18, 2, 0.015).translate(s * W, TOP / 2, 0),
      new THREE.CylinderGeometry(0.075, 0.075, 0.06, 20).rotateZ(Math.PI / 2).translate(s * (W + 0.03), 0, 0)]),
  ]);
  const PY = -(HH + 0.07), PZ = -HL * 0.95;
  const coils = merge([...coil(PZ, -0.1, -0.09, PY, 0.034), ...coil(PZ, -0.1, 0.09, PY, 0.034)]);
  const prongs = merge([new RoundedBoxGeometry(0.3, 0.09, 0.2, 2, 0.025).translate(0, PY + 0.02, 0.02),
    new RoundedBoxGeometry(0.08, 0.08, 0.08, 2, 0.02).translate(0, -HH - 0.01, 0.02)]);
  const tipGeo = new THREE.SphereGeometry(0.032, 12, 8);
  const proxyGeo = new RoundedBoxGeometry(2 * HW, 2 * HH, 2 * HL, 2, 0.05);
  const lampGeo = new THREE.PlaneGeometry(1, 1);
  const lineGeo = new THREE.BoxGeometry(0.012, 0.012, 1).translate(0, 0, -0.5); // sight line, scaled per frame
  // sight cone: apex at the lens, opening down -z, fading out along its length (readable, never solid)
  const CONE = 7;
  const coneGeos = new Map();
  const coneGeo = (fov) => {
    if (!coneGeos.has(fov)) coneGeos.set(fov, own(new THREE.ConeGeometry(Math.tan(fov) * CONE, CONE, 40, 1, true).rotateX(Math.PI / 2).translate(0, 0, -CONE / 2)));
    return coneGeos.get(fov);
  };
  owned.push(drum, yoke, coils, prongs, tipGeo, proxyGeo, lampGeo, lineGeo);

  const nodes = level.robots.map((def) => {
    const group = new THREE.Group();
    group.name = `sentry.${def.id}`;
    group.position.fromArray(def.position);
    // the mount: the wall behind its base heading (wall units), or straight up (ceiling units)
    const base = new THREE.Vector3(-Math.sin(def.yaw), 0, -Math.cos(def.yaw));
    const hang = TOP + 0.26;
    if (def.mount === 'ceiling') {
      const ceil = level.solids.filter((s) => s.surface === 'ceiling' && def.position[0] > s.min[0] && def.position[0] < s.max[0] && def.position[2] > s.min[2] && def.position[2] < s.max[2] && s.min[1] > def.position[1])
        .reduce((m, s) => Math.min(m, s.min[1]), def.position[1] + 0.75);
      const h = ceil - def.position[1];
      for (const [m, g] of [[metal, new THREE.CylinderGeometry(0.06, 0.06, Math.max(0.05, h - hang), 14).translate(0, (h + hang) / 2, 0)],
        [metal, new THREE.CylinderGeometry(0.26, 0.26, 0.05, 28).translate(0, h - 0.025, 0)],
        [hazard, new THREE.CylinderGeometry(0.265, 0.265, 0.014, 28).translate(0, h - 0.06, 0)]]) { group.add(Object.assign(new THREE.Mesh(g, m), { castShadow: true })); owned.push(g); }
    } else {
      let reach = 0.9; // to the wall face behind it
      for (const s of level.solids) {
        if (s.surface !== 'wall') continue;
        for (let d = 0.2; d < 2; d += 0.02) {
          const p = [def.position[0] - base.x * d, def.position[1] + hang, def.position[2] - base.z * d];
          if (p.every((v, k) => v >= s.min[k] && v <= s.max[k])) { reach = Math.min(reach, d); break; }
        }
      }
      const arm = new THREE.Group();
      arm.rotation.y = Math.atan2(base.x, base.z); // local +z → base heading, the wall at -z
      const L = reach;
      const geo = [[metal, new RoundedBoxGeometry(0.5, 0.5, 0.05, 2, 0.012).translate(0, hang - 0.05, -L + 0.025)],
        [hazard, new THREE.BoxGeometry(0.52, 0.05, 0.055).translate(0, hang + 0.18, -L + 0.028)],
        [metal, new RoundedBoxGeometry(0.14, 0.14, L, 2, 0.025).translate(0, hang, -L / 2)],
        [metal, new RoundedBoxGeometry(0.1, 0.28, 0.1, 2, 0.02).translate(0, hang - 0.12, -L + 0.1)],
        [metal, new THREE.CylinderGeometry(0.06, 0.06, hang - TOP - 0.2, 14).translate(0, (hang + TOP + 0.2) / 2, 0)],
        [dark, new THREE.CylinderGeometry(0.022, 0.022, L * 0.9, 8).rotateX(Math.PI / 2).translate(0.09, hang + 0.05, -L / 2)],
        [dark, new THREE.CylinderGeometry(0.016, 0.016, L * 0.9, 8).rotateX(Math.PI / 2).translate(-0.085, hang - 0.04, -L / 2)]];
      for (const [m, g] of geo) arm.add(Object.assign(new THREE.Mesh(g, m), { castShadow: true }));
      owned.push(...geo.map(([, g]) => g));
      group.add(arm);
    }

    const yaw = new THREE.Group(), pitch = new THREE.Group();
    yaw.add(Object.assign(new THREE.Mesh(drum, metal), { castShadow: true }), Object.assign(new THREE.Mesh(yoke, metal), { castShadow: true }), pitch);
    group.add(yaw);
    const lod = new THREE.LOD();
    const near = new THREE.Group(), far = new THREE.Mesh(proxyGeo, proxy);
    lod.addLevel(near, 0);
    lod.addLevel(far, LOD_FAR);
    pitch.add(lod, Object.assign(new THREE.Mesh(prongs, dark), { castShadow: true }), Object.assign(new THREE.Mesh(coils, copper), { castShadow: true }));
    const lampMat = own(new THREE.MeshBasicMaterial({ name: `sentry.lamp.${def.id}`, color: AMBER.clone().multiplyScalar(2), toneMapped: false }));
    const lamp = new THREE.Mesh(lampGeo, lampMat); // stands in for the lens until the model is in, and far away
    lamp.position.set(0, -HH * 0.35, -HL - 0.002); lamp.rotation.y = Math.PI; lamp.scale.set(HW * 1.4, 0.03, 1);
    near.add(lamp);
    const farLamp = new THREE.Mesh(lampGeo, lampMat);
    farLamp.position.copy(lamp.position); farLamp.rotation.y = Math.PI; farLamp.scale.copy(lamp.scale);
    far.add(farLamp);
    const tips = [-0.09, 0.09].map((x) => { const t = new THREE.Mesh(tipGeo, lampMat); t.position.set(x, PY, PZ - 0.03); pitch.add(t); return t; });
    const lineMat = own(new THREE.MeshBasicMaterial({ name: `sentry.sight.${def.id}`, color: RED, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    const line = new THREE.Mesh(lineGeo, lineMat);
    line.position.set(0, 0, -HL);
    line.frustumCulled = false;
    pitch.add(line);
    const coneMat = own(new THREE.ShaderMaterial({ name: `sentry.cone.${def.id}`, uniforms: { uColor: { value: AMBER.clone() }, uOpacity: { value: 0.05 } },
      vertexShader: CONE_VERT, fragmentShader: CONE_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    const cone = new THREE.Mesh(coneGeo(def.fov), coneMat);
    cone.position.z = -HL;
    cone.renderOrder = 4;
    pitch.add(cone);
    // a pool of its light on whatever it watches (fixed at load; only colour and intensity change)
    const spot = new THREE.SpotLight(AMBER, 0, def.range, def.fov * 1.1, 0.5, 2);
    spot.name = `sentry.spot.${def.id}`;
    spot.position.set(0, 0, -HL - 0.05);
    spot.target.position.set(0, 0, -6);
    pitch.add(spot, spot.target);
    root.add(group);
    return { id: def.id, def, group, yaw, pitch, near, far, lamp, lampMat, lineMat, line, cone, coneMat, tips, spot, sag: 0, housing: null, glass: null, seed: def.id.charCodeAt(1) };
  });

  // ---- the housing model (browser only): bracket cut, scaled, turned to face -z ----
  const loader = loadModel === undefined ? (typeof document === 'undefined' ? null : (url) => new GLTFLoader().loadAsync(url)) : loadModel;
  const ready = loader ? loader(SENTRY_MODEL).then((gltf) => {
    const meshes = [];
    gltf.scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
    const bodySrc = meshes.find((m) => !m.material.transparent) ?? meshes[0], glassSrc = meshes.find((m) => m !== bodySrc);
    if (!bodySrc) return;
    // cut the original wall bracket away: keep triangles centred above BRACKET_Y
    const geo = bodySrc.geometry, pos = geo.attributes.position, index = geo.index.array, keep = [];
    for (let i = 0; i < index.length; i += 3) {
      const y = (pos.getY(index[i]) + pos.getY(index[i + 1]) + pos.getY(index[i + 2])) / 3;
      if (y > BRACKET_Y) keep.push(index[i], index[i + 1], index[i + 2]);
    }
    const body = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'uv']) if (geo.attributes[k]) body.setAttribute(k, geo.attributes[k]);
    body.setIndex(keep);
    body.computeBoundingBox();
    // housing centre to the pivot, front (+z in the file) to -z, scaled
    const c = body.boundingBox.getCenter(new THREE.Vector3());
    const m = new THREE.Matrix4().makeScale(SCALE, SCALE, SCALE).multiply(new THREE.Matrix4().makeRotationY(Math.PI)).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
    const out = body.toNonIndexed().applyMatrix4(m);
    body.dispose();
    const glassGeo = glassSrc ? glassSrc.geometry.clone().applyMatrix4(m) : null;
    glassGeo?.computeBoundingBox();
    owned.push(out);
    if (glassGeo) owned.push(glassGeo);
    for (const mat of [bodySrc.material, glassSrc?.material]) if (mat?.map) mat.map.anisotropy = 4;
    for (const n of nodes) {
      // per unit: its own body finish (scorched once burned); the lamp sits just behind the glass
      const bodyMat = bodySrc.material.clone();
      bodyMat.color.multiplyScalar(0.55); // grimy, not white
      owned.push(bodyMat);
      const mesh = new THREE.Mesh(out, bodyMat);
      mesh.name = `sentry.housing.${n.id}`;
      mesh.castShadow = true;
      n.near.add(mesh);
      n.housing = bodyMat;
      if (glassGeo) {
        const glass = new THREE.Mesh(glassGeo, glassSrc.material);
        glass.name = `sentry.glass.${n.id}`;
        glass.renderOrder = 3;
        n.near.add(glass);
        const gb = glassGeo.boundingBox, gc = gb.getCenter(new THREE.Vector3()), gs = gb.getSize(new THREE.Vector3());
        // the sight lamp: a scanner slit across the foot of the window, not an eye
        n.lamp.position.set(gc.x, gb.min.y - 0.028, gc.z - 0.006);
        n.lamp.scale.set(gs.x * 1.15, 0.03, 1);
      }
    }
  }).catch((e) => console.warn('sentry: model failed to load', e)) : Promise.resolve();

  // ---- bolts: a jagged camera-facing ribbon, one per unit, ~0.14 s each ----
  const SEG = 10;
  const bolts = nodes.map(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEG + 1) * 2 * 3), 3));
    const idx = [];
    for (let i = 0; i < SEG; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx);
    const m = new THREE.MeshBasicMaterial({ name: 'sentry.bolt', color: BOLT, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.name = 'sentry.bolt';
    root.add(mesh);
    owned.push(g, m);
    return { mesh, from: new THREE.Vector3(), to: new THREE.Vector3(), life: 0, seed: 1 };
  });
  // sparks off a burned unit: a few points, re-seeded every so often (none in calm mode)
  const sparkGeo = new THREE.BufferGeometry();
  const SPARKS = 24;
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
  const sparkMat = new THREE.PointsMaterial({ name: 'sentry.sparks', color: new THREE.Color(1.6, 1.1, 0.5), size: 0.035, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const sparks = new THREE.Points(sparkGeo, sparkMat);
  sparks.frustumCulled = false;
  sparks.name = 'sentry.sparks';
  root.add(sparks);
  owned.push(sparkGeo, sparkMat);
  const sparkVel = new Float32Array(SPARKS * 3);
  let sparkT = 99, sparkFrom = null, t = 0;

  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), side = new THREE.Vector3();
  function drawBolt(b, camera) {
    const p = b.mesh.geometry.attributes.position, k = b.life / 0.14;
    const dir = tmp.subVectors(b.to, b.from), len = dir.length();
    dir.normalize();
    side.subVectors(camera ? camera.position : b.from, b.from).cross(dir).normalize();
    const up = tmp2.crossVectors(dir, side).normalize();
    let s = b.seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
    const w = 0.035 * (0.4 + k);
    for (let i = 0; i <= SEG; i++) {
      const f = i / SEG, jag = i === 0 || i === SEG ? 0 : 0.22 * Math.sin(f * Math.PI);
      const x = b.from.x + dir.x * len * f + (side.x * rnd() + up.x * rnd()) * jag;
      const y = b.from.y + dir.y * len * f + (side.y * rnd() + up.y * rnd()) * jag;
      const z = b.from.z + dir.z * len * f + (side.z * rnd() + up.z * rnd()) * jag;
      p.setXYZ(i * 2, x + side.x * w, y + side.y * w, z + side.z * w);
      p.setXYZ(i * 2 + 1, x - side.x * w, y - side.y * w, z - side.z * w);
    }
    p.needsUpdate = true;
    b.mesh.material.opacity = 0.85 * k;
  }

  const col = new THREE.Color();
  return {
    root, ready, nodes,
    // a sim 'zap' event: muzzle → target
    zap(e) {
      const i = nodes.findIndex((n) => n.id === e.sourceId);
      if (i < 0) return;
      const b = bolts[i];
      const n = nodes[i];
      n.pitch.updateWorldMatrix(true, false);
      b.from.set(0, PY, PZ - 0.03).applyMatrix4(n.pitch.matrixWorld); // from between the coil tips
      b.to.fromArray(e.to);
      b.life = 0.14;
      b.seed = 1 + ((e.tick ?? 0) * 7919) % 100000;
      b.mesh.visible = true;
    },
    update(robots, dt, camera) {
      t += dt;
      for (const n of nodes) {
        const r = robots?.find((x) => x.id === n.id);
        if (!r) continue;
        if (r.alive) {
          // servo twitches while it scans: short jerks every few seconds (render only; the sim aims true)
          const burst = !calm && r.lock === 0 && Math.sin(t * 0.83 + n.seed) > 0.94 ? 1 : 0;
          n.yaw.rotation.y = r.yaw + burst * 0.05 * Math.sin(t * 41 + n.seed);
          n.pitch.rotation.x = r.pitch + burst * 0.03 * Math.sin(t * 29 + n.seed * 3);
          // amber scanning, warming to red through the lock; a slow breathe when idle
          const lock = r.lock;
          col.copy(AMBER).lerp(RED, Math.min(1, lock * 1.15)).multiplyScalar(lock > 0 ? 2.2 + lock * 1.2 : 1.6 + 0.3 * Math.sin(t * 1.7));
          n.lampMat.color.copy(col);
          n.coneMat.uniforms.uColor.value.copy(AMBER).lerp(RED, Math.min(1, lock * 1.15));
          n.coneMat.uniforms.uOpacity.value = 0.06 + 0.1 * lock;
          n.cone.visible = true;
          n.spot.color.copy(AMBER).lerp(RED, Math.min(1, lock * 1.15));
          n.spot.intensity = SPOT * (lock > 0 ? 1.4 : 1);
          n.lineMat.color.copy(col);
          n.lineMat.opacity = lock > 0 ? 0.25 + 0.5 * lock : 0;
          const reach = r.target ? n.group.position.distanceTo(tmp.fromArray(r.target)) - 0.3 : 0;
          n.line.scale.set(1, 1, Math.max(0.01, reach));
          n.line.visible = lock > 0 && reach > 0;
          for (const tip of n.tips) tip.visible = lock > 0.5;
        } else {
          n.sag = Math.min(1, n.sag + dt * 1.5);
          n.pitch.rotation.x = r.pitch + (-0.75 - r.pitch) * n.sag * n.sag; // the head slumps on its yoke
          n.lampMat.color.copy(DEAD);
          n.cone.visible = false;
          n.spot.intensity = 0;
          n.line.visible = false;
          for (const tip of n.tips) tip.visible = false;
          if (n.housing && !n.scorched) { n.scorched = true; n.housing.color.multiplyScalar(0.35); }
          if (!calm) sparkFrom = n;
        }
      }
      for (const b of bolts) {
        if (!b.mesh.visible) continue;
        b.life -= dt;
        if (b.life <= 0) { b.mesh.visible = false; continue; }
        drawBolt(b, camera);
      }
      // sparks: a little burst off the wreck every ~1.6 s
      sparkT += dt;
      if (sparkFrom && !low) {
        const p = sparkGeo.attributes.position;
        if (sparkT > 1.6) {
          sparkT = 0;
          const o = sparkFrom.group.position;
          for (let i = 0; i < SPARKS; i++) {
            p.setXYZ(i, o.x, o.y - 0.05, o.z);
            sparkVel[i * 3] = (Math.random() - 0.5) * 1.6; sparkVel[i * 3 + 1] = Math.random() * 1.2; sparkVel[i * 3 + 2] = (Math.random() - 0.5) * 1.6;
          }
        }
        for (let i = 0; i < SPARKS; i++) {
          sparkVel[i * 3 + 1] -= 9.8 * dt;
          p.setXYZ(i, p.getX(i) + sparkVel[i * 3] * dt, p.getY(i) + sparkVel[i * 3 + 1] * dt, p.getZ(i) + sparkVel[i * 3 + 2] * dt);
        }
        p.needsUpdate = true;
        sparkMat.opacity = Math.max(0, 1 - sparkT / 0.6);
      }
    },
    dispose() {
      root.removeFromParent();
      for (const x of owned) x.dispose?.();
    },
  };
}
