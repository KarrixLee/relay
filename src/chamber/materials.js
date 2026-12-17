import * as THREE from 'three';

// Paths are relative to game/index.html. tile = metres covered by one texture repeat.
// Sources and licences: docs/asset-ledger.md. Base colour is sRGB, everything else linear.
export const MATERIAL_SPECS = {
  host: { maps: { map: '3baseColor.jpg', normalMap: '3normal.jpg', roughnessMap: '3roughness.jpg' }, tile: 2, color: 0xffffff, roughness: 1, metalness: 0, detail: 0.35 },
  wall: { maps: { map: '2baseColor.jpg', normalMap: '2normal.jpg', roughnessMap: '2roughness.jpg' }, tile: 2, color: 0x5a5f66, roughness: 1, metalness: 0.6, detail: 0.5 },
  trim: { maps: { normalMap: '2normal.jpg', roughnessMap: '2roughness.jpg' }, tile: 1, color: 0x2b2e33, roughness: 0.7, metalness: 0.8, detail: 0.5 },
  deck: { maps: { map: '0baseColor.jpg', normalMap: '0normal.jpg', roughnessMap: '0roughness.jpg' }, tile: 2, color: 0xb8bcc0, roughness: 1, metalness: 0, detail: 0 },
  trench: { maps: { map: '0baseColor.jpg', normalMap: '0normal.jpg', roughnessMap: '0roughness.jpg' }, tile: 3, color: 0x3a4045, roughness: 0.55, metalness: 0, detail: 0 },
  ceiling: { maps: { map: '2baseColor.jpg', normalMap: '2normal.jpg', roughnessMap: '2roughness.jpg' }, tile: 2, color: 0x4a4e55, roughness: 1, metalness: 0.5, detail: 0 },
  seam: { maps: {}, tile: 1, color: 0x0d0f12, roughness: 0.9, metalness: 0.3, detail: 0 },
  machine: { maps: { map: '2baseColor.jpg', normalMap: '2normal.jpg', roughnessMap: '2roughness.jpg' }, tile: 1, color: 0x6b7078, roughness: 0.8, metalness: 0.9, detail: 0.5 },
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
      t.anisotropy = 8;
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
    if (spec.detail && m.normalMap) addDetailNormal(m, detail, spec.detail, 2);
    m.name = role;
    out[role] = m;
  }
  out.textures = [...cache.values()];
  return out;
}
