import { createAtmosphere } from './src/chamber/atmosphere.js';
import { createService } from './src/chamber/service.js';
import { addAccents } from './src/chamber/accents.js';
import { createTool } from "./src/tool.js";
import { AgXToneMapping, Color, DefaultLoadingManager, PCFSoftShadowMap, PerspectiveCamera, Quaternion, Scene, WebGLRenderer } from 'three';
import { level as spillway } from './src/level.js';
import { level as breach } from './src/level2.js';
import { createBlockout } from './src/chamber/blockout.js';
import { level as lockdown } from './src/level3.js';
import { createLockdown } from './src/chamber/lockdown.js';
import { createSpace } from './src/chamber/space.js';
import { createBreachProps } from './src/chamber/breachProps.js';
import { createSwing } from './src/chamber/swing.js';
import { createVoice } from './src/audio/voice.js';
import { createLaunchPads } from './src/chamber/launchPad.js';
import { createBeamEffects } from './src/fx/beam.js';
import { createPaintEffects } from './src/fx/paint.js';
import { createScreenEffects } from './src/fx/screen.js';
import { createChamber } from './src/chamber/index.js';
import { createDispenser } from './src/chamber/dispenser.js';
import { createSignage } from './src/chamber/signage.js';
import { createSimulation } from './src/sim/index.js';
import { createViews } from './src/views/index.js';
import { createHUD } from './src/hud.js';
import { createShotEffects } from './src/fx/shots.js';
import { createTether } from './src/fx/tether.js';
import { createLifecycleEffects } from './src/fx/lifecycle.js';
import { createLifts } from './src/chamber/lift.js';
import { createLiftEffects } from './src/fx/lift.js';
import { runOver } from './src/sim/lift.js';
import { createStory } from './src/story.js';
import { zoneAt } from './src/level.js';
import { loadSettings, createSettingsPanel, createFpsMeter, installReducedMotion } from './src/settings.js';

