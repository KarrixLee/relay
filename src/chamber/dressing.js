import * as THREE from 'three';

// Sourced CC0 kit pieces (docs/asset-ledger.md), placed as plain data so tests can check
// them against walkable space without loading textures. Each kit node is instanced.
export const MODELS = {
  pipes: 'assets/relay/models/modularPipes/modularPipes.glb',
  lights: 'assets/relay/models/mountedFluorescentLights/mountedFluorescentLights.glb',
  ducts: 'assets/relay/models/modularAirductRectangular01/modularAirductRectangular01.glb',
};
export const HDRI = 'assets/relay/hdri/white_studio_06_1k.hdr';

const H = Math.PI / 2;

// → [{model, node, position:[x,y,z], rotation:[x,y,z] (euler XYZ)}]
export function dressingPlacements(level) {
  const out = [];
  const put = (model, node, position, rotation = [0, 0, 0]) => out.push({ model, node, position, rotation });
  const hz = level.triggers.find((t) => t.kind === 'hazard');
  if (hz) {
    const [x0, , zN] = hz.min, [x1, , zS] = hz.max;
    // two pipe runs per trench wall, kit straights run +Y so roll them onto +X
    for (const [wall, inward] of [[zN, 1], [zS, -1]]) {
      // Support origin is the mounting foot. Its ring sits 10 cm along local +Z.
      const supportRotation = [0, inward === 1 ? 0 : Math.PI, -inward * H];
      for (const y of [-0.55, -0.95]) {
        for (let x = x0; x + 2 <= x1; x += 2) {
          put('pipes', 'pipe_200cm_metal', [x, y, wall + inward * 0.1], [0, 0, -H]);
          put('pipes', 'pipe_support_metal', [x + 1, y, wall], supportRotation);
        }
      }
      // Battens have their own 2 cm offset, independent of the pipe radius.
      for (const x of [-5, 0, 5]) put('lights', 'mounted_fluorescent_lights_a', [x, -0.25, wall + inward * 0.02], [-inward * H, 0, 0]);
    }
  }
  // overhead duct runs along north and south walls, above every reachable height
  const ceil = level.solids.find((s) => s.id === 'ceiling');
  if (ceil) {
    const y = ceil.min[1] - 1.5;
    // along the north and south walls; a lab with its own ceilings keeps only the north run
    for (const z of level.spaces ? [ceil.min[2] + 0.85] : [ceil.min[2] + 0.85, ceil.max[2] - 0.35]) {
      for (let x = -7.6; x + 1.8 <= 7.7; x += 1.8) {
        put('ducts', 'modular_airduct_rectangular_01_tripple_01', [x, y, z], [0, H, 0]);
        put('ducts', 'modular_airduct_rectangular_01_brace_01', [x + 0.9, y + 0.47, z], [0, H, 0]);
      }
    }
  }
  // one batten over the exit vestibule
  const roof = level.solids.find((s) => s.id === 'vestibule.roof');
  if (roof) put('lights', 'mounted_fluorescent_lights_b', [(roof.min[0] + roof.max[0]) / 2, roof.min[1], (roof.min[2] + roof.max[2]) / 2], [0, H, 0]);
  return out;
}

// Loads each kit once and adds one InstancedMesh per (node, sub-mesh). Resolves to the meshes.
export async function loadDressing(root, placements, loadModel) {
  const byModel = Map.groupBy(placements, (p) => p.model);
  const meshes = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
  await Promise.all([...byModel].map(async ([model, list]) => {
    const gltf = await loadModel(MODELS[model]);
    for (const [node, items] of Map.groupBy(list, (p) => p.node)) {
      const src = gltf.scene.getObjectByName(node);
      if (!src) { console.warn(`dressing: ${model} has no node ${node}`); continue; }
      src.position.set(0, 0, 0); // kit pieces sit at layout offsets; their origin is the pivot
      src.updateMatrixWorld(true);
      const inv = new THREE.Matrix4().copy(src.matrixWorld).invert();
      src.traverse((o) => {
        if (!o.isMesh) return;
        const local = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
        const im = new THREE.InstancedMesh(o.geometry, o.material, items.length);
        items.forEach((p, i) => {
          m4.compose(v.fromArray(p.position), q.setFromEuler(e.set(...p.rotation)), one).multiply(local);
          im.setMatrixAt(i, m4);
        });
        im.name = `dressing.${node}`;
        im.userData.decor = true;
        im.castShadow = im.receiveShadow = true;
        im.computeBoundingSphere();
        root.add(im);
        meshes.push(im);
      });
    }
  }));
  return meshes;
}
