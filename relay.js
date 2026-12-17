import { addAccents } from './src/chamber/accents.js';
import { createTool } from "./src/tool.js";
import { AgXToneMapping, Color, PCFSoftShadowMap, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { level } from './src/level.js';
import { createChamber } from './src/chamber/index.js';
import { createDispenser } from './src/chamber/dispenser.js';
import { createSimulation } from './src/sim/index.js';
import { createViews } from './src/views/index.js';
import { createHUD } from './src/hud.js';
import { createShotEffects } from './src/fx/shots.js';
import { createTether } from './src/fx/tether.js';
import { createLifecycleEffects } from './src/fx/lifecycle.js';

const renderer = new WebGLRenderer({ antialias: true });
const low = new URLSearchParams(location.search).has('lowq');
renderer.shadowMap.enabled = !low;
renderer.shadowMap.type = PCFSoftShadowMap;
renderer.toneMapping = AgXToneMapping;
renderer.toneMappingExposure = 1;
const canvas = renderer.domElement;
document.body.appendChild(canvas);
const scene = new Scene();
scene.background = new Color(0x121b21);
const camera = new PerspectiveCamera(70, 1, 0.025, 100);
const chamber = createChamber(scene, level, { renderer });
const dispenser = createDispenser(level, { low, materials: chamber.materials });
scene.add(dispenser.group);
const updateAccents = addAccents(chamber, level);
const sim = createSimulation(level);
const views = createViews(renderer, scene, camera, { low });
const hud = createHUD();
const tool = createTool(renderer, { low });
const shots = createShotEffects(scene, camera, { low });
const tether = createTether(scene, { low });
const lifecycle = createLifecycleEffects(scene, { cellMesh: chamber.cellMesh, level, low });
function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(low ? 0.75 : Math.min(devicePixelRatio, 1.5));
  renderer.setSize(innerWidth, innerHeight);
  views.resize(canvas.width, canvas.height);
}
resize();
window.addEventListener('resize', resize);

let active = false, dragMode = false, dragging = false;
let dx = 0, dy = 0, lastTime = 0, accumulator = 0;
const keys = new Set(), presses = [];
// Every simulation event of every tick since the last rendered frame, delivered once.
const frameEvents = [];
const dt = 1 / 120;
let message = '', until = 0;
function notify(text, ms = 1500) {
  message = text;
  until = performance.now() + ms;
}
function clearInput() {
  keys.clear();
  presses.length = 0;
  dx = dy = accumulator = 0;
  dragging = false;
}
function pause() {
  active = false;
  clearInput();
  if (document.pointerLockElement === canvas) document.exitPointerLock();
}
function dragFallback() {
  if (!active) return;
  dragMode = true;
  notify('Drag to look · Q / F to place links', 5000);
}
function start() {
  clearInput();
  active = true;
  dragMode = false;
  if (!canvas.requestPointerLock) return dragFallback();
  try { canvas.requestPointerLock()?.catch(dragFallback); }
  catch { dragFallback(); }
}
document.addEventListener('pointerlockerror', dragFallback);
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === canvas) dragMode = false;
  else if (!dragMode) pause();
});
window.addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('mousedown', e => {
  if (!active) {
    if (state.won) reset();
    start();
  } else if (dragMode) dragging = true;
  else if (e.button === 0 || e.button === 2) presses.push(e.button ? 'KeyF' : 'KeyQ');
});
window.addEventListener('mouseup', () => { dragging = false; });
window.addEventListener('mousemove', e => {
  if (active && (document.pointerLockElement === canvas || dragging)) {
    dx += e.movementX;
    dy += e.movementY;
  }
});
window.addEventListener('keydown', e => {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'Escape') return pause();
  if (e.code === 'KeyR') return reset();
  if (!active) return;
  keys.add(e.code);
  if (['KeyE','Space','KeyQ','KeyF'].includes(e.code)) presses.push(e.code);
});
window.addEventListener('keyup', e => keys.delete(e.code));
let state = sim.snapshot();
function reset() {
  sim.reset();
  state = sim.snapshot();
  clearInput();
  frameEvents.length = 0;
  until = 0;
}
const feedback = {
  button: 'Dispenser busy',
  invalid: 'Aim inside a clear white panel',
  blocked: 'Release the cell before firing',
  fall: 'Recovered at entrance',
  lost: 'Cell lost · delivering a replacement',
  powered: 'Exit powered',
};
function advance() {
  const edge = presses.shift();
  sim.step({
    moveX: Number(keys.has('KeyD')) - Number(keys.has('KeyA')),
    moveZ: Number(keys.has('KeyW')) - Number(keys.has('KeyS')),
    yawDelta: -dx * 0.002, pitchDelta: -dy * 0.002,
    usePressed: edge === 'KeyE', jumpPressed: edge === 'Space',
    fireSlot: edge === 'KeyQ' ? 0 : edge === 'KeyF' ? 1 : null,
    resetPressed: false,
  });
  dx = dy = 0;
  state = sim.snapshot();
  for (const event of state.events) {
    frameEvents.push(event);
    if (feedback[event.kind] && !(event.kind === 'button' && event.accepted)) notify(feedback[event.kind]);
    if (event.kind === 'fire') until = 0;
  }
}
function frame(now) {
  const elapsed = Math.min((now - lastTime) / 1000, 12 * dt);
  lastTime = now;
  if (active) {
    accumulator += elapsed;
    while (accumulator >= dt && !state.won) {
      advance();
      accumulator -= dt;
    }
    if (state.won) pause();
  }
  const frameInfo = { events: frameEvents, dt: active ? elapsed : 0, time: now / 1000 };
  chamber.update(state, frameInfo.dt);
  dispenser.update(state, frameInfo);
  lifecycle.update(state, frameInfo);
  updateAccents(state, frameInfo.dt);
  camera.position.fromArray(state.eye.position);
  camera.quaternion.fromArray(state.eye.quaternion);
  camera.updateMatrixWorld();
  shots.update(state, frameInfo, camera);
  tether.update(state, frameInfo, camera);
  views.render(state, frameInfo);
  if (active) tool.render(state, frameInfo, active);
  frameEvents.length = 0;
  hud.update(state, active, now < until ? message : '');
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
