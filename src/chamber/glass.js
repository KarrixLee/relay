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
 */
export function createGlassMaterial({ edge = false } = {}) {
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
  const glass = { fresnelAlpha: { value: edge ? 0.2 : 0.3 }, specBoost: { value: 1.1 } };
  m.userData.glass = glass;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, glass);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float fresnelAlpha;\nuniform float specBoost;')
      .replace('#include <opaque_fragment>', `
  float glassF = pow(1.0 - saturate(dot(normal, geometryViewDir)), 5.0);
  float glassA = saturate(diffuseColor.a + fresnelAlpha * glassF);
  // premultiplied: body scales with alpha, reflections add at full strength
  gl_FragColor = vec4(totalDiffuse * glassA + totalSpecular * specBoost * (1.0 + glassF) + totalEmissiveRadiance, glassA);`)
      .replace('#include <premultiplied_alpha_fragment>', '');
  };
  m.customProgramCacheKey = () => 'relay-glass';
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

  const rail = solid('glass.rail');
  if (rail) {
    // Cap, shoe and posts are flush with the glass faces (0.5 mm proud to avoid z-fighting),
    // so nothing enters the walkable air beside the screen.
    const o = 0.0005;
    const [x0, y0, z0] = rail.min, [x1, y1, z1] = rail.max;
    put('rail.cap', 'coated', [x0 - o, y1 - 0.035, z0 - o], [x1 + o, y1 + o, z1 + o]);
    put('rail.shoe', 'coated', [x0 - o, y0, z0 - o], [x1 + o, y0 + 0.07, z1 + o]);
    const n = Math.max(1, Math.round((x1 - x0) / 1.8)), w = 0.05;
    for (let i = 0; i <= n; i++) {
      const x = x0 + w / 2 + ((x1 - x0 - w) * i) / n;
      put(`rail.post${i}`, 'coated', [x - w / 2 - o, y0 + 0.07, z0 - o], [x + w / 2 + o, y1 - 0.035, z1 + o]);
    }
    // fascia lip on the deck's trench face, below the deck top (trench air, not walkable)
    const deck = level.solids.find((s) => s.surface === 'deck' && Math.abs(s.max[1] - y0) < 1e-6 &&
      s.min[2] <= z0 && s.max[2] >= z1 - 0.2);
    if (deck) put('rail.fascia', 'coated', [x0, y0 - 0.05, deck.max[2]], [x1, y0, deck.max[2] + 0.03]);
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
  const face = createGlassMaterial(), edge = createGlassMaterial({ edge: true });
  disposables.push(face, edge);
  const meshes = [];
  for (const s of level.solids.filter((s) => s.surface === 'glass')) {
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
