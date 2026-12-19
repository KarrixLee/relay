import { createImpact } from './src/fx/impact.js';
import { laserKick, createBlastKick } from './src/fx/laserKick.js';
import {createBossHud} from './src/bossHud.js';
import {level as overload} from './src/level4.js';
import {createOverload} from './src/chamber/overload.js';
import { installWeightedCube } from './src/chamber/weightedCube.js';
import { createAtmosphere } from './src/chamber/atmosphere.js';
import { createService } from './src/chamber/service.js';
import { addAccents } from './src/chamber/accents.js';
import { createTool } from "./src/tool.js";
import { AgXToneMapping, Color, DefaultLoadingManager, Euler, Vector3, PCFSoftShadowMap, PerspectiveCamera, Quaternion, Scene, WebGLRenderer } from 'three';
import { level as spillway } from './src/level.js';
import { level as breach } from './src/level2.js';
import { createBlockout } from './src/chamber/blockout.js';
import { level as lockdown } from './src/level3.js';
import { createLockdown } from './src/chamber/lockdown.js';
import { createSpace } from './src/chamber/space.js';
import { createBreachProps } from './src/chamber/breachProps.js';
import { createSwing } from './src/chamber/swing.js';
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
import { createVoice } from './src/audio/voice.js';
import { createMusic } from './src/audio/music.js';
import { createSfx } from './src/audio/sfx.js';
import { createStory } from './src/story.js';
import { zoneAt } from './src/level.js';
import { createCredits } from './src/credits.js';
import { createPad, menuStep, padWords } from './src/pad.js';
import { createHaptics, rumbleFor, steadyRumble } from './src/haptics.js';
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
    objective: ({ powered, lifts }) => ['closing', 'departing'].includes(lifts.exit.phase) ? 'Next stop · Chamber 03'
      : powered ? 'Exit powered. Climb onto the ledge and enter the lift.'
      : 'Send the beam into the receiver above the ledge. Paint helps you cross.' },
  { level: lockdown, title: 'Lockdown', brief: 'Flank the security robots. Ion fields destroy machines and clear your portals. Charge the receiver and deliver the cell.',
    done: 'The receiver is charged and the exit is powered.', preview: { position: [3.3, -0.95, 32.4], target: [6.5, -0.68, 33.45] },
    objective: ({ powered, held, holding, robots, player, lit }) => {
      const zone = zoneAt(lockdown, player.position), unit = (id) => robots?.find((r) => r.id === id);
      if (powered) return player.position[0] < -27 && player.position[1] > 5 ? 'Step on the launch pad to fly toward the exit.' : 'Exit powered. Enter the lift.';
      if (holding && holding !== 'cell') return 'Throw it down (E while moving), or set it down gently looking at the floor.';
      if (zone === 'corridor' || zone === 'obs') return unit('R0')?.knocked ? 'Watch the unit through the glass, then drop to the hall.' : 'Pick up the dead unit (E) and throw it. Then drop to the hall.';
      if (zone === 'hall') return unit('R1')?.alive ? 'Link the white panels to flank the robot. Grab it (E) and drop it in the field.' : 'Go through the field under the Cell Bay sign.';
      if (zone === 'lab') return held ? 'Hold the cell up between you and the next unit.' : 'Press E at the button for a cell. Route orange gel through the grate for speed.';
      if (zone === 'gauntlet') {
        if (unit('R2')?.alive) return 'Shield yourself with the cell. Throw it at the robot with E.';
        if (!held) return 'Pick the cell back up (E).';
        return player.position[2] > -17 ? 'Jump from the blue gel to clear the barricade with the cell.' : 'Turn left into the atrium.';
      }
      if (unit('R3')?.alive) return 'Link the panel hit by the beam to the high panel on the same side of the room.';
      if (!lit.length) return 'Link the beam to the high panel facing the receiver. Wait for it to charge.';
      if (zone === 'ledge') return held ? 'Set the cell on the plate on the dais.' : 'Pick up the cell (E) and set it on the plate.';
      return 'Link the low panel under the ledge to the high one above the plate. Carry the cell through.';
    } },
  { level: overload, title: 'Overload', brief: 'Link the two walls as they pulse cyan. Throw a cell through the wall portal by the lit stripe when the core opens. Each launch wall takes five hits. Protect at least one.',
    done: 'Reactor offline. The evacuation lift is clear.', preview: {position:[3.8,2.7,6.6], target:[-1.8,4,0]},
    objective: ({boss, powered, player, held, dispenser, slots, cell}) => {
      if(boss.collapsed) return 'The ceiling came down.';
      if(boss.escape!=null) return 'The ceiling is coming down · reach the exit lift';
      if(powered) return 'Core offline. Reach the exit lift across the arena.';
      if(boss.failed) return 'All four launch walls are gone.';
      const station=overload.stations[boss.station];
      const [x,,z]=player.position;
      if(boss.phase==='idle' && z>13) return 'Enter the arena and look up for the diamond.';
      if(boss.locked && boss.targetSupply!=null) return 'Move away! The beam is locked on the '+overload.supplies[boss.targetSupply].name+' button.';
      if(boss.phase==='fire'||boss.locked) return 'Dodge the beam and move out of the red circles.';
      if(dispenser.disabled.every(t=>t>0) && cell?.phase!=='free') return 'Both tubes offline · restart in '+Math.ceil(Math.min(...dispenser.disabled))+' s';
      if(dispenser.blocked) return 'Step away from the tube so the cell can drop.';
      const high=slots.findIndex(s=>s?.hostId===boss.outlet);
      const lowWall=slots.findIndex(s=>s?.hostId===boss.feed);
      if(high<0||lowWall<0){
        if(held) return 'Press E to release the cell before linking the walls.';
        // Keep whichever end the player placed first.
        const right=high===0||lowWall===0;
        const shoot=dragMode?(right?'Press F to shoot':'Press Q to shoot'):(right?'Right-click':'Left-click');
        if(high<0) return shoot+' the glowing high wall marked by the diamond.';
        if(Math.hypot(x-station.x,z-station.z)>3.6) return 'Follow the arrow to the '+station.name+' stripe. Face the glowing wall.';
        return shoot+' the glowing wall at eye level.';
      }
      if(dispenser.state==='stocked') return 'Press E at either lit button to release a cell.';
      if(!held) return cell?.phase==='free'?'Pick up the cell with E and stand on the lit stripe.':'Wait for the cell under the lit tube.';
      if(Math.abs(z-station.z)>.7 || Math.abs(x-station.x)>1.1) return 'Stand on the lit stripe and face the portal at eye level.';
      return boss.phase==='recharge'?'Press E now to throw through the portal!':'Aim into the portal. Throw with E when the core turns cyan.';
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
let padMode = false; // the device used last decides the prompts
installReducedMotion(settings);
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
const low = new URLSearchParams(location.search).has('lowq') || settings.lowEffects;
// Dev: ?view=px,py,pz,tx,ty,tz holds the title camera still at that pose, HUD hidden, for screenshots.
const VIEW = new URLSearchParams(location.search).get('view')?.split(',').map(Number);
// ?fly: a free camera for looking round a chamber. The sim stands still; WASD and the mouse move,
// Space rises, Shift sinks, holding Tab goes fast. No collision.
const FLY = new URLSearchParams(location.search).has('fly');
const fly = { pos: null, look: new Euler(0, 0, 0, 'YXZ'), step: new Vector3() };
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
// Lift geometry, motion and effects share the level's paired cab definitions.
const hasLifts = !!level.lifts;
const IDLE = { update() {}, ready: Promise.resolve(), group: null };
const isLockdown = level === lockdown;
const chamber = level.boss ? createOverload(scene,level,{renderer,low}) : isSpillway ? createChamber(scene, level, { renderer }) : isLockdown ? createLockdown(scene, level, { renderer, low }) : createBlockout(scene, level, { renderer, low });
const space = isSpillway || isLockdown || level.boss ? IDLE : createSpace(scene, level, { renderer, low });
const breachProps = isSpillway || isLockdown || level.boss ? IDLE : createBreachProps(scene, level, { renderer, low, materials: chamber.materials, chamber });
const swing = level.swing ? createSwing(scene, level, { materials: chamber.materials, low }) : IDLE;
const launchPads = level.launchers ? createLaunchPads(scene, level, { materials: chamber.materials, low, glow: !!level.boss }) : IDLE;
const dispenser = level.dispenser ? createDispenser(level, { low, materials: chamber.materials, glow: !!level.boss }) : IDLE;
const lifts = hasLifts ? createLifts(level, { low, materials: chamber.materials }) : IDLE;
// Every chamber shows the level board (src/chamber/signage.js SIGNS); Spillway's chamber builds its own.
const signage = isSpillway ? IDLE : createSignage(level, { low });
for (const part of [dispenser, lifts, signage]) if (part.group) scene.add(part.group);
const updateAccents = isSpillway ? addAccents(chamber, level) : () => {};
const sim = createSimulation(level, { arrival: hasLifts });
const views = createViews(renderer, scene, camera, { low });
const hud = createHUD(chamberDef, (text) => (padMode ? padWords(text) : text));
const bossHud = level.boss && createBossHud(level);
const voice = createVoice(level); // the Concierge through the intercom (src/audio/voice.js)
const sfx = createSfx(level); // ElevenLabs effects on the sim's events, placed where they happen
const music = createMusic(level, { voice, sfx }); // background tracks: per stage, the lift, the fight, the escape; steps back for set pieces
const story = createStory(level, { chamber: isSpillway ? chamber : null, signage, lifts, voice,
  caption: document.getElementById('caption'), hud: document.getElementById('hud') });
const tool = createTool(renderer, { low, environment: () => scene.environment });
const shots = createShotEffects(scene, camera, { low });
const tether = createTether(scene, { low });
const service = isSpillway ? createService(chamber, level) : IDLE;
const atmosphere = isSpillway ? createAtmosphere(chamber, low) : () => {};
const cubeReady = installWeightedCube(chamber.cellMesh, level.cell.size);
let lifecycle;
const liftFx = hasLifts ? createLiftEffects(scene, { level, low }) : IDLE;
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
  else if (key === 'vibration') { if (settings.vibration) { haptics.add([0.5, 0.5, 150], performance.now()); haptics.update(gamepad, performance.now()); } else haptics.stop(gamepad); }
  else if (key === 'showFps') fps.set(settings.showFps);
} });
const credits = createCredits();
document.getElementById('settingsOpen').addEventListener('click', () => { pause(); settingsPanel.open(); });
document.getElementById('credits').addEventListener('click', () => { pause(); credits.open(); });
document.getElementById('restart').addEventListener('click', () => { reset(); start(); });
document.getElementById('action').addEventListener('click', () => primary());
const dialog = () => [settingsPanel, credits].find((d) => d.isOpen());

