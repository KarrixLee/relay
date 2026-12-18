import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { level } from '../../src/level.js';
import { hostFrame } from '../../src/sim/frames.js';
import { createViews } from '../../src/views/index.js';
import {
  FORM, COLLAPSE, BURST, SHOCK_REACH, openScale, collapseScale, openSpeed, collapseSpeed,
  shockRadius, shockSpeed, wash, flash, createSlotTimeline, trackSlot, sample,
} from '../../src/views/timeline.js';

const [A, B, C] = level.hosts;
let revision = 0;
const slot = (h) => ({ hostId: h.id, revision: ++revision, host: h, pose: hostFrame(h) });

test('opening grows from a point with a small overshoot and settles on 1', () => {
  assert.equal(openScale(0), 0);
  assert.equal(openScale(FORM), 1);
  assert.equal(openScale(10), 1);
  let peak = 0;
  for (let t = 0; t <= FORM; t += FORM / 200) peak = Math.max(peak, openScale(t));
  assert.ok(peak > 1.02 && peak < 1.1, `overshoot ${peak}`);
  assert.ok(openScale(FORM * 0.25) > 0.5, 'energetic start');
});

test('collapse shrinks monotonically from 1 to exactly 0', () => {
  assert.equal(collapseScale(0), 1);
  assert.equal(collapseScale(COLLAPSE), 0);
  let last = 1;
  for (let t = 0; t <= COLLAPSE; t += COLLAPSE / 100) {
    const s = collapseScale(t);
    assert.ok(s <= last + 1e-12);
    last = s;
  }
});

test('ring speeds are the true rates of the ring radii (they drive the motion blur)', () => {
  const h = 1e-5;
  const rate = (f, t) => (f(t + h) - f(t - h)) / (2 * h);
  for (const t of [0.01, 0.08, 0.15, 0.25]) assert.ok(Math.abs(rate(openScale, t) - openSpeed(t)) < 1e-3);
  for (const t of [0.02, 0.1, 0.2, 0.28]) assert.ok(Math.abs(rate(collapseScale, t) - collapseSpeed(t)) < 1e-3);
  for (const t of [0.02, 0.2, 0.4]) assert.ok(Math.abs(rate(shockRadius, t) - shockSpeed(t)) < 1e-3);
  assert.equal(openSpeed(FORM), 0, 'sharp once at rest');
  assert.ok(openSpeed(0) > openSpeed(FORM / 2), 'fastest (most smeared) at the start');
  assert.equal(shockRadius(0), 0);
  assert.equal(shockRadius(BURST), SHOCK_REACH);
  assert.equal(shockSpeed(BURST), 0);
});

test('formation wash blooms early and settles; the rim flash is a short spike', () => {
  let peak = 0, at = 0;
  for (let t = 0; t < 1.5; t += 0.005) if (wash(t) > peak) { peak = wash(t); at = t; }
  assert.ok(at > 0.03 && at < 0.15, `wash peaks at ${at}`);
  assert.ok(wash(1.5) < 0.02 * peak, 'settles');
  assert.equal(wash(-0.1), 0);
  assert.ok(flash(0.1) > 0.99 && flash(0.3) < 0.01 && flash(0) < 0.07);
});

test('timeline detects placement, replacement and removal from snapshots alone', () => {
  const tl = createSlotTimeline();
  assert.equal(trackSlot(tl, null, 0), 'none');
  const first = slot(A);
  assert.equal(trackSlot(tl, first, 1), 'placed');
  assert.equal(trackSlot(tl, { ...first, pose: hostFrame(A) }, 1.1), 'none'); // fresh arrays, same opening
  let s = sample(tl, 1 + FORM / 2);
  assert.ok(s.open > 0 && s.open < 1.1 && !s.ghostActive && s.burst === 1);
  assert.equal(sample(tl, 1 + FORM).open, 1);

  assert.equal(trackSlot(tl, slot(B), 3), 'replaced');
  assert.deepEqual(tl.ghost.position, A.center, 'ghost collapses at the OLD pose');
  s = sample(tl, 3 + COLLAPSE / 2);
  assert.ok(s.ghostActive && s.ghostScale > 0 && s.ghostScale < 1);
  assert.ok(sample(tl, 3 + BURST / 2).burst < 1, 'replacement burst runs');
  assert.ok(!sample(tl, 3 + COLLAPSE + 0.01).ghostActive);

  assert.equal(trackSlot(tl, null, 5), 'removed');
  assert.deepEqual(tl.ghost.position, B.center);
  assert.equal(sample(tl, 5).open, 0);
  assert.ok(sample(tl, 5.1).ghostActive);
});

