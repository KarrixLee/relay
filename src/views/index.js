import * as THREE from 'three';
import { mapPose } from '../sim/frames.js';
import { createCapMaterial, createFaceMaterial, createRimMaterial, createSparkGeometry, createSparkMaterial, AXES } from './materials.js';
import { createSlotTimeline, trackSlot, sample, LINK } from './timeline.js';
import { createSpeedBlur } from '../fx/speedBlur.js';

const colors = [0x29e8f1, 0xffac38];
// Offsets off the host plane (metres). The face covers the wall; effects sit just above it.
const FACE_Z = 0.008, RIM_Z = 0.012, CLIP_Z = 0.002;

export function createViews(renderer, scene, camera, opts = {}) {
  const low = !!opts.low;
  const speedBlur = createSpeedBlur(renderer, { low });
  const root = new THREE.Group();
  root.name = 'Portal views';
  scene.add(root);
  const faceGeometry = new THREE.CircleGeometry(1, 128).scale(AXES[0], AXES[1], 1);
  // Reaches ~0.7 m past the edge: room for the shock ring and the formation wash on the wall.
  const rimGeometry = new THREE.CircleGeometry(1.7, 128).scale(AXES[0], AXES[1], 1);
  const sparkGeometry = createSparkGeometry(low ? 32 : 96);
  const capGeometry = new THREE.PlaneGeometry(2, 2);
  const disposables = [faceGeometry, rimGeometry, sparkGeometry, capGeometry];

  const slots = colors.map((color, i) => {
    const group = new THREE.Group();
    group.name = `portal.${i}`;
    root.add(group);
    const target = new THREE.WebGLRenderTarget(1, 1, {
      // Mipmapped: the face's edge blur samples raised LODs.
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
      // Keep >1 highlights for the face's tone mapping so both sides share one exposure.
      type: low ? THREE.UnsignedByteType : THREE.HalfFloatType,
      depthBuffer: true,
    });
    // A scissor alone still rebuilds the entire mip chain. A second fixed
    // surface fits distant apertures at native pixel density.
    const tile = target.clone();
    const faceMaterial = createFaceMaterial(target.texture, color, low);
    const face = new THREE.Mesh(faceGeometry, faceMaterial);
    face.position.z = FACE_Z;
    const rimMaterial = createRimMaterial(color, low, i * 0.37);
    const rim = new THREE.Mesh(rimGeometry, rimMaterial);
    rim.position.z = RIM_Z;
    const sparkMaterial = createSparkMaterial(color);
    const sparks = new THREE.Points(sparkGeometry, sparkMaterial);
    group.add(face, rim, sparks);
    group.visible = false;
    const capMaterial = createCapMaterial(target.texture);
    const cap = new THREE.Mesh(capGeometry, capMaterial);
    cap.name = `portal.${i}.cap`;
    cap.frustumCulled = false;
    cap.visible = false;
    root.add(cap);
    // Pooled ghost: the previous opening collapsing at its old pose.
    const ghost = new THREE.Group();
    ghost.name = `portal.${i}.ghost`;
    const ghostMaterial = createRimMaterial(color, low, i * 0.37 + 0.5);
    const ghostRim = new THREE.Mesh(rimGeometry, ghostMaterial);
    ghostRim.position.z = RIM_Z;
    ghost.add(ghostRim);
    ghost.visible = false;
    root.add(ghost);
    disposables.push(target, tile, faceMaterial, rimMaterial, sparkMaterial, ghostMaterial, capMaterial);
    return {
      group, ghost, cap, target, tile, pass: target, face, sparks, faceMaterial, rimMaterial, sparkMaterial, ghostMaterial, capMaterial,
      timeline: createSlotTimeline(), sample: {}, link: 0,
    };
  });

  const virtual = camera.clone();
  const size = new THREE.Vector2();
  function resize(width, height) {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    for (const slot of slots) {
      slot.target.setSize(w, h);
      // Portrait bias fits the upright portal next to a gel grate, including
      // its blur padding. Align dimensions to the largest sampled mip block.
      const short = Math.min(w, h);
      slot.tile.setSize(Math.min(w, 16 * Math.ceil(short * .5 / 16)),
        Math.min(h, 16 * Math.ceil(short * .6 / 16)));
      slot.faceMaterial.uniforms.texel.value.set(1 / w, 1 / h);
      slot.capMaterial.uniforms.texel.value.set(1 / w, 1 / h);
      slot.sparkMaterial.uniforms.viewportHeight.value = h;
    }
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
  const savedViewport = new THREE.Vector4(), savedScissor = new THREE.Vector4();
  let warmedPrograms = -1, warmPending = false, warmToken = 0;
  function warm(mainReady = false) {
    const programs = renderer.info.programs?.length ?? 0;
    if (programs === warmedPrograms) return;
    warmedPrograms = programs;
    const token = ++warmToken;
    const planesBefore = renderer.clippingPlanes;
    const main = mainReady ? null : renderer.compileAsync(scene, camera); // main-pass variants of the hidden portal materials
    let portal;
    scene.remove(root);
    try {
      renderer.clippingPlanes = warmPlanes;
      for (const slot of slots) {
        renderer.setRenderTarget(slot.tile);
        renderer.setRenderTarget(slot.target);
        renderer.render(warmScene, camera); // latches clipping state = 1 plane, allocates the target
      }
      portal = renderer.compileAsync(scene, camera); // programs are created synchronously in here
    } finally {
      scene.add(root);
      renderer.clippingPlanes = planesBefore;
      renderer.setRenderTarget(null);
    }
    return Promise.all([main, portal]).then(() => {
      if (token !== warmToken) return;
      warmedPrograms = renderer.info.programs?.length ?? 0;
      warmPending = true;
    });
  }
  // Runs inside render(), before the frame's real passes: one draw of everything, unculled,
  // into a 1-pixel canvas scissor and into a portal target with a clipping plane.
  function warmDraw() {
    warmPending = false;
    const planesBefore = renderer.clippingPlanes;
    const scissorTest = renderer.getScissorTest();
    renderer.getViewport(savedViewport);
    renderer.getScissor(savedScissor);
    // A zero-count batch skips the driver draw, deferring first use to
    // the exact frame the barrier bursts. Warm one instance offscreen.
    const emptyBatches=[];
    scene.traverse((o) => {
      if (o.frustumCulled) { o.frustumCulled = false; unculled.push(o); }
      if (o.userData.warmInstance && !o.count) { emptyBatches.push(o); o.count=1; }
    });
    try {
      for (const s of slots) s.group.visible = s.ghost.visible = s.cap.visible = true;
      renderer.setScissorTest(true);
      renderer.setScissor(0, 0, 1, 1);
      renderer.setViewport(0, 0, 1, 1);
      renderer.render(scene, camera);
      scene.remove(root);
      renderer.clippingPlanes = warmPlanes;
      renderer.setRenderTarget(slots[0].target);
      // Binding a target restores its full viewport and disables the canvas scissor.
      renderer.setScissorTest(true);
      renderer.setScissor(0, 0, 1, 1);
      renderer.setViewport(0, 0, 1, 1);
      renderer.render(scene, camera);
    } finally {
      scene.add(root);
      for (const s of slots) s.group.visible = s.ghost.visible = s.cap.visible = false; // render() sets them next
      for (const o of emptyBatches) o.count=0;
      for (const o of unculled) o.frustumCulled = true;
      unculled.length = 0;
      renderer.clippingPlanes = planesBefore;
      renderer.setRenderTarget(null);
      renderer.setScissorTest(scissorTest);
      renderer.setScissor(savedScissor);
      renderer.setViewport(savedViewport);
    }
    warmedPrograms = renderer.info.programs.length;
  }

  // Per-frame scratch; render() allocates nothing of its own.
  const eyePosition = [0, 0, 0], eyeQuaternion = [0, 0, 0, 1];
  const eyePose = { position: eyePosition, quaternion: eyeQuaternion };
  const v3 = new THREE.Vector3(), q4 = new THREE.Quaternion(), normal = new THREE.Vector3();
  const plane = new THREE.Plane(), planes = [plane];
  const frustum = new THREE.Frustum(), viewProjection = new THREE.Matrix4();
  const bounds = new THREE.Sphere();
  let lastTime = null;

  // Is the entry face worth a pass: in front of the eye's side and inside the main frustum?
  function needsPass(pose) {
    normal.set(0, 0, 1).applyQuaternion(q4.fromArray(pose.quaternion));
    v3.fromArray(pose.position);
    camera.getWorldPosition(bounds.center);
    if (normal.dot(bounds.center.sub(v3)) < -0.05) return false;
    bounds.center.copy(v3);
    bounds.radius = AXES[1] * 1.08;
    return frustum.intersectsSphere(bounds);
  }

  // Project the four corners of the entry rectangle. Narrowing the virtual
  // frustum and viewport together preserves screen UVs at full resolution.
  // The scissor also bounds clears. A face crossing the near plane needs
  // the full target because the cap can cover the whole screen.
  const corner = new THREE.Vector4(), crop = new THREE.Matrix4();
  function framePortal(slot) {
    const target = slot.target;
    const {width:w, height:h} = target;
    const extent = slot.face.scale.x;
    const u = slot.faceMaterial.uniforms;
    slot.pass = target;
    u.image.value = target.texture;
    u.sampleRect.value.set(1,1,0,0);
    let left = w, bottom = h, right = 0, top = 0;
    virtual.projectionMatrix.copy(camera.projectionMatrix);
    virtual.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    target.viewport.set(0, 0, w, h);
    target.scissorTest = false;
    if (slot.cap.visible) return true;
    for (let i = 0; i < 4; i++) {
      v3.set((i & 1 ? 1 : -1) * AXES[0] * extent,
        (i & 2 ? 1 : -1) * AXES[1] * extent, FACE_Z)
        .applyQuaternion(slot.group.quaternion).add(slot.group.position);
      corner.set(v3.x,v3.y,v3.z,1).applyMatrix4(viewProjection);
      if (corner.w <= camera.near) return true;
      const x = (.5 + .5 * corner.x / corner.w) * w;
      const y = (.5 + .5 * corner.y / corner.w) * h;
      left = Math.min(left,x); right = Math.max(right,x);
      bottom = Math.min(bottom,y); top = Math.max(top,y);
    }
    if (left >= w || bottom >= h || right <= 0 || top <= 0) return false;
    // Edge refraction and blur reach 3% of each axis, plus mip filtering.
    const x = Math.max(0, Math.floor(left - .03*w - 24));
    const y = Math.max(0, Math.floor(bottom - .03*h - 24));
    const width = Math.min(w, Math.ceil(right + .03*w + 24)) - x;
    const height = Math.min(h, Math.ceil(top + .03*h + 24)) - y;
    if (width === w && height === h) return true;
    // Keep the tile within the screen so clamp-to-edge still works when
    // refraction taps cross a screen edge. Align interior origins to LOD 4
    // blocks to avoid shimmer from a moving mip grid.
    const tile = slot.tile, tw = tile.width, th = tile.height;
    const ox = Math.min(w-tw, x & ~15), oy = Math.min(h-th, y & ~15);
    if (x+width <= ox+tw && y+height <= oy+th) {
      slot.pass = tile;
      u.image.value = tile.texture;
      u.sampleRect.value.set(w/tw,h/th,-ox/tw,-oy/th);
    }
    const pass = slot.pass;
    pass.viewport.set(pass === tile ? x-ox : x, pass === tile ? y-oy : y, width,height);
    pass.scissor.copy(pass.viewport);
    pass.scissorTest = true;
    crop.set(w/width,0,0,(w-2*x-width)/width,
      0,h/height,0,(h-2*y-height)/height,
      0,0,1,0, 0,0,0,1);
    virtual.projectionMatrix.premultiply(crop);
    virtual.projectionMatrixInverse.copy(virtual.projectionMatrix).invert();
    return true;
  }

  // The near cap is only needed while the eye is within a few centimetres of the face plane.
  function updateCap(slot, pose, open) {
    const u = slot.capMaterial.uniforms;
    q4.fromArray(pose.quaternion);
    u.normal.value.set(0, 0, 1).applyQuaternion(q4);
    u.right.value.set(1, 0, 0).applyQuaternion(q4);
    u.up.value.set(0, 1, 0).applyQuaternion(q4);
    u.center.value.fromArray(pose.position).addScaledVector(u.normal.value, FACE_Z);
    u.reach.value = camera.near * 1.5;
    u.open.value = open;
    camera.getWorldPosition(v3).sub(u.center.value);
    const d = v3.dot(u.normal.value);
    slot.cap.visible = d > -0.01 && d < camera.near * 2 + 0.01;
    if (slot.cap.visible) u.inverseViewProjection.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
  }

  function render(snapshot, frame = { events: [], dt: 0, time: 0 }) {
    if (warmPending) warmDraw();
    const portals = snapshot.slots || [];
    const time = frame.time ?? 0;
    const step = lastTime === null ? 0 : Math.min(Math.max(time - lastTime, 0), 0.1);
    lastTime = time;
    for (let i = 0; i < 2; i++) {
      const slot = slots[i], portal = portals[i];
      const change = trackSlot(slot.timeline, portal, time);
      const s = sample(slot.timeline, time, slot.sample);
      const present = !!portal?.pose;
      slot.group.visible = present && s.open > 0;
      slot.ghost.visible = s.ghostActive && s.ghostScale > 0;
      if (slot.ghost.visible) {
        slot.ghost.position.fromArray(slot.timeline.ghost.position);
        slot.ghost.quaternion.fromArray(slot.timeline.ghost.quaternion);
        const u = slot.ghostMaterial.uniforms;
        u.time.value = time;
        u.open.value = s.ghostScale;
        u.speed.value = s.ghostSpeed;
        u.fill.value = Math.sin(Math.PI * s.ghostProgress);
        u.surge.value = 0.6 * s.ghostProgress;
        u.intensity.value = 1 - s.ghostProgress * s.ghostProgress;
      }
      const linked = present && !!portals[1 - i]?.pose;
      slot.cap.visible = false;
      // A new opening is live from its first pixel; an existing one fades in when its partner lands.
      slot.link = !linked ? 0 : change === 'none' ? Math.min(1, slot.link + step / LINK) : 1;
      if (!present) continue;
      slot.group.position.fromArray(portal.pose.position);
      slot.group.quaternion.fromArray(portal.pose.quaternion);
      // Face and motes scale with the opening; the rim stays unscaled and places its edge itself.
      slot.face.scale.set(s.open, s.open, 1);
      slot.sparks.scale.set(s.open, s.open, 1);
      const f = slot.faceMaterial.uniforms, r = slot.rimMaterial.uniforms, p = slot.sparkMaterial.uniforms;
      f.linked.value = slot.link; // a fresh link fades in from the closed face
      f.time.value = r.time.value = p.time.value = time;
      f.surge.value = r.surge.value = s.surge;
      r.burst.value = p.burst.value = s.burst;
      r.open.value = s.open;
      r.speed.value = s.openSpeed;
      r.flash.value = s.flash;
      r.wash.value = s.wash;
      r.shock.value = s.shock;
      r.shockSpeed.value = s.shockSpeed;
      r.intensity.value = p.intensity.value = linked ? 1 : 0.8;
    }
    root.visible = false;
    const targetBefore = renderer.getRenderTarget();
    const planesBefore = renderer.clippingPlanes;
    const xrBefore = renderer.xr.enabled;
    const shadowAuto = renderer.shadowMap.autoUpdate;
    try {
      renderer.xr.enabled = false;
      if (portals[0]?.pose && portals[1]?.pose) {
        camera.updateMatrixWorld(true);
        viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(viewProjection);
        camera.getWorldPosition(v3).toArray(eyePosition);
        camera.getWorldQuaternion(q4).toArray(eyeQuaternion);
        for (let i = 0; i < 2; i++) {
          if (!slots[i].group.visible || !needsPass(portals[i].pose)) continue;
          updateCap(slots[i], portals[i].pose, slots[i].face.scale.x);
          if (!framePortal(slots[i])) continue;
          const exit = portals[1 - i].pose;
          const mapped = mapPose(portals[i].pose, exit, eyePose);
          virtual.position.fromArray(mapped.position);
          virtual.quaternion.fromArray(mapped.quaternion);
          virtual.updateMatrixWorld(true);
          normal.set(0, 0, 1).applyQuaternion(q4.fromArray(exit.quaternion));
          v3.fromArray(exit.position).addScaledVector(normal, CLIP_Z);
          plane.setFromNormalAndCoplanarPoint(normal, v3);
          renderer.clippingPlanes = planes;
          renderer.setRenderTarget(slots[i].pass);
          renderer.render(scene, virtual);
          // The shadow maps are view-independent: draw them once per frame, not once per pass.
          renderer.shadowMap.autoUpdate = false;
        }
      }
    } finally {
      renderer.clippingPlanes = planesBefore;
      renderer.setRenderTarget(targetBefore);
      renderer.xr.enabled = xrBefore;
      root.visible = true;
    }
    try {
      speedBlur.render(scene, camera, snapshot, step, frame.kick, frame.impact);
    } finally {
      renderer.shadowMap.autoUpdate = shadowAuto;
    }
    warm();
  }

  function dispose() {
    scene.remove(root);
    for (const d of disposables) d.dispose();
    speedBlur.dispose();
  }
  return { render, resize, dispose, preparePortals: () => warm(true) };
}
