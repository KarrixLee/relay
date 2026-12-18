import * as THREE from 'three';

// Speed blur: past a run (5 m/s), a zoom blur streaks the view toward where you're heading: speed
// paint, bounce paint, the launch pad. The centre of motion stays sharp, the edges smear.
// Costs nothing until it's needed: only while blurring is the frame drawn to a target and
// blurred onto the screen (its shader is compiled at load). Reduced motion: half strength. Low: off.
// createSpeedBlur(renderer, { low, reducedMotion }) → { render(scene, camera, snapshot, dt), amount(), dispose() }

const SLOW = 6.5, FAST = 12.5; // m/s: none at or under SLOW, full at FAST

// Eases toward the speed's target: in fast (so a launch reads at once), out slower.
export function stepRush(rush, speed, dt) {
  const k = Math.min(Math.max((speed - SLOW) / (FAST - SLOW), 0), 1), target = k * k * (3 - 2 * k);
  rush += (target - rush) * (1 - Math.exp(-dt * (target > rush ? 8 : 3)));
  return rush < 0.005 ? 0 : rush;
}

// Where the motion points on screen (uv), from the velocity in camera space; centred when moving
// backward or mostly sideways (a launch throws you backward off the pad).
export function focusOf(velocity, camera, out = new THREE.Vector2()) {
  const v = new THREE.Vector3().fromArray(velocity);
  if (v.lengthSq() < 1e-6) return out.set(0.5, 0.5);
  v.transformDirection(camera.matrixWorldInverse);
  if (v.z > -0.25) return out.set(0.5, 0.5);
  const ty = Math.tan((camera.fov * Math.PI) / 360);
  const x = 0.5 + 0.5 * (v.x / -v.z) / (ty * camera.aspect), y = 0.5 + 0.5 * (v.y / -v.z) / ty;
  return out.set(Math.min(0.8, Math.max(0.2, x)), Math.min(0.8, Math.max(0.2, y)));
}

const FRAG = /* glsl */ `
uniform sampler2D map; uniform vec2 focus; uniform float strength;
varying vec2 vUv;
void main() {
  vec2 d = vUv - focus;
  float edge = smoothstep(0.08, 0.55, length(d * vec2(1.0, 0.7))); // sharp where you're heading
  vec2 stepUv = d * strength * edge / 14.0;
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 14; i++) sum += texture2D(map, vUv - stepUv * float(i));
  gl_FragColor = sum / 14.0;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createSpeedBlur(renderer, { low = false, reducedMotion } = {}) {
  if (reducedMotion === undefined) reducedMotion = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let rush = 0, target = null, quad = null, material = null, ortho = null;
  const size = new THREE.Vector2(), focus = new THREE.Vector2(0.5, 0.5);
  const scale = reducedMotion ? 0.5 : 1;

  function setup() {
    target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    material = new THREE.ShaderMaterial({
      uniforms: { map: { value: target.texture }, focus: { value: focus }, strength: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: FRAG, depthTest: false, depthWrite: false,
    });
    quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    quad.frustumCulled = false;
    ortho = new THREE.Camera();
  }

  // set up and compile now, at load: compiling on the first launch would hitch the frame it's needed
  if (!low && renderer?.compile) { setup(); renderer.compile(quad, ortho); }

  return {
    amount: () => rush,
    render(scene, camera, snapshot, dt) {
      const v = snapshot?.player?.velocity;
      rush = low || !v ? 0 : stepRush(rush, Math.hypot(v[0], v[1], v[2]), dt);
      if (!rush) { renderer.render(scene, camera); return; }
      if (!target) setup();
      renderer.getDrawingBufferSize(size);
      if (target.width !== size.x || target.height !== size.y) target.setSize(size.x, size.y);
      focusOf(v, camera, focus);
      material.uniforms.strength.value = 0.11 * rush * scale;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(quad, ortho);
    },
    dispose() { target?.dispose(); material?.dispose(); quad?.geometry.dispose(); },
  };
}