// Enough of WebGLRenderer for createViews to run without a GL context.
function stubRenderer() {
  const calls = [];
  const r = {
    info: { programs: [] },
    xr: { enabled: false },
    shadowMap: { autoUpdate: true },
    clippingPlanes: [],
    target: null,
    getDrawingBufferSize: (v) => v.set(640, 360),
    getRenderTarget: () => r.target,
    setRenderTarget: (t) => { r.target = t; },
    render: (scene, camera) => calls.push({
      target: r.target, planes: r.clippingPlanes.map((p) => p.clone()), camera,
      shadows: r.shadowMap.autoUpdate,
    }),
    compileAsync: () => Promise.resolve(),
    getScissorTest: () => false, setScissorTest() {},
    getViewport: (v) => v.set(0, 0, 640, 360), setViewport() {},
    getScissor: (v) => v.set(0, 0, 640, 360), setScissor() {},
  };
  return { renderer: r, calls };
}

function setup() {
  const { renderer, calls } = stubRenderer();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.025, 100);
  camera.position.set(A.center[0], 1.62, A.center[2] + 3);
  camera.lookAt(...A.center);
  camera.updateMatrixWorld();
  const views = createViews(renderer, scene, camera);
  return { renderer, calls, scene, camera, views };
}

const count = (root) => { let n = 0; root.traverse(() => n++); return n; };

test('effect pools never grow, whatever the placement churn', () => {
  const { scene, views } = setup();
  const root = scene.getObjectByName('Portal views');
  const before = count(root);
  const hosts = [A, B, C];
  for (let i = 0; i < 300; i++) {
    const slots = [slot(hosts[i % 3]), i % 5 ? slot(hosts[(i + 1) % 3]) : null];
    views.render({ slots }, { events: [], dt: 1 / 60, time: i / 60 });
  }
  assert.equal(count(root), before);
  let points = 0;
  root.traverse((o) => {
    if (!o.isPoints) return;
    points++;
    assert.ok(o.geometry.attributes.position.count <= 96);
  });
  assert.equal(points, 2);
});

test('linked frame renders both views with one clipping plane on the exit, then restores state', async () => {
  const { renderer, calls, views, camera } = setup();
  const planesBefore = renderer.clippingPlanes;
  const pair = [slot(A), slot(B)];
  views.render({ slots: pair }, { events: [], dt: 1 / 60, time: 1 }); // placed: zero size, warm-up
  await new Promise((r) => setTimeout(r, 0)); // let the async warm-up settle
  views.render({ slots: pair }, { events: [], dt: 1 / 60, time: 2 }); // warm draw runs here
  calls.length = 0;
  views.render({ slots: pair }, { events: [], dt: 1 / 60, time: 2.1 });
  const passes = calls.filter((c) => c.target);
  assert.equal(passes.length, 2); // both faces are on screen
  const [plane] = passes[0].planes;
  assert.equal(passes[0].planes.length, 1);
  assert.ok(Math.abs(plane.distanceToPoint(new THREE.Vector3(...B.center)) + 0.002) < 1e-9, 'clip just in front of the exit');
  assert.equal(passes[0].shadows, true, 'first pass draws shadows');
  const main = calls[calls.length - 1];
  assert.equal(main.target, null);
  assert.equal(main.camera, camera);
  assert.equal(main.shadows, false, 'main pass reuses the shadow map');
  assert.equal(renderer.clippingPlanes, planesBefore);
  assert.equal(renderer.shadowMap.autoUpdate, true);
  assert.equal(renderer.target, null);

  // Facing away from both openings: no portal passes at all.
  calls.length = 0;
  camera.lookAt(camera.position.x, camera.position.y, camera.position.z + 1);
  camera.updateMatrixWorld();
  views.render({ slots: pair }, { events: [], dt: 1 / 60, time: 1.1 });
  assert.equal(calls.filter((c) => c.target).length, 0);
});

test('dispose releases every geometry, material and render target', () => {
  const { scene, views } = setup();
  const root = scene.getObjectByName('Portal views');
  const owned = new Set();
  root.traverse((o) => {
    if (o.geometry) owned.add(o.geometry);
    if (o.material) owned.add(o.material);
    for (const u of Object.values(o.material?.uniforms || {})) {
      if (u.value?.isTexture) owned.add(u.value);
    }
  });
  const released = new Set();
  for (const d of owned) {
    if (d.isTexture) d.renderTarget.addEventListener('dispose', () => released.add(d));
    else d.addEventListener('dispose', () => released.add(d));
  }
  views.dispose();
  assert.equal(scene.getObjectByName('Portal views'), undefined);
  for (const d of owned) assert.ok(released.has(d), `${d.type} ${d.name || ''} not disposed`);
});

