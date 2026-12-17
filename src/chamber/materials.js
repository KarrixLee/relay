import * as THREE from 'three';

const M = 'assets/relay/materials/';
const set = (dir, name, ...extra) => Object.fromEntries([['map', 'baseColor'], ['normalMap', 'normal'], ['roughnessMap', 'roughness'], ...extra]
  .map(([slot, suffix]) => [slot, `${M}${dir}/${name}_${suffix}.jpg`]));
const METAL = ['metalnessMap', 'metalness'], AO = ['aoMap', 'ao'];

// Paths are relative to game/index.html. tile = metres covered by one texture repeat.
// Sources and licences: docs/asset-ledger.md. Base colour is sRGB, everything else linear.
// roughness/metalness scalars multiply their maps; detail = strength of the scuff normal.
export const MATERIAL_SPECS = {
  // pale matte concrete composite: the only shootable finish
  host: { maps: set('concrete034', 'concrete034'), tile: 2, color: 0xfafaf8, roughness: 1, metalness: 0, detail: 0.15 },
  // cool grey mottled concrete on a tighter panel grid: lighter room, still clearly greyer and busier than host
  wall: { maps: set('concrete016', 'concrete016'), tile: 3, color: 0xe6eaf0, roughness: 1, metalness: 0, detail: 0.15 },
  spalled: { maps: set('crackedConcreteWall', 'cracked_concrete_wall'), tile: 5, color: 0x989eaa, roughness: 1, metalness: 0 },
  trim: { maps: set('metalPlates004', 'metalplates004', METAL), tile: 2, color: 0xffffff, roughness: 1, metalness: 1, detail: 0.15 },
  machine: { maps: set('metalPlates004', 'metalplates004', METAL), tile: 2, color: 0xd8dade, roughness: 1, metalness: 1, detail: 0.15 },
  deck: { maps: set('diamondPlate008A', 'diamondplate008a', METAL, AO), tile: 0.5, color: 0xffffff, roughness: 1, metalness: 1, detail: 0 },
  // wet look from parameters (no wet concrete on Patch): darker, glossier
  trench: { maps: set('concrete033', 'concrete033', AO), tile: 3, color: 0xb3b3b3, roughness: 0.42, metalness: 0, detail: 0 },
  ceiling: { maps: set('metalWalkway013', 'metalwalkway013', METAL), tile: 1, color: 0xffffff, roughness: 1, metalness: 1, detail: 0 },
  // drop-in acoustic tiles; UVs pick one 6x6 texture cell per tile (index.js buildCeiling).
  // They face away from the key, so a faint emissive stands in for bounce off the diffusers.
  ceilingTile: { maps: set('officeCeiling001', 'officeceiling001'), tile: 3.6, color: 0xd8dce2, roughness: 1, metalness: 0, detail: 0, emissive: 0x1d2024 },
  // smooth coated metal for small props (plate texture reads as a grid at 0.6 m)
  coated: { maps: {}, tile: 1, color: 0x30343a, roughness: 0.42, metalness: 0.7, detail: 0 },
  seam: { maps: {}, tile: 1, color: 0x0d0f12, roughness: 0.9, metalness: 0.3, detail: 0 },
};
export const DETAIL_NORMAL = '4normal.jpg';

const LINEAR = { normalMap: true, roughnessMap: true, metalnessMap: true, aoMap: true };


export function defaultLoader(base = '') {
  const loader = new THREE.TextureLoader();
  return (url) => loader.load(base + url);
}

// Adds a second, finer normal map on top of the base one: 1K maps look soft on 2 m panels.
// ponytail: simple xy add (RNM blending would be more correct), fine at these strengths.
function addDetailNormal(material, texture, strength, scale) {
  material.userData.detailStrength = { value: strength };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.detailNormal = { value: texture };
    shader.uniforms.detailStrength = material.userData.detailStrength;
    shader.uniforms.detailScale = { value: scale };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D detailNormal;\nuniform float detailStrength;\nuniform float detailScale;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
#ifdef USE_NORMALMAP_TANGENTSPACE
  vec3 dN = texture2D(detailNormal, vNormalMapUv * detailScale).xyz * 2.0 - 1.0;
  normal = normalize(normal + tbn * vec3(dN.xy * detailStrength, 0.0));
#endif`);
  };
  material.customProgramCacheKey = () => 'detail-normal';
}

// Returns {role: MeshStandardMaterial}, all textures tracked for dispose.
export function createMaterials(loadTexture = defaultLoader()) {
  const cache = new Map();
  const tex = (url, linear) => {
    if (!cache.has(url)) {
      const t = loadTexture(url);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 16; // clamped to the GPU maximum by the renderer
      t.colorSpace = linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
      cache.set(url, t);
    }
    return cache.get(url);
  };
  const detail = tex(DETAIL_NORMAL, true);
  const out = {};
  for (const [role, spec] of Object.entries(MATERIAL_SPECS)) {
    const m = new THREE.MeshStandardMaterial({ color: spec.color, roughness: spec.roughness, metalness: spec.metalness });
    // tile size is baked into UVs (boxUV), so textures carry no repeat and are shared
    for (const [slot, url] of Object.entries(spec.maps)) m[slot] = tex(url, LINEAR[slot]);
    if (spec.emissive) m.emissive.setHex(spec.emissive);
    if (spec.detail && m.normalMap) addDetailNormal(m, detail, spec.detail, 2);
    m.name = role;
    out[role] = m;
  }
  out.textures = [...cache.values()];
  return out;
}
