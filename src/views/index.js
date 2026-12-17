import * as THREE from 'three';
import { mapPose } from '../sim/frames.js';

const colors = [0x29e8f1, 0xffac38];

export function createViews(renderer, scene, camera, opts = {}) {
  const root = new THREE.Group();
  root.name = 'Portal views';
  scene.add(root);
  const diskGeometry = new THREE.CircleGeometry(1, 96);
  const ringGeometry = new THREE.RingGeometry(1, 1.035, 96);
  const lineGeometry = new THREE.RingGeometry(1.055, 1.062, 96);
  const slots = colors.map((color, i) => {
    const group = new THREE.Group();
    root.add(group);
    const target = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    const faceMaterial = new THREE.ShaderMaterial({
      uniforms: {
        image: { value: target.texture },
        tint: { value: new THREE.Color(color) },
        linked: { value: 0 },
      },
      vertexShader: `
        varying vec4 screenPosition;
        varying vec2 localUV;
        void main() {
          localUV = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          screenPosition = gl_Position;
        }
      `,
      fragmentShader: `
        uniform sampler2D image;
        uniform vec3 tint;
        uniform float linked;
        varying vec4 screenPosition;
        varying vec2 localUV;
        void main() {
          vec2 p = localUV * 2.0 - 1.0;
          float edge = smoothstep(0.72, 1.0, length(p));
          vec3 closed = vec3(0.009, 0.015, 0.022) + tint * (0.035 + 0.12 * edge);
          vec2 screenUV = screenPosition.xy / screenPosition.w * 0.5 + 0.5;
          vec3 view = texture2D(image, clamp(screenUV, 0.0, 1.0)).rgb;
          gl_FragColor = vec4(mix(closed, view, linked), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      side: THREE.FrontSide,
    });
    const face = new THREE.Mesh(diskGeometry, faceMaterial);
    face.scale.y = 1.4;
    face.position.z = 0.008;
    group.add(face);
    const rimMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color),
      toneMapped: false,
      side: THREE.FrontSide,
    });
    const rim = new THREE.Mesh(ringGeometry, rimMaterial);
    rim.scale.y = 1.4;
    rim.position.z = 0.012;
    group.add(rim);
    const lineMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(0.65),
      toneMapped: false,
      side: THREE.FrontSide,
    });
    const line = new THREE.Mesh(lineGeometry, lineMaterial);
    line.scale.y = 1.4;
    line.position.z = 0.01;
    group.add(line);
    group.visible = false;
    return { group, target, faceMaterial, rimMaterial, lineMaterial };
  });
  const virtual = camera.clone();
  const size = new THREE.Vector2();
  function resize(width, height) {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    for (const slot of slots) slot.target.setSize(w, h);
  }
  renderer.getDrawingBufferSize(size);
  resize(size.x, size.y);

  // Portal passes render into a target (no tone mapping, linear output, different attachment
  // format) with one global clipping plane: a separate program, and on Metal a separate
  // pipeline, for every scene material. Compile them ahead of time and draw each once, and
  // again whenever the main pass grows new programs (HDRI arrival, late-loaded models),
  // so the first linked frame never compiles synchronously.
  const warmScene = new THREE.Scene();
  const warmPlanes = [new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)];
  const unculled = [];
  let warmedPrograms = -1, warmPending = false, warmToken = 0;
  function warm() {
    const programs = renderer.info.programs?.length ?? 0;
    if (programs === warmedPrograms) return;
    warmedPrograms = programs;
    const token = ++warmToken;
    const planesBefore = renderer.clippingPlanes;
    const main = renderer.compileAsync(scene, camera); // main-pass variants of the hidden portal materials
    scene.remove(root);
    try {
      renderer.clippingPlanes = warmPlanes;
      renderer.setRenderTarget(slots[0].target);
      renderer.render(warmScene, camera); // latches clipping state = 1 plane, allocates the target
      renderer.setRenderTarget(slots[1].target);
      renderer.render(warmScene, camera);
      var portal = renderer.compileAsync(scene, camera); // programs are created synchronously in here
    } finally {
      scene.add(root);
      renderer.clippingPlanes = planesBefore;
      renderer.setRenderTarget(null);
    }
    Promise.all([main, portal]).then(() => { if (token === warmToken) warmPending = true; });
  }
  // Runs inside render(), before the frame's real passes: one draw of everything, unculled,
  // into a 1-pixel canvas scissor and into a portal target with a clipping plane.
  function warmDraw() {
    warmPending = false;
    const planesBefore = renderer.clippingPlanes;
    const scissorTest = renderer.getScissorTest();
    const viewport = renderer.getViewport(new THREE.Vector4());
    const scissor = renderer.getScissor(new THREE.Vector4());
    const shown = slots.map((s) => s.group.visible);
    scene.traverse((o) => { if (o.frustumCulled) { o.frustumCulled = false; unculled.push(o); } });
    try {
      for (const s of slots) s.group.visible = true;
      renderer.setScissorTest(true);
      renderer.setScissor(0, 0, 1, 1);
      renderer.setViewport(0, 0, 1, 1);
      renderer.render(scene, camera);
      scene.remove(root);
      renderer.clippingPlanes = warmPlanes;
      renderer.setRenderTarget(slots[0].target);
      renderer.render(scene, camera);
    } finally {
      scene.add(root);
      slots.forEach((s, i) => { s.group.visible = shown[i]; });
      for (const o of unculled) o.frustumCulled = true;
      unculled.length = 0;
      renderer.clippingPlanes = planesBefore;
      renderer.setRenderTarget(null);
      renderer.setScissorTest(scissorTest);
      renderer.setScissor(scissor);
      renderer.setViewport(viewport);
    }
    warmedPrograms = renderer.info.programs.length;
  }

  function render(snapshot, frame = { events: [], dt: 0, time: 0 }) {
    if (warmPending) warmDraw();
    const portals = snapshot.slots || [];
    for (let i = 0; i < 2; i++) {
      const slot = slots[i], portal = portals[i];
      slot.group.visible = !!portal?.pose;
      if (!portal?.pose) continue;
      slot.group.position.fromArray(portal.pose.position);
      slot.group.quaternion.fromArray(portal.pose.quaternion);
      slot.faceMaterial.uniforms.linked.value = portals[1-i]?.pose ? 1 : 0;
    }
    root.visible = false;
    const targetBefore = renderer.getRenderTarget();
    const planesBefore = renderer.clippingPlanes;
    const xrBefore = renderer.xr.enabled;
    try {
      renderer.xr.enabled = false;
      if (portals[0]?.pose && portals[1]?.pose) {
        camera.updateMatrixWorld(true);
        const worldPosition = camera.getWorldPosition(new THREE.Vector3()).toArray();
        const worldQuaternion = camera.getWorldQuaternion(new THREE.Quaternion()).toArray();
        for (let i = 0; i < 2; i++) {
          const exit = portals[1-i].pose;
          const mapped = mapPose(portals[i].pose, exit, {
            position: worldPosition, quaternion: worldQuaternion,
          });
          virtual.position.fromArray(mapped.position);
          virtual.quaternion.fromArray(mapped.quaternion);
          virtual.projectionMatrix.copy(camera.projectionMatrix);
          virtual.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
          virtual.updateMatrixWorld(true);
          const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(
            new THREE.Quaternion().fromArray(exit.quaternion));
          const point = new THREE.Vector3().fromArray(exit.position).addScaledVector(normal, 0.002);
          renderer.clippingPlanes = [new THREE.Plane().setFromNormalAndCoplanarPoint(normal, point)];
          renderer.setRenderTarget(slots[i].target);
          renderer.render(scene, virtual);
        }
      }
    } finally {
      renderer.clippingPlanes = planesBefore;
      renderer.setRenderTarget(targetBefore);
      renderer.xr.enabled = xrBefore;
      root.visible = true;
    }
    renderer.render(scene, camera);
    warm();
  }
  function dispose() {
    scene.remove(root);
    for (const slot of slots) {
      slot.target.dispose();
      slot.faceMaterial.dispose();
      slot.rimMaterial.dispose();
      slot.lineMaterial.dispose();
    }
    diskGeometry.dispose();
    ringGeometry.dispose();
    lineGeometry.dispose();
  }
  return { render, resize, dispose };
}