// One chamber per page: ?chamber=2 loads Breach. Moving on reloads the page behind the loading
// screen, so the browser frees the previous chamber's textures, geometry and shaders.
const CHAMBERS = [
  { level: spillway, title: 'Spillway', brief: 'Orientation. Link two white panels, fetch the energy cell and power the exit.',
    done: 'Orientation complete. The cell is in place and the exit is powered.', preview: { position: [-6.5, 3.4, 4.2], target: [6, 2.2, -6] }, // from the bay's gallery corner: hall, trench, booth, landing
    // one instruction per tutorial space (src/level.js zones)
    objective: ({ slots, held, powered, cell, dispenser, player }) => {
      const zone = zoneAt(spillway, player.position), both = slots[0] && slots[1];
      if (powered) return 'Exit powered. Go through the door to the lift.';
      if (zone === 'lobby' || zone === 'lab') return both ? 'Walk into the lower white panel.' : 'Fire portals at both white panels (left and right click).';
      if (zone === 'gallery') return 'Drop down into the cell bay at the end of the gallery.';
      if (held) return 'Carry the cell through the portal and set it on the plate.';
      if (cell?.phase === 'tube' || dispenser?.state === 'stocked') return 'Press the button (E) to release the energy cell.';
      return slots.some((x) => x?.hostId === 'A') && slots.some((x) => x?.hostId === 'B')
        ? 'Pick up the cell (E) and walk through the panel.' : 'Link the bay panel with the panel across the trench.';
    } },
  { level: breach, title: 'Breach', brief: 'Route the beam into the receiver. Pour paint through the grate to cross the breach.',
    done: 'The beam is home and the breach is crossed.', preview: { position: [-1, 2.3, 13.2], target: [4, 4.6, -15] }, // from the corridor mouth: hall, TEST CONTROL
    objective: ({ powered }) => powered ? 'Exit powered. Cross the breach and climb to the door.'
      : 'Send the beam into the receiver above the ledge. Paint helps you cross.' },
  { level: lockdown, title: 'Lockdown', brief: 'Ship security is armed and fires on sight. Its units are blind behind and cannot get up once knocked down. Ion fields let you through, never a cell or a shot. Get the cell to the plate.',
    done: 'Every unit is down. The cell is in place and the exit is powered.', preview: { position: [1.5, 2.2, 50.5], target: [-2, 0, 30] }, // from the balcony door: the glass, the hall below
    objective: ({ powered, held, holding, robots, player }) => {
      const zone = zoneAt(lockdown, player.position), unit = (id) => robots?.find((r) => r.id === id);
      if (powered) return 'Exit powered. Go through the door.';
      if (holding && holding !== 'cell') return 'Throw it down (E while moving), or set it down gently looking at the floor.';
      if (zone === 'corridor' || zone === 'obs') return unit('R0')?.knocked ? 'Watch the unit through the glass, then drop to the hall.' : 'Pick up the dead unit (E) and throw it. Then drop to the hall.';
      if (zone === 'hall') return unit('R1')?.alive ? 'Cover to cover while it looks away, round behind it, then grab it (E).' : 'Through the doorway to the north-east.';
      if (zone === 'lab') return held ? 'Hold the cell up between you and the next unit.' : 'Press the button (E) and take the cell.';
      if (zone === 'gauntlet') return unit('R2')?.alive ? 'Cell held up at the unit; walk at it and let go (E) to knock it down.' : held ? 'Carry the cell on to the atrium.' : 'Pick the cell back up (E).';
      if (unit('R3')?.alive) return 'From under the ledge, send the beam into the unit with portals.';
      if (zone === 'ledge') return held ? 'Set the cell on the plate on the dais.' : 'Pick up the cell (E) and set it on the plate.';
      return 'The ion field eats cells and stops shots. From the floor, link the low panel and the one over the dais; carry the cell through.';
    } },
];
const chamberIndex = Math.min(CHAMBERS.length - 1, Math.max(0, (parseInt(new URLSearchParams(location.search).get('chamber'), 10) || 1) - 1));
const chamberDef = CHAMBERS[chamberIndex], level = chamberDef.level, isSpillway = level === spillway;
chamberDef.next = chamberIndex + 1 < CHAMBERS.length ? chamberIndex + 2 : null;
const number = `Chamber ${String(chamberIndex + 1).padStart(2, '0')}`;
document.title = `Relay · ${chamberDef.title}`;
document.querySelector('#loading .label').textContent = `Relay · ${number}`;
document.querySelector('header .number').textContent = number;
document.querySelector(`#chambers a[href="?chamber=${chamberIndex + 1}"]`)?.setAttribute('aria-current', 'page');