let preview = true, active = false, dragMode = false, dragging = false;
let dx = 0, dy = 0, lastTime = 0, accumulator = 0;
let walk = [0, 0], turnX = 0, turnY = 0; // the controller's sticks: walking, and radians to turn
const keys = new Set(), presses = [];
// Every simulation event of every tick since the last rendered frame, delivered once.
const frameEvents = [];
const impact = createImpact();
let blastKick = createBlastKick();
const dt = 1 / 120;
let message = '', until = 0;
function notify(text, ms = 1500) {
  message = text;
  until = performance.now() + ms;
}
function clearInput() {
  keys.clear();
  presses.length = 0;
  dx = dy = turnX = turnY = accumulator = 0;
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
  voice.pause(true);
  music.pause(true);
  sfx.pause(true);
  haptics.stop(gamepad);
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
  voice.pause(false);
  music.pause(false);
  sfx.pause(false);
  dragMode = false;
  if (padMode) return; // a controller never needs the mouse
  lockPointer();
}
function lockPointer() {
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
// The main button of the title, pause and end screens: enter, resume, retry or go on.
function primary() {
  if (state.boss?.failed) reset();
  if (runOver(state)) {
    if (chamberDef.next) return void moveOn(0);
    reset();
  }
  start();
}
canvas.addEventListener('mousedown', e => {
  if (!active) primary();
  else if (dragMode) dragging = true;
  else if (document.pointerLockElement !== canvas) lockPointer(); // back to the mouse after a controller
  else if (e.button === 0 || e.button === 2) presses.push(e.button ? 'KeyF' : 'KeyQ');
});
window.addEventListener('mouseup', () => { dragging = false; });
window.addEventListener('mousemove', e => {
  if (active && (document.pointerLockElement === canvas || dragging)) {
    dx += e.movementX;
    dy += e.movementY;
  }
});
// ---------- controller (src/pad.js, src/haptics.js) ----------
const readPad = createPad(), haptics = createHaptics();
let gamepad = null;
function setDevice(isPad) {
  if (padMode === isPad) return;
  padMode = isPad;
  document.body.classList.toggle('pad', isPad);
}
for (const ev of ['keydown', 'mousedown']) window.addEventListener(ev, () => setDevice(false), { capture: true });
const menuItems = () => [...(document.querySelector('#settings.on, #creditsPanel.on') ?? document.getElementById('hud'))
  .querySelectorAll('button,a,input')].filter((el) => el.offsetParent !== null && !el.disabled);
function controller(now, elapsed) {
  if (!document.hasFocus()) return void (walk = [0, 0]);
  const pad = readPad(navigator.getGamepads?.(), now);
  gamepad = pad.pad;
  walk = pad.move;
  if (pad.used) {
    if (!padMode && !active) document.getElementById('action').focus();
    setDevice(true);
  }
  if (pad.play.length || pad.menu.length) dispatchEvent(new Event('relay:wake')); // a press may start the sound
  if (active) {
    if (pad.menu.includes('pause')) return pause();
    turnX += pad.look[0] * elapsed * settings.padSensitivity;
    turnY += pad.look[1] * elapsed * settings.padSensitivity * (settings.invertY ? -1 : 1);
    presses.push(...pad.play);
    return;
  }
  if (!loaded || leaving) return;
  const open = dialog();
  for (const step of pad.menu) {
    if (step === 'back' || step === 'pause') { if (open) open.dismiss(); else if (!preview) primary(); return focusMenu(); }
    if (step === 'pick') {
      const el = menuItems().includes(document.activeElement) ? document.activeElement : document.getElementById('action');
      el.click();
      if (active && !navigator.userActivation?.hasBeenActive) notify('No sound? Click or press any key once', 5000); // browsers may not count a controller press
      return void (!active && focusMenu());
    }
    if (open === credits && (step === 'up' || step === 'down')) { credits.scroll(step === 'up' ? -140 : 140); continue; }
    const next = menuStep(menuItems(), document.activeElement, step);
    if (next && next !== document.activeElement) { next.focus(); next.scrollIntoView({ block: 'nearest' }); dispatchEvent(new Event('relay:focus')); }
  }
}
// Opening or closing a panel, or pausing, puts the highlight on the first control there.
function focusMenu() {
  const items = menuItems();
  if (padMode && !items.includes(document.activeElement)) (items.find((el) => el.id === 'action') ?? items[0])?.focus();
}
window.addEventListener('keydown', e => {
  const open = dialog();
  if (open) { if (e.code === 'Escape') open.dismiss(); return; }
  if (!active && document.activeElement?.matches('button,a') && (e.code === 'Enter' || e.code === 'Space')) return; // the button takes it
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'Escape') return pause();
  if (e.code === 'KeyR') {
    const retry = state.boss?.failed && !active;
    reset();
    if (retry) start();
    return;
  }
  if (!active) return;
  if (FLY && e.code === 'Tab') e.preventDefault();
  keys.add(e.code);
  if (['KeyE','Space','KeyQ','KeyF','KeyC'].includes(e.code)) presses.push(e.code);
});
window.addEventListener('keyup', e => keys.delete(e.code));
let state = sim.snapshot(), dying = false, recovered = '';
// Leftover camera roll from a portal crossing; it eases back to upright.
const roll = new Quaternion(), rollStep = new Quaternion(), UPRIGHT = new Quaternion();
let failureTime = 0;
const DEATH_SLOW = 0.35;
function reset() {
  failureTime = accumulator = 0;
  roll.identity();
  screen.reset();
  impact.reset();
  blastKick = createBlastKick();
  dying = false;
  sim.reset();
  state = sim.snapshot();
  clearInput();
  frameEvents.length = 0;
  until = 0;
}
const hudView = {}, NOT_WON = { won: false }; // the HUD sees the win once the exit cab has gone
const feedback = {
  bossShield: 'Shielded · throw when the core turns cyan',
  bossHit: 'Direct hit',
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
    moveX: Number(keys.has('KeyD')) - Number(keys.has('KeyA')) + walk[0],
    moveZ: Number(keys.has('KeyW')) - Number(keys.has('KeyS')) + walk[1],
    yawDelta: turnX - dx * 0.002 * settings.sensitivity, pitchDelta: turnY - dy * 0.002 * settings.sensitivity * (settings.invertY ? -1 : 1),
    usePressed: edge === 'KeyE', jumpPressed: edge === 'Space',
    fireSlot: edge === 'KeyQ' ? 0 : edge === 'KeyF' ? 1 : null,
    closePressed: edge === 'KeyC',
    resetPressed: false,
  });
  dx = dy = turnX = turnY = 0;
  state = sim.snapshot();
  for (const event of state.events) {
    frameEvents.push(event);
    const say = event.kind === 'invalid' && event.field ? 'Ion field · portal shots stop at it'
      : event.kind === 'button' && event.disabled ? 'Button offline · '+Math.ceil(event.disabled)+' s'
      : event.kind === 'bossRoute' ? (event.reason==='unlinked' ? 'Throw the cell through the wall portal by the lit stripe' :
        event.reason==='outlet' ? 'Link to the high wall marked by the diamond' : 'Use the upright wall facing the lit stripe')
      : event.kind === 'panelHit' ? level.stations[event.station].name+' wall · '+(event.remaining ? event.remaining+'/5 remaining' : 'destroyed')
      : event.kind === 'pillarDisabled' ? level.supplies[event.supply].name+' tube offline · 5 s'
      : event.kind === 'lost' && event.reason === 'laser' ? 'Beam destroyed the cell'
      : event.kind === 'lost' && event.reason === 'field' ? 'The ion field destroyed the cell · delivering a replacement' : feedback[event.kind];
    if (say && !(event.kind === 'button' && event.accepted) && !(event.kind === 'lost' && event.reason === 'boss')) notify(say);
    if (event.kind === 'fire') until = 0;
    // Deaths stop the sim this tick; the notice waits for the fade-in at the respawn.
    if (event.kind === 'fall' || event.kind === 'burned' || event.kind === 'shocked') {
      dying = true;
      recovered = event.kind === 'burned' ? 'Burned by the beam · recovered' : event.kind === 'shocked' && event.by === 'boss' ? (event.cause === 'beam' ? "Burned by the core's beam · get behind cover" : 'Move out of the red circle, even behind cover') : event.kind === 'shocked' ? `Shot down by security unit ${event.by ?? ''} · recovered`.replace('  ', ' ') : 'Recovered at entrance';
    }
  }
}
function frame(now) {
  renderer.info.reset();
  const elapsed = Math.max(0, Math.min((now - lastTime) / 1000, 12 * dt));
  lastTime = now;
  const playing = active;
  controller(now, elapsed);
  // A death plays in slow motion (DEATH_SLOW of real time): the fall, the world around it, the black.
  const gameDt = (active && level.boss ? impact.advance(elapsed, motionPreference.matches) : elapsed) * (dying ? DEATH_SLOW : 1);
  if (active) {
    if (dying) clearInput(); else accumulator += gameDt;
    // With lifts the win lets the exit cab close and drop away before the run is over.
    while (!FLY && accumulator >= dt && !runOver(state) && !dying) {
      advance();
      accumulator -= dt;
    }
    if (state.boss?.failed) {
      failureTime += elapsed;
      if (!state.boss.collapsed && failureTime >= 1.2) pause(); // a crush pauses once its death reaches black (below)
    }
    if (runOver(state)) { pause(); if (chamberDef.next) moveOn(story.crashLeft ? story.crashLeft * 1000 + 300 : 1800); }
  }
  if (active && level.boss && !dying && !motionPreference.matches) impact.trigger(frameEvents);
  const frameInfo = { events: frameEvents, impact: active && !dying ? impact.strength() : 0, dt: active ? gameDt : 0, realDt: elapsed, time: now / 1000 };
  chamber.update(state, preview && (isLockdown || level.boss) ? elapsed : frameInfo.dt);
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
  if (FLY && active) {
    if (!fly.pos) { fly.pos = camera.position.clone(); fly.look.setFromQuaternion(camera.quaternion); fly.look.z = 0; }
    fly.look.y -= dx * 0.002 * settings.sensitivity;
    fly.look.x = Math.max(-1.55, Math.min(1.55, fly.look.x - dy * 0.002 * settings.sensitivity * (settings.invertY ? -1 : 1)));
    dx = dy = 0; presses.length = 0;
    const k = (c) => Number(keys.has(c)), speed = (keys.has('Tab') ? 18 : 6) * elapsed;
    fly.step.set(k('KeyD') - k('KeyA'), 0, k('KeyS') - k('KeyW')).applyAxisAngle(camera.up, fly.look.y);
    fly.step.y = k('Space') - k('ShiftLeft') - k('ShiftRight');
    fly.pos.addScaledVector(fly.step, speed);
    camera.position.copy(fly.pos);
    camera.quaternion.setFromEuler(fly.look);
  }
  // captions, the slow dimming and, leaving chamber 1, the crash (camera jolt and lights)
  if (!preview) renderer.toneMappingExposure = story.update(state, frameInfo, camera, active).exposure;
  else if (level.id === 'relay-overload') renderer.toneMappingExposure = 0.62; // the title shows the hall as dark as the fight (src/story.js)
  if (active && !dying && state.boss) {
    const calm = motionPreference.matches;
    frameInfo.kick = Math.max(laserKick(camera, state.boss, calm), blastKick(camera, frameInfo, calm));
  }
  if (preview) {
    if (VIEW?.length === 6) { camera.position.set(VIEW[0], VIEW[1], VIEW[2]); camera.lookAt(VIEW[3], VIEW[4], VIEW[5]); }
    else {
      const drift = Math.sin(now * 0.00016), { position: [px, py, pz], target } = chamberDef.preview;
      camera.position.set(px + drift * .38, py, pz);
      camera.lookAt(...target);
    }
  }
  camera.updateMatrixWorld();
  music.update(state);
  sfx.update(story.crashing ? { ...state, crash: true } : state, frameInfo);
  sfx.listen(camera);
  voice.listen(camera); // the speakers are placed in the room: your ears follow the camera
  chamber.fx?.(state, preview ? { ...frameInfo, dt: elapsed } : frameInfo, camera); // chamber 3: zone culling, bolts
  // A death holds the camera on the fall, then fades in at the respawn; the sim waits meanwhile.
  const wasDying = dying;
  dying = !preview && screen.update(state, frameInfo, camera).holding;
  if (wasDying && !dying && state.boss?.collapsed) pause();
  else if (wasDying && !dying && recovered) { notify(recovered); recovered = ''; }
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
  if (active && gamepad && padMode && settings.vibration) {
    for (const e of frameEvents) haptics.add(rumbleFor(e, state.eye.position), now);
    haptics.update(gamepad, now, steadyRumble(state, { kick: frameInfo.kick, crash: story.crashing }));
  }
  frameEvents.length = 0;
  // Riding locks the controls: say why, and hold the completion screen until the cab has gone.
  const over = runOver(state), riding = state.lifts.arrival.phase === 'arriving' || (state.won && !over);
  const hint = state.lifts.arrival.phase === 'arriving' ? 'Lift arriving' : riding ? 'Transfer complete · descending' : '';
  const shown = state.won && !over ? Object.assign(hudView, state, NOT_WON) : state;
  hud.update(shown, active, hint || (now < until ? message : ''));
  if (playing && !active) focusMenu(); // paused, failed or finished: the menu is up now, its main button lit
  if (bossHud) bossHud(state,camera,active);
  fps.tick(now);
  requestAnimationFrame(frame);
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
Promise.allSettled([cubeReady, chamber.ready, lifts.ready, service.ready, tool.ready, space.ready, breachProps.ready]).then(async results => {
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
