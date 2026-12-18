import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Architectural safety glass, its dark metal fixings and the observation booth interior.
// No transmission pass: a premultiplied-alpha standard material whose reflections stay at full
// strength while the body stays faint. Fixings are plain boxes (data first, so tests can check
// them against walkable air without building a scene).

export const GLASS_RENDER_ORDER = 2; // after the water (1), so trench water shows through the rail

/**
 * createGlassMaterial({ edge }) → MeshStandardMaterial for thick, lightly blue safety glass.
 * edge: true gives the denser green-blue tone for faces that show the glass thickness.
 * Works on any geometry (boxes, tubes). Use side DoubleSide (default here) so both surfaces
 * reflect; give meshes renderOrder GLASS_RENDER_ORDER and castShadow false.
 * Tweak live through material.userData.glass.{fresnelAlpha, specBoost}.value.
 * lab: true adds a lab-glass surface in world space (no UVs needed): patchy handling haze, faint
 * horizontal wipe streaks and fine dust that frost the reflections and catch a little light.
 * Its strength is userData.glass.lab.value (0 turns it off).
 */
const LAB_HEAD = /* glsl */`
varying vec3 vLabW;
uniform float lab;
float lHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float lNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(lHash(i), lHash(i + vec2(1, 0)), f.x), mix(lHash(i + vec2(0, 1)), lHash(i + vec2(1, 1)), f.x), f.y); }
float lFbm(vec2 p) { return 0.55 * lNoise(p) + 0.3 * lNoise(p * 2.3 + 7.1) + 0.15 * lNoise(p * 5.1 + 3.7); }
// 0..1 surface wear at this fragment, projected on the plane the geometric normal faces
float labWear() {
  vec3 n = abs(inverseTransformDirection(normalize(vNormal), viewMatrix));
  vec2 q = n.x > n.y && n.x > n.z ? vLabW.zy : n.z > n.y ? vLabW.xy : vLabW.xz;
  float haze = smoothstep(0.42, 0.85, lFbm(q * 1.6));
  float wipe = smoothstep(0.55, 0.95, lNoise(vec2(q.x * 0.7 + lNoise(q * 0.8) * 1.4, q.y * 13.0))) * smoothstep(0.3, 0.7, lFbm(q * 0.5 + 11.0));
  float dust = step(0.993, lHash(floor(q * 260.0))) * 0.6;
  return clamp(haze * 0.6 + wipe * 0.35 + dust, 0.0, 1.0) * lab;
}
`;
export function createGlassMaterial({ edge = false, lab = false } = {}) {
  const m = new THREE.MeshStandardMaterial({
    name: edge ? 'glassEdge' : 'glass',
    color: edge ? 0x2a8a86 : 0x25607a,
    opacity: edge ? 0.78 : 0.1,
    roughness: 0.05,
    metalness: 0,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  // fresnelAlpha: extra body opacity at grazing angles. specBoost: reflections against the
  // scene's environmentIntensity 0.5, which overrides envMapIntensity for scene.environment.
  const glass = { fresnelAlpha: { value: edge ? 0.2 : 0.3 }, specBoost: { value: 1.1 }, lab: { value: 1 } };
  m.userData.glass = glass;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, glass);
    if (lab) {
      shader.vertexShader = 'varying vec3 vLabW;\n' + shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvLabW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader.replace('void main() {', LAB_HEAD + 'void main() {')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nfloat labW = labWear();\nroughnessFactor = mix(roughnessFactor, 0.55, labW);')
        // the worn film scatters a little light of its own and thickens the body slightly
        .replace('#include <opaque_fragment>', 'totalEmissiveRadiance += vec3(0.55, 0.62, 0.66) * labW * 0.016;\ndiffuseColor.a += labW * 0.045;\n#include <opaque_fragment>');
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float fresnelAlpha;\nuniform float specBoost;')
      .replace('#include <opaque_fragment>', `
  float glassF = pow(1.0 - saturate(dot(normal, geometryViewDir)), 5.0);
  float glassA = saturate(diffuseColor.a + fresnelAlpha * glassF);
  // premultiplied: body scales with alpha, reflections add at full strength
  gl_FragColor = vec4(totalDiffuse * glassA + totalSpecular * specBoost * (1.0 + glassF) + totalEmissiveRadiance, glassA);`)
      .replace('#include <premultiplied_alpha_fragment>', '');
  };
  m.customProgramCacheKey = () => (lab ? 'relay-glass-lab' : 'relay-glass');
  return m;
}

// Box fixtures around the glass and inside the booth: {name, mat, min, max}.
// mat is a chamber role (coated, seam) or a booth key from BOOTH_COLORS.
export function glassFixtures(level) {
  const out = [];
  const put = (name, mat, min, max) => out.push({ name, mat, min, max });
  const solid = (id) => level.solids.find((s) => s.id === id);

  const win = solid('glass.observation');
  if (win) {
    // The window sits in a wall opening the full height and width of the glass.
    const [, y0, z0] = win.min, [, y1, z1] = win.max;
    const wall = solid('wall.east.low');
    const [wx0, wx1] = wall ? [wall.min[0], wall.max[0]] : [win.min[0] - 0.2, win.max[0] + 0.24];
    // four bars filling the band d0..d1 in from the opening edge (negative = onto the wall face)
    const ring = (name, mat, x0, x1, d0, d1) => {
      put(`${name}.bottom`, mat, [x0, y0 + d0, z0 + d0], [x1, y0 + d1, z1 - d0]);
      put(`${name}.top`, mat, [x0, y1 - d1, z0 + d0], [x1, y1 - d0, z1 - d0]);
      put(`${name}.n`, mat, [x0, y0 + d1, z0 + d0], [x1, y1 - d1, z0 + d1]);
      put(`${name}.s`, mat, [x0, y0 + d1, z1 - d1], [x1, y1 - d1, z1 - d0]);
    };
    const gx0 = win.min[0], gx1 = win.max[0];
    ring('window.liner.room', 'coated', wx0, gx0, 0, 0.03);
    ring('window.liner.booth', 'coated', gx1, wx1, 0, 0.03);
    ring('window.trim.room', 'coated', wx0 - 0.04, wx0, -0.1, 0.03);
    ring('window.trim.booth', 'coated', wx1, wx1 + 0.03, -0.08, 0.03);
    ring('window.bead.room', 'coated', gx0 - 0.07, gx0, 0.03, 0.08);
    ring('window.bead.booth', 'coated', gx1, gx1 + 0.07, 0.03, 0.08);
    ring('window.gasket.room', 'seam', gx0 - 0.012, gx0, 0.08, 0.098);
    ring('window.gasket.booth', 'seam', gx1, gx1 + 0.012, 0.08, 0.098);
  }

  // safety screens: glass.rail and any glass.rail.* (Spillway has one on each trench edge)
  for (const rail of level.solids.filter((s) => /^glass\.rail(\.|$)/.test(s.id))) {
    const tag = rail.id === 'glass.rail' ? 'rail' : rail.id.slice(6); // names stay 'rail.*' for the first
    // Cap, shoe and posts are flush with the glass faces (0.5 mm proud to avoid z-fighting),
    // so nothing enters the walkable air beside the screen.
    const o = 0.0005;
    const [x0, y0, z0] = rail.min, [x1, y1, z1] = rail.max;
    put(`${tag}.cap`, 'coated', [x0 - o, y1 - 0.035, z0 - o], [x1 + o, y1 + o, z1 + o]);
    put(`${tag}.shoe`, 'coated', [x0 - o, y0, z0 - o], [x1 + o, y0 + 0.07, z1 + o]);
    // posts along the long axis (x for the original screen; a rail may run along z)
    const k = x1 - x0 >= z1 - z0 ? 0 : 2, lo = rail.min[k], hi = rail.max[k];
    const n = Math.max(1, Math.round((hi - lo) / 1.8)), w = 0.05;
    for (let i = 0; i <= n; i++) {
      const c = lo + w / 2 + ((hi - lo - w) * i) / n, a = [x0 - o, y0 + 0.07, z0 - o], b = [x1 + o, y1 - 0.035, z1 + o];
      a[k] = c - w / 2 - o; b[k] = c + w / 2 + o;
      put(`${tag}.post${i}`, 'coated', a, b);
    }
    // fascia lip on the deck's trench face, below the deck top (trench air, not walkable)
    const edge = (s) => (Math.abs(s.max[2] - z1) < 0.2 ? 1 : Math.abs(s.min[2] - z0) < 0.2 ? -1 : 0);
    const deck = level.solids.find((s) => s.surface === 'deck' && Math.abs(s.max[1] - y0) < 1e-6 && edge(s) &&
      s.min[0] < x1 && s.max[0] > x0);
    if (deck && k === 0) {
      const side = edge(deck), z = side > 0 ? deck.max[2] : deck.min[2];
      put(`${tag}.fascia`, 'coated', [Math.max(x0, deck.min[0]), y0 - 0.05, Math.min(z, z + 0.03 * side)], [Math.min(x1, deck.max[0]), y0, Math.max(z, z + 0.03 * side)]);
    }
  }

  // Booth: a console desk against the back wall, screens facing the window.
  const floor = solid('booth.floor'), back = solid('booth.back');
  if (floor && back && win) {
    const fy = floor.max[1], bx = back.min[0];
    const zc = (win.min[2] + win.max[2]) / 2;
    put('booth.desk', 'coated', [bx - 0.75, fy, zc - 2.2], [bx - 0.05, fy + 0.78, zc + 2.2]);
    put('booth.deskTop', 'seam', [bx - 0.85, fy + 0.78, zc - 2.3], [bx - 0.02, fy + 0.82, zc + 2.3]);
    put('booth.riser', 'seam', [bx - 0.25, fy + 0.82, zc - 2.1], [bx - 0.05, fy + 1.55, zc + 2.1]);
    const sx = bx - 0.25;
    [['screenTeal', -1.4], ['screenBlue', 0], ['screenAmber', 1.4]].forEach(([mat, dz], i) => {
      const z = zc + dz;
      put(`booth.screen${i}`, mat, [sx - 0.01, fy + 0.93, z - 0.55], [sx, fy + 1.4, z + 0.55]);
      // a few readout bars, a shade brighter, just proud of the screen
      for (let k = 0; k < 3; k++) {
        const y = fy + 1.3 - k * 0.11;
        put(`booth.screen${i}.bar${k}`, 'screenBar', [sx - 0.012, y, z - 0.45], [sx - 0.01, y + 0.035, z - 0.45 + 0.75 - 0.2 * k]);
      }
    });
    const roof = solid('booth.roof');
    if (roof) put('booth.lamp', 'boothLamp', [bx - 1.6, roof.min[1] - 0.03, zc - 1.8], [bx - 1.2, roof.min[1], zc + 1.8]);
  }
  return out;
}

// Soft emissive colours: dim enough to read as screens, not light sources.
const BOOTH_COLORS = {
  screenTeal: 0x1f5a5e, screenBlue: 0x203f63, screenAmber: 0x5a4320, screenBar: 0x7fb7c2, boothLamp: 0x7d8fa0,
};

/** Builds glass meshes, fixtures and the booth light under root. Returns the glass meshes. */
export function buildGlass(level, mats, root, disposables) {
  const face = createGlassMaterial({ lab: true }), edge = createGlassMaterial({ edge: true });
  disposables.push(face, edge);
  const meshes = [];
  for (const s of level.solids.filter((s) => s.surface === 'glass' && !s.kit)) { // kit glass: labKit frames it
    const size = s.min.map((v, k) => s.max[k] - v);
    const thin = size.indexOf(Math.min(...size));
    const geo = new THREE.BoxGeometry(...size);
    // BoxGeometry groups: +x, -x, +y, -y, +z, -z. Broad faces get the clear glass.
    const m = new THREE.Mesh(geo, [0, 0, 1, 1, 2, 2].map((axis) => (axis === thin ? face : edge)));
    m.position.set(...s.min.map((v, k) => (v + s.max[k]) / 2));
    m.name = `glass.${s.id.replace(/^glass\./, '')}`;
    m.userData.glass = s.id;
    m.userData.shell = 'glass'; // checked against collision with the rest of the shell
    m.renderOrder = GLASS_RENDER_ORDER;
    m.castShadow = false;
    m.receiveShadow = false;
    root.add(m);
    disposables.push(geo);
    meshes.push(m);
  }

  // one merged mesh per material, named for review
  const booth = Object.fromEntries(Object.entries(BOOTH_COLORS).map(([k, c]) => {
    const mm = new THREE.MeshBasicMaterial({ name: k, color: c });
    disposables.push(mm);
    return [k, mm];
  }));
  const byMat = Map.groupBy(glassFixtures(level), (f) => f.mat);
  for (const [key, list] of byMat) {
    const parts = list.map((f) => new THREE.BoxGeometry(...f.min.map((v, k) => f.max[k] - v))
      .translate(...f.min.map((v, k) => (v + f.max[k]) / 2)));
    const geo = mergeGeometries(parts);
    parts.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(geo, mats[key] ?? booth[key]);
    mesh.name = `fixtures.${key}`;
    mesh.userData.fixture = true;
    mesh.castShadow = !booth[key];
    mesh.receiveShadow = true;
    root.add(mesh);
    disposables.push(geo);
  }

  const lamp = level.solids.find((s) => s.id === 'booth.roof');
  if (lamp) {
    // dim cool fill so the desk reads through the glass; short range, no shadows
    const l = new THREE.PointLight(0xbfd6ff, 0.6, 4, 2);
    l.name = 'light.booth';
    l.position.set((lamp.min[0] + lamp.max[0]) / 2 + 0.2, lamp.min[1] - 0.35, (lamp.min[2] + lamp.max[2]) / 2);
    root.add(l);
  }
  return meshes;
}