// Loading screen (in index.html, so it shows before this bundle runs). Downloads fill 0-80%,
// shader compilation the rest. Its sweep animates on the compositor, so it keeps moving while
// the main thread is blocked compiling.
const loadFill = document.getElementById('loadFill'), loadStatus = document.getElementById('loadStatus');
let loaded = false;
const setLoad = (fraction, text) => { loadFill.style.transform = `scaleX(${fraction})`; loadStatus.textContent = text; };
DefaultLoadingManager.onProgress = (url, done, total) => { if (!loaded) setLoad(0.8 * done / total, `Loading assets ${done} / ${total}`); };
const renderer = new WebGLRenderer({ antialias: true });
// Player settings (src/settings.js). Low-detail effects and reduced motion are read while the chamber is built.
const settings = loadSettings();
installReducedMotion(settings);
const low = new URLSearchParams(location.search).has('lowq') || settings.lowEffects;
// Dev: ?view=px,py,pz,tx,ty,tz holds the title camera still at that pose, HUD hidden, for screenshots.
const VIEW = new URLSearchParams(location.search).get('view')?.split(',').map(Number);
if (VIEW?.length === 6) document.getElementById('hud').style.display = 'none';
renderer.shadowMap.enabled = settings.shadows && !new URLSearchParams(location.search).has('lowq');
renderer.info.autoReset = false; // reset once a frame, so the FPS meter sees every pass
renderer.shadowMap.type = PCFSoftShadowMap;
renderer.toneMapping = AgXToneMapping;
renderer.toneMappingExposure = 1;
const canvas = renderer.domElement;
document.body.appendChild(canvas);
const scene = new Scene();
scene.background = new Color(0x121b21);
const camera = new PerspectiveCamera(settings.fov, 1, 0.025, 100);
// Spillway's dressing, dispenser and lifts are its own; Breach is a lighter blockout.
const IDLE = { update() {}, ready: Promise.resolve(), group: null };
const isLockdown = level === lockdown;
const chamber = isSpillway ? createChamber(scene, level, { renderer }) : isLockdown ? createLockdown(scene, level, { renderer, low }) : createBlockout(scene, level, { renderer, low });
const space = isSpillway || isLockdown ? IDLE : createSpace(scene, level, { renderer, low });
const breachProps = isSpillway || isLockdown ? IDLE : createBreachProps(scene, level, { renderer, low, materials: chamber.materials, chamber });
const swing = level.swing ? createSwing(scene, level, { materials: chamber.materials, low }) : IDLE;
const launchPads = level.launchers ? createLaunchPads(scene, level, { materials: chamber.materials, low }) : IDLE;
const dispenser = level.dispenser ? createDispenser(level, { low, materials: chamber.materials }) : IDLE;
const lifts = isSpillway ? createLifts(level, { low, materials: chamber.materials }) : IDLE;
// Every chamber shows the level board (src/chamber/signage.js SIGNS); Spillway's chamber builds its own.
const signage = isSpillway ? IDLE : createSignage(level, { low });
for (const part of [dispenser, lifts, signage]) if (part.group) scene.add(part.group);
const updateAccents = isSpillway ? addAccents(chamber, level) : () => {};
const sim = createSimulation(level, { arrival: isSpillway });
const views = createViews(renderer, scene, camera, { low });
const hud = createHUD(chamberDef);
const voice = createVoice(level); // the facility voice through the intercom (src/audio/voice.js)
const story = createStory(level, { chamber: isSpillway ? chamber : null, signage, lifts, voice,
  caption: document.getElementById('caption'), hud: document.getElementById('hud') });
const tool = createTool(renderer, { low, environment: () => scene.environment });
const shots = createShotEffects(scene, camera, { low });
const tether = createTether(scene, { low });
const service = isSpillway ? createService(chamber, level) : IDLE;
const atmosphere = isSpillway ? createAtmosphere(chamber, low) : () => {};
let lifecycle;
const liftFx = isSpillway ? createLiftEffects(scene, { level, low }) : IDLE;
const beam = createBeamEffects(scene, { level, low });
const paint = createPaintEffects(scene, { level, low });
const screen = createScreenEffects({ low });
function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  // Both linked views allocate full-size targets. Bound total pixel work on large displays.
  const pixelBudget = low ? 1_400_000 : 3_200_000;
  const scale = Math.sqrt(pixelBudget / Math.max(1, innerWidth * innerHeight));
  renderer.setPixelRatio(Math.min(devicePixelRatio, low ? Math.min(settings.scale, 0.75) : settings.scale, scale));
  renderer.setSize(innerWidth, innerHeight);
  views.resize(canvas.width, canvas.height);
}
resize();
window.addEventListener('resize', resize);
const fps = createFpsMeter(renderer);
fps.set(settings.showFps);
const settingsPanel = createSettingsPanel(settings, { onChange(key) {
  if (key === 'fov') { camera.fov = settings.fov; camera.updateProjectionMatrix(); }
  else if (key === 'scale') resize();
  else if (key === 'shadows') { renderer.shadowMap.enabled = settings.shadows; scene.traverse((o) => { for (const m of [o.material].flat()) if (m) m.needsUpdate = true; }); }
  else if (key === 'showFps') fps.set(settings.showFps);
} });
document.getElementById('settingsOpen')?.addEventListener('click', () => { pause(); settingsPanel.open(); });

