import * as THREE from 'three';

// Speed blur: past a run (5 m/s), a zoom blur streaks the view toward where you're heading: speed
// paint, bounce paint, the launch pad. The centre of motion stays sharp, the edges smear.
// While fast, the finished frame is copied and drawn back blurred: one copy and one full-screen
// pass, nothing at normal speed. Its shader is compiled at load. Reduced motion: half strength. Low: off.
// createSpeedBlur(renderer, { low, reducedMotion }) → { render(scene, camera, snapshot, dt, kick = 0, impact = 0), amount(), dispose() }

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

// Samples the finished, tone-mapped frame (copied off the screen), so it writes colour as is.
const FRAG = /* glsl */ `
uniform sampler2D map; uniform vec2 focus; uniform float strength, impact;
varying vec2 vUv;
void main() {
  vec2 d = vUv - focus;
  float edge = smoothstep(0.08, 0.55, length(d * vec2(1.0, 0.7))); // sharp where you're heading
  vec2 stepUv = d * strength * edge / 14.0;
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 14; i++) sum += texture2D(map, vUv - stepUv * float(i));
  vec3 color = sum.rgb / 14.0;
  if (impact > 0.) {
    vec2 lens = (vUv - .5) * vec2(1.12,1.);
    float rim = smoothstep(.20,.70,length(lens));
    float luma = dot(color, vec3(.2126,.7152,.0722));
    vec3 hot = mix(color,vec3(luma),.55);
    hot = (hot-.35)*1.52+.35 + vec3(.48,.295,.12)*(1.-rim);
    color = mix(color,hot,impact) * (1.-.78*rim*sqrt(impact));
  }
  gl_FragColor = vec4(color, 1.0);
}`;

// The scene always renders straight to the screen, as without blur; while fast, that frame is
// copied into a texture and drawn back blurred. (Rendering the scene into a render target instead
// would compile a second program for every material on the first fast frame: a visible stall.)
export function createSpeedBlur(renderer, { low = false, reducedMotion } = {}) {
  if (reducedMotion === undefined) reducedMotion = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let rush = 0, frame = null, quad = null, material = null, ortho = null, primed = false;
  const size = new THREE.Vector2(), focus = new THREE.Vector2(0.5, 0.5), origin = new THREE.Vector2();
  const scale = reducedMotion ? 0.5 : 1;

  function fit() { // the copy texture matches the drawing buffer
    renderer.getDrawingBufferSize(size);
    if (frame && frame.image.width === size.x && frame.image.height === size.y) return false;
    frame?.dispose();
    frame = new THREE.FramebufferTexture(size.x, size.y);
    material.uniforms.map.value = frame;
    return true;
  }
  function setup() {
    material = new THREE.ShaderMaterial({
      uniforms: { map: { value: null }, focus: { value: focus }, strength: { value: 0 }, impact: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: FRAG, depthTest: false, depthWrite: false, toneMapped: false,
    });
    quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    quad.frustumCulled = false;
    ortho = new THREE.Camera();
  }

  // set up and compile now, at load, so the first fast frame costs no more than any other
  if (!low && renderer?.compile) { setup(); renderer.compile(quad, ortho); }

  return {
    amount: () => rush,
    render(scene, camera, snapshot, dt, kick = 0, impact = 0) {
      const v = snapshot?.player?.velocity;
      rush = low || !v ? 0 : stepRush(rush, Math.hypot(v[0], v[1], v[2]), dt);
      renderer.render(scene, camera);
      if (low || !material) return;
      // the first frame (and after a resize) copies once anyway: the texture's GPU storage is
      // made now, not on the first fast frame
      const resized = fit();
      const speed = .11 * rush * scale;
      if (reducedMotion) impact = 0;
      material.uniforms.impact.value = impact;
      const pulse = reducedMotion ? 0 : .012 * kick + .034 * impact;
      if (!rush && !pulse && primed && !resized) return;
      renderer.copyFramebufferToTexture(frame, origin);
      primed = true;
      if (!rush && !pulse) return;
      if (pulse > speed) focus.set(.5, .5);
      else focusOf(v, camera, focus);
      material.uniforms.strength.value = Math.max(speed, pulse);
      const clear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.render(quad, ortho);
      renderer.autoClear = clear;
    },
    dispose() { frame?.dispose(); material?.dispose(); quad?.geometry.dispose(); },
  };
}