test('startup prepares only clipped variants after the main scene has compiled', async () => {
  const { renderer, views, camera } = setup();
  const variants = [];
  renderer.compileAsync = async () => { variants.push(renderer.clippingPlanes.length); };
  await views.preparePortals();
  assert.equal(renderer.target, null);
  assert.equal(renderer.clippingPlanes.length, 0);
  views.render({ slots: [null, null] });
  views.render({ slots: [null, null] });
  assert.deepEqual(variants, [1]);
  assert.equal(camera.isPerspectiveCamera, true);
  views.dispose();
});

test('portal viewport preserves off-axis pixels and expands at a crossing', () => {
  const { renderer, views, camera } = setup();
  const pair = [slot(A), slot(B)];
  let time=0;
  const render = () => views.render({slots:pair},{events:[],dt:1/60,time:(time+=1/60)});
  camera.position.set(A.center[0]+5,1.8,A.center[2]);
  camera.lookAt(A.center[0],1,A.center[2]+1);
  for(let i=0;i<25;i++)render();
  const passes=[];
  renderer.render=(_,virtual)=>{
    if(!renderer.target)return;
    const {viewport,scissor,scissorTest}=renderer.target;
    const point=new THREE.Vector3(.35,.1,-3);
    const projected=point.clone().applyMatrix4(virtual.projectionMatrix);
    const full=point.applyMatrix4(camera.projectionMatrix);
    assert.ok(Math.abs(viewport.x+(1+projected.x)*viewport.z/2-(1+full.x)*320)<1e-6);
    assert.ok(Math.abs(viewport.y+(1+projected.y)*viewport.w/2-(1+full.y)*180)<1e-6);
    if(scissorTest)assert.ok(scissor.equals(viewport));
    passes.push(viewport.toArray());
  };
  render();
  assert.ok(passes[0][2]<320 && passes[0][3]<240);
  passes.length=0;
  camera.position.set(A.center[0]+.015,A.center[1],A.center[2]);
  camera.lookAt(...A.center);
  render();
  assert.deepEqual(passes[0],[0,0,640,360]);
  views.dispose();
});

test('distant portals reuse compact mip targets at native density, then restore full coverage', () => {
  const { renderer, scene, views, camera } = setup();
  const pair = [slot(A), slot(B)];
  const face = scene.getObjectByName('portal.0').children[0].material.uniforms;
  const cap = scene.getObjectByName('portal.0.cap').material.uniforms;
  const w=2880, h=1800;
  views.resize(w,h);
  let time=0;
  const draw = distance => {
    camera.position.set(A.center[0]+distance,A.center[1],A.center[2]);
    camera.lookAt(A.center[0], A.center[1], A.center[2]+distance*.22);
    views.render({slots:pair},{events:[],dt:1/60,time:time++});
  };
  draw(12);
  const full = cap.image.value;
  let checks=0;
  renderer.render=(_,virtual)=>{
    const target=renderer.target;
    if(!target || target.texture!==face.image.value) return;
    const {viewport:v}=target;
    const r=face.sampleRect.value;
    const p=new THREE.Vector3(.1,.1,-3);
    const uv=p.clone().applyMatrix4(camera.projectionMatrix);
    const cropped=p.applyMatrix4(virtual.projectionMatrix);
    assert.ok(Math.abs(v.x+(1+cropped.x)*v.z/2-((1+uv.x)*r.x/2+r.z)*target.width)<1e-6);
    assert.ok(Math.abs(v.y+(1+cropped.y)*v.w/2-((1+uv.y)*r.y/2+r.w)*target.height)<1e-6);
    assert.equal(r.x*target.width,w);
    assert.equal(r.y*target.height,h);
    checks++;
  };
  draw(12);
  const tile=face.image.value;
  assert.ok(tile.generateMipmaps && tile.image.width*tile.image.height < .2*w*h);
  assert.notEqual(tile,full);
  let disposals=0;
  tile.renderTarget.addEventListener('dispose',()=>disposals++);
  draw(.015);
  assert.equal(face.image.value,full);
  assert.deepEqual(face.sampleRect.value.toArray(),[1,1,0,0]);
  draw(9);
  assert.equal(face.image.value,tile);
  assert.equal(checks,3);
  assert.equal(disposals,0);
  views.dispose();
  assert.equal(disposals,1);
});