let preview = true, active = false, dragMode = false, dragging = false;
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
// A finished run fades to black and loads the next chamber; that page fades back in from black.
const fade = document.getElementById('fade');
let leaving = false;
function moveOn(wait) {
  if (leaving) return;
  leaving = true;
  setTimeout(() => {
    if (!runOver(state)) return void (leaving = false); // replayed with R meanwhile
    fade.classList.add('on');
    setTimeout(() => { location.search = `?chamber=${chamberDef.next}&arrive`; }, 950);
  }, wait);
}
if (new URLSearchParams(location.search).has('arrive')) {
  history.replaceState(null, '', `?chamber=${chamberIndex + 1}`);
  requestAnimationFrame(() => requestAnimationFrame(() => fade.classList.remove('on')));
} else fade.classList.remove('on');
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
  if (!loaded) return;
  clearInput();
  preview = false;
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
    if (runOver(state)) {
      if (chamberDef.next) return void moveOn(0);
      reset();
    }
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
  if (settingsPanel.isOpen()) { if (e.code === 'Escape') settingsPanel.dismiss(); return; }
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'Escape') return pause();
  if (e.code === 'KeyR') return reset();
  if (!active) return;
  keys.add(e.code);
  if (['KeyE','Space','KeyQ','KeyF','KeyC'].includes(e.code)) presses.push(e.code);
});
window.addEventListener('keyup', e => keys.delete(e.code));
let state = sim.snapshot(), dying = false, recovered = '';
// Leftover camera roll from a portal crossing; it eases back to upright.
const roll = new Quaternion(), rollStep = new Quaternion(), UPRIGHT = new Quaternion();
function reset() {
  roll.identity();
  screen.reset();
  dying = false;
  sim.reset();
  state = sim.snapshot();
  clearInput();
  frameEvents.length = 0;
  until = 0;
}
const hudView = {}, NOT_WON = { won: false }; // the HUD sees the win once the exit cab has gone
const feedback = {
  button: 'Dispenser busy',
  invalid: 'Aim inside a clear white panel',
  blocked: 'Release the cell before firing',
  keep: 'Release the cell and step clear to close portals',
  lost: 'Cell lost · delivering a replacement',
  powered: 'Exit powered',
  fieldCleared: 'Ion field · portals closed',
  refused: 'It sees you · come at it from behind',
};
function advance() {
  const edge = presses.shift();
  sim.step({
    moveX: Number(keys.has('KeyD')) - Number(keys.has('KeyA')),
    moveZ: Number(keys.has('KeyW')) - Number(keys.has('KeyS')),
    yawDelta: -dx * 0.002 * settings.sensitivity, pitchDelta: -dy * 0.002 * settings.sensitivity * (settings.invertY ? -1 : 1),
    usePressed: edge === 'KeyE', jumpPressed: edge === 'Space',
    fireSlot: edge === 'KeyQ' ? 0 : edge === 'KeyF' ? 1 : null,
    closePressed: edge === 'KeyC',
    resetPressed: false,
  });
  dx = dy = 0;
  state = sim.snapshot();
  for (const event of state.events) {
    frameEvents.push(event);
    const say = event.kind === 'invalid' && event.field ? 'Ion field · portal shots stop at it'
      : event.kind === 'lost' && event.reason === 'field' ? 'The ion field destroyed the cell · delivering a replacement' : feedback[event.kind];
    if (say && !(event.kind === 'button' && event.accepted)) notify(say);
    if (event.kind === 'fire') until = 0;
    // Deaths stop the sim this tick; the notice waits for the fade-in at the respawn.
    if (event.kind === 'fall' || event.kind === 'burned' || event.kind === 'shocked') {
      dying = true;
      recovered = event.kind === 'burned' ? 'Burned by the beam · recovered' : event.kind === 'shocked' ? `Shot down by security unit ${event.by ?? ''} · recovered`.replace('  ', ' ') : 'Recovered at entrance';
    }
  }
}
function frame(now) {
  renderer.info.reset();
  const elapsed = Math.min((now - lastTime) / 1000, 12 * dt);
  lastTime = now;
  if (active) {
    if (dying) clearInput(); else accumulator += elapsed;
    // With lifts the win lets the exit cab close and drop away before the run is over.
    while (accumulator >= dt && !runOver(state) && !dying) {
      advance();
      accumulator -= dt;
    }
    if (runOver(state)) { pause(); if (chamberDef.next) moveOn(story.crashLeft ? story.crashLeft * 1000 + 300 : 1800); }
  }
  const frameInfo = { events: frameEvents, dt: active ? elapsed : 0, realDt: elapsed, time: now / 1000 };
  chamber.update(state, frameInfo.dt);
  dispenser.update(state, frameInfo);
  lifts.update(state, frameInfo);
  signage.update(state, frameInfo);
  lifecycle.update(state, frameInfo);
  updateAccents(state, frameInfo.dt);
  camera.position.fromArray(state.eye.position);
  for (const e of frameEvents) if (e.kind === 'transfer' && e.roll) roll.premultiply(rollStep.fromArray(e.roll));
  roll.slerp(UPRIGHT, 1 - Math.exp(-frameInfo.dt / 0.12)); // ~0.35 s to settle
  camera.quaternion.fromArray(state.eye.quaternion).multiply(roll);
  liftFx.update(state, frameInfo, camera); // adds the ride vibration to the camera
  // captions, the slow dimming and, leaving chamber 1, the crash (camera jolt and lights)
  if (!preview) renderer.toneMappingExposure = story.update(state, frameInfo, camera, active).exposure;
  voice.listen(camera); // the voice's speakers are placed in the room: your ears follow the camera
  if (preview) {
    if (VIEW?.length === 6) { camera.position.set(VIEW[0], VIEW[1], VIEW[2]); camera.lookAt(VIEW[3], VIEW[4], VIEW[5]); }
    else {
      const drift = Math.sin(now * 0.00016), { position: [px, py, pz], target } = chamberDef.preview;
      camera.position.set(px + drift * .38, py, pz);
      camera.lookAt(...target);
    }
  }
  camera.updateMatrixWorld();
  chamber.fx?.(state, frameInfo, camera); // chamber 3: zone culling, bolts
  // A death holds the camera on the fall, then fades in at the respawn; the sim waits meanwhile.
  const wasDying = dying;
  dying = !preview && screen.update(state, frameInfo, camera).holding;
  if (wasDying && !dying && recovered) { notify(recovered); recovered = ''; }
  const ambientDt = preview ? elapsed : frameInfo.dt;
  atmosphere(ambientDt);
  service.update(state, ambientDt);
  shots.update(state, frameInfo, camera);
  tether.update(state, frameInfo, camera);
  space.update(state, frameInfo, camera);
  breachProps.update(state, frameInfo, camera);
  swing.update(state, frameInfo);
  launchPads.update(state, frameInfo);
  beam.update(state, frameInfo, camera);
  paint.update(state, frameInfo);
  views.render(state, frameInfo);
  if (active) tool.render(state, frameInfo, active);
  frameEvents.length = 0;
  // Riding locks the controls: say why, and hold the completion screen until the cab has gone.
  const over = runOver(state), riding = state.lifts.arrival.phase === 'arriving' || (state.won && !over);
  const hint = state.lifts.arrival.phase === 'arriving' ? 'Lift arriving' : riding ? 'Transfer complete · descending' : '';
  const shown = state.won && !over ? Object.assign(hudView, state, NOT_WON) : state;
  hud.update(shown, active, hint || (now < until ? message : ''));
  fps.tick(now);
  requestAnimationFrame(frame);
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
Promise.allSettled([chamber.ready, lifts.ready, service.ready, tool.ready, space.ready, breachProps.ready]).then(async results => {
  for (const result of results) {
    if (result.status === 'rejected') console.warn('Model load failed', result.reason);
  }
  lifecycle = createLifecycleEffects(scene, { cellMesh: chamber.cellMesh, level, low });
  setLoad(0.85, 'Preparing shaders');
  await nextFrame(); // let the status paint before the compile blocks
  await renderer.compileAsync(scene, camera);
  // Compile the clipped variant on a separate frame, once the main material set is stable.
  setLoad(0.94, 'Preparing portals');
  await nextFrame();
  await views.preparePortals();
  await nextFrame();
  frame(performance.now());
  await nextFrame();
  loaded = true;
  setLoad(1, 'Ready');
  document.getElementById('loading').classList.add('done');
}).catch(error => {
  console.error('Relay startup failed', error);
  setLoad(0, 'Could not prepare graphics. Reload to retry.');
});
