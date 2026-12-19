import * as THREE from 'three';

// A soft bloom under flat glowing floor markings: the meshes' own triangles drawn top-down on a
// canvas through three widening blurs, once at load, laid on the floor as one additive plane.
// The plane is a child of `host`, so it rides anything host does (a turning dial, a stripe that
// moves between stations). `color` is the live Color the markings use; `power()` is read each
// draw, so pulsing markings pulse their glow. No post pass: one draw and one small texture each.
// spread scales the blur (metres: .08, .25 and .6 at 1); y puts the plane at a height in host space
// (default: just over the markings), e.g. on the floor under raised lights.
const STRENGTH = '0.75'; // one knob for every floor glow (was 1.6: too strong)

export function floorGlow(host, meshes, color, { power = () => 1, spread = 1, size = 256, y = null } = {}) {
  meshes = meshes.filter(Boolean);
  if (!host || !meshes.length || typeof document === 'undefined') return null;
  host.updateWorldMatrix(true, true);
  const toHost = host.matrixWorld.clone().invert(), M = new THREE.Matrix4(), v = new THREE.Vector3(), tris = [];
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, top = -Infinity;
  for (const mesh of meshes) {
    M.multiplyMatrices(toHost, mesh.matrixWorld);
    const pos = mesh.geometry.attributes.position, idx = mesh.geometry.index, n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(M);
      tris.push(v.x, v.z);
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z); top = Math.max(top, v.y);
    }
  }
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, half = Math.max(x1 - x0, z1 - z0) / 2 + 1.3 * spread;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d'), px = size / (2 * half), W = size * 2;
  ctx.beginPath();
  for (let i = 0; i < tris.length; i += 6) {
    // one winding for all: a box's top and bottom faces overlap from above and would cancel
    const [ax, az, bx, bz, qx, qz] = tris.slice(i, i + 6);
    const order = (bx - ax) * (qz - az) - (bz - az) * (qx - ax) < 0 ? [0, 4, 2] : [0, 2, 4];
    for (const k of order) {
      const x = (tris[i + k] - cx + half) * px - W, y = (tris[i + k + 1] - cz + half) * px;
      k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath();
  }
  // Drawn off the canvas: only the shadow lands, so the glow is pure blur.
  ctx.fillStyle = '#fff'; ctx.shadowColor = '#fff'; ctx.shadowOffsetX = W;
  for (const [blur, alpha] of [[0.08, 0.9], [0.25, 0.75], [0.6, 0.5]]) { ctx.globalAlpha = alpha; ctx.shadowBlur = blur * spread * px; ctx.fill(); }
  // Thin lines blur out faint and broad shapes saturate: scale so the peak is full, then every
  // marking glows alike whatever its width.
  const img = ctx.getImageData(0, 0, size, size), A = img.data;
  let peak = 1;
  for (let i = 3; i < A.length; i += 4) peak = Math.max(peak, A[i]);
  for (let i = 3; i < A.length; i += 4) A[i] = Math.min(255, A[i] * 255 / peak);
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.NoColorSpace;
  const uniforms = { map: { value: map }, color: { value: color }, power: { value: 1 } };
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, clipping: true, uniforms,
    vertexShader: `varying vec2 vUv;
      #include <clipping_planes_pars_vertex>
      void main(){vUv=uv;vec4 mvPosition=modelViewMatrix*vec4(position,1.);
      #include <clipping_planes_vertex>
      gl_Position=projectionMatrix*mvPosition;}`,
    fragmentShader: `#define STRENGTH ${STRENGTH}
      uniform sampler2D map; uniform vec3 color; uniform float power; varying vec2 vUv;
      #include <clipping_planes_pars_fragment>
      void main(){
      #include <clipping_planes_fragment>
      float g=texture2D(map,vUv).a;
      gl_FragColor=vec4(color*g*g*power*STRENGTH,1.);}`,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(2 * half, 2 * half).rotateX(-Math.PI / 2).translate(cx, y ?? top + 0.02, cz), material);
  plane.name = (meshes[0].name || host.name) + '.glow';
  plane.renderOrder = 2;
  plane.onBeforeRender = () => { uniforms.power.value = power(); };
  host.add(plane);
  return { plane, dispose() { plane.removeFromParent(); plane.geometry.dispose(); material.dispose(); map.dispose(); } };
}
