import { pillarGlowGeometry, pillarGlowMaterial } from '../fx/pillarGlow.js';
import { createPillarFaults } from '../fx/pillar.js';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createMaterials } from './materials.js';
import { boxUV } from './index.js';
import { createGlassMaterial, GLASS_RENDER_ORDER } from './glass.js';
import { floorGlow } from '../fx/floorGlow.js';

// Ceiling cell dispenser, its push button and the flush link between them. Original design:
// a square steel chassis (corner posts, square collars with round throats) around a round
// glass tube, a tambour (roll-shutter) hatch whose slats run up the housing walls, and four
// diagonal latch pistons that hold the cell in an open cradle under the head.
// Every pose comes from the snapshot; the chamber's cell mesh draws the cube itself.

export const STATUS_COLORS = { ready: 0x1fff4a, active: 0x9cc4ff, cooldown: 0xff1408 };
export const statusOf = (state) => (state === 'ready' || state === 'stocked' ? 'ready' : state === 'cooldown' ? 'cooldown' : 'active');

const IDLE = { state: 'ready', elapsed: 0, hatch: 0, blocked: false };
const NO_FRAME = { events: [], dt: 0 };
const TAU = Math.PI * 2;

// Chassis, local to the hatch bottom centre (metres). H = half width of the square chassis.
const H = 0.44, WALL = 0.03, HOUSING = 0.5, LIP = 0.36;
const GLASS_OUT = 0.43, GLASS_Y = [HOUSING, 4.5];
const RING_Y = 4.45, RING_H = 0.12, HEAD_Y = [5.22, 5.4]; // head top = ceiling rib bottom (8.4)
const POST = 0.05, POST_C = H - POST / 2 - 0.01;

// Tambour hatch: SLATS per side ride a path that runs flat from the centre, bends (radius R)
// and climbs the housing wall. hatch 0..1 slides every slat SHIFT metres along it.
const SLATS = 5, SLAT_Y = 0.035, FLAT = 0.37, BEND = 0.025;
const SLAT_W = FLAT / SLATS, ARC = (Math.PI * BEND) / 2, SHIFT = FLAT + ARC + 0.005;

// Latches: tip radius along each diagonal, retracted (clear of the cell corner at 0.424)
// to engaged (under the corner). Cell seat = latch top.
const LATCH_Y = 4.59, LATCH_OUT = 0.43, LATCH_IN = 0.33;
export const CRADLE_SEAT = LATCH_Y + 0.02; // local y of the held cell's bottom face

const CAP_DEPTH = 0.015, CAP_H = 0.05;

// → [x, y, angle] of a right-hand slat centred s metres along the path
export function slatPose(s, out = [0, 0, 0]) {
  if (s <= FLAT) { out[0] = s; out[1] = SLAT_Y; out[2] = 0; }
  else if (s <= FLAT + ARC) {
    const a = (s - FLAT) / BEND;
    out[0] = FLAT + BEND * Math.sin(a); out[1] = SLAT_Y + BEND * (1 - Math.cos(a)); out[2] = a;
  } else { out[0] = FLAT + BEND; out[1] = SLAT_Y + BEND + s - FLAT - ARC; out[2] = Math.PI / 2; }
  return out;
}

// Cap travel after a press (s since press): 70 ms down, then a damped spring with a small
// overshoot. A pure function of elapsed time, so it is frame-rate independent.
export function capOffset(t) {
  if (t < 0.07) return CAP_DEPTH * (t / 0.07);
  const tau = t - 0.07;
  return tau > 0.85 ? 0 : CAP_DEPTH * Math.exp(-10 * tau) * Math.cos(18 * tau);
}

const smooth = (a, b, x) => { const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * createDispenser(level, {low, glassMaterial?, materials?, loadTexture?})
 * glassMaterial: override for the tube; default createGlassMaterial() from glass.js.
 * materials: the chamber's createMaterials() set (pass chamber.materials to share textures).
 * → {group, update(snapshot, frame), dispose()}
 */
export function createDispenser(level, opts = {}) {
  const low = !!opts.low;
  const seg = low ? 20 : 48;
  const ownMats = opts.materials ? null : createMaterials(opts.loadTexture);
  const mats = opts.materials ?? ownMats;
  const geometries = [], materials = [];
  const own = (x, list) => (list.push(x), x);
  const glass = opts.glassMaterial ?? own(createGlassMaterial({ lab: true }), materials); // shared with the window and rail
  const chrome = own(new THREE.MeshStandardMaterial({ name: 'dispenserChrome', color: 0xd6dbe0, metalness: 1, roughness: 0.18 }), materials);
  const status = own(new THREE.MeshStandardMaterial({
    name: 'dispenserStatus', color: 0x0b0d0f, roughness: 0.35, emissive: STATUS_COLORS.ready, emissiveIntensity: 2.4,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }), materials);
  const capMat = own(new THREE.MeshStandardMaterial({ name: 'buttonCap', color: 0x1a1d20, roughness: 0.25, emissive: STATUS_COLORS.ready, emissiveIntensity: 2.4 }), materials);
  const inset = own(new THREE.MeshStandardMaterial({ name: 'linkInset', color: 0x0d0f12, roughness: 0.8, metalness: 0.4, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), materials);

  const group = new THREE.Group();
  group.name = 'dispenserAssembly';
  const mesh = (geo, mat, name, parent, shadows = true) => {
    const m = new THREE.Mesh(own(geo, geometries), mat);
    m.name = name;
    m.castShadow = m.receiveShadow = shadows;
    parent.add(m);
    return m;
  };
  // merge part geometries (mixed indexed / non-indexed) into one; optional world-scale UVs
  const merged = (parts, tile) => {
    const geo = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)));
    parts.forEach((g) => g.dispose());
    return tile ? boxUV(geo, tile) : geo;
  };
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const rbox = (w, h, d, r, x, y, z) => new RoundedBoxGeometry(w, h, d, 2, r).translate(x, y, z);
  // square plate with a round throat, extruded upward from y
  const collar = (y, h, hole) => {
    const shape = new THREE.Shape().moveTo(-H, -H).lineTo(H, -H).lineTo(H, H).lineTo(-H, H).closePath();
    shape.holes.push(new THREE.Path().absarc(0, 0, hole, 0, TAU, true));
    return new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: seg / 2 }).rotateX(-Math.PI / 2).translate(0, y, 0);
  };
  const cyl = (r, h, x, y, z, s = seg / 2) => new THREE.CylinderGeometry(r, r, h, s).translate(x, y + h / 2, z);

  // ---------------- dispenser ----------------
  const disp = new THREE.Group();
  disp.name = 'dispenser';
  disp.position.fromArray(level.dispenser.position);
  group.add(disp);
  const top = level.dispenser.top - level.dispenser.position[1];

  const steel = [];
  // hatch housing: four walls and a bottom lip framing the aperture (raised 4 mm for the glow frame)
  for (const s of [-1, 1]) {
    steel.push(box(WALL, HOUSING, 2 * H, s * (H - WALL / 2), HOUSING / 2, 0));
    steel.push(box(2 * H - 2 * WALL, HOUSING, WALL, 0, HOUSING / 2, s * (H - WALL / 2)));
    steel.push(box(H - LIP, 0.021, 2 * H, s * (H + LIP) / 2, 0.0145, 0));
    steel.push(box(2 * LIP, 0.021, H - LIP, 0, 0.0145, s * (H + LIP) / 2));
  }
  for (const y of [HOUSING, 1.5, 2.5, 3.5]) steel.push(collar(y, 0.06, GLASS_OUT + 0.002));
  steel.push(collar(RING_Y, RING_H, GLASS_OUT + 0.002));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) steel.push(box(POST, HEAD_Y[0] - HOUSING, POST, sx * POST_C, (HEAD_Y[0] + HOUSING) / 2, sz * POST_C));
  steel.push(rbox(2 * H, HEAD_Y[1] - HEAD_Y[0], 2 * H, 0.012, 0, (HEAD_Y[0] + HEAD_Y[1]) / 2, 0));
  // guide-rail feet at the throat (axis directions, outside the cell's faces)
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    steel.push(box(0.1, 0.04, 0.05, 0.385, HOUSING - 0.02, 0).rotateY(a));
  }
  // ceiling flange (narrow enough to clear the rib that ends at z 4.067)
  steel.push(cyl(0.32, 0.02, 0, top - 0.07, 0)); // just under the ceiling diffuser
  mesh(merged(steel, 2), mats.machine, 'dispenser.chassis', disp);

  const painted = [];
  painted.push(cyl(0.2, top - 0.07 - HEAD_Y[1], 0, HEAD_Y[1], 0)); // feed trunk into the ceiling
  for (const s of [-1, 1]) painted.push(cyl(0.035, top - HEAD_Y[1], s * 0.3, HEAD_Y[1], 0.05, 12)); // air lines
  for (let k = 0; k < 4; k++) { // latch cylinder bodies on the corner posts
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    painted.push(new THREE.CylinderGeometry(0.03, 0.03, 0.1, 16).rotateZ(Math.PI / 2).translate(0.53, LATCH_Y, 0).rotateY(-a));
  }
  mesh(merged(painted), mats.coated, 'dispenser.fittings', disp);

  // internal guide rails, touching distance from the cell faces
  const rails = [];
  for (let k = 0; k < 4; k++) rails.push(box(0.025, HEAD_Y[0] - HOUSING, 0.04, 0.335, (HEAD_Y[0] + HOUSING) / 2, 0).rotateY((k * Math.PI) / 2));
  mesh(merged(rails), chrome, 'dispenser.rails', disp);

  // glass: one open cylinder; the shared material is DoubleSide, so near and far walls both
  // render (two layers) and its fresnel term thickens the silhouettes
  const glassGeo = new THREE.CylinderGeometry(GLASS_OUT, GLASS_OUT, GLASS_Y[1] - GLASS_Y[0], seg, 1, true)
    .translate(0, (GLASS_Y[0] + GLASS_Y[1]) / 2, 0);
  const tube = mesh(glassGeo, glass, 'dispenser.glass', disp, false);
  tube.renderOrder = GLASS_RENDER_ORDER;

  // status lights: housing band, hatch underside frame, head lamps, conduit inlay up the
  // corner post nearest the button
  const lit = [];
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    lit.push(box(0.002, 0.035, 2 * H - 0.06, H + 0.001, 0.22, 0).rotateY(a));
    lit.push(box(0.16, 0.05, 0.002, 0, (HEAD_Y[0] + HEAD_Y[1]) / 2, H + 0.001).rotateY(a));
    lit.push(box(H - LIP - 0.02, 0.002, 2 * LIP + 0.02, (H + LIP) / 2, 0.002, 0).rotateY(a));
  }
  const [bx, , bz] = level.button.position, [dx, , dz] = level.dispenser.position;
  const cx = Math.sign(bx - dx) || -1, cz = Math.sign(bz - dz) || 1; // post corner facing the button
  const postOut = POST_C + POST / 2;
  lit.push(box(0.002, HEAD_Y[0] - HOUSING, 0.014, cx * (postOut + 0.001), (HEAD_Y[0] + HOUSING) / 2, cz * POST_C));
  lit.push(box(0.014, HEAD_Y[0] - HOUSING, 0.002, cx * POST_C, (HEAD_Y[0] + HOUSING) / 2, cz * (postOut + 0.001)));
  mesh(merged(lit), status, 'dispenser.lights', disp, false);

  // tambour hatch slats
  const slatGeo = own(new RoundedBoxGeometry(SLAT_W - 0.003, 0.016, 2 * (H - WALL) - 0.02, 1, 0.004), geometries);
  const slats = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < SLATS; i++) {
      const m = new THREE.Mesh(slatGeo, mats.coated);
      m.name = `dispenser.hatch${side < 0 ? 'L' : 'R'}${i}`;
      m.receiveShadow = true; // inside the hatch frame: a shadow pass each would buy nothing
      m.userData.side = side;
      m.userData.s = (i + 0.5) * SLAT_W;
      disp.add(m);
      slats.push(m);
    }
  }

  // latch pistons: jaw block + rod, sliding along each diagonal
  const latchGeo = own(merged([
    box(0.05, 0.04, 0.07, 0.025, 0, 0),
    new THREE.CylinderGeometry(0.012, 0.012, 0.12, 12).rotateZ(Math.PI / 2).translate(0.11, 0, 0),
  ]), geometries);
  const clamps = [];
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    const m = new THREE.Mesh(latchGeo, chrome);
    m.name = `dispenser.clamp${k}`;
    m.receiveShadow = true;
    m.rotation.y = -a;
    m.userData.dir = [Math.cos(a), Math.sin(a)];
    disp.add(m);
    clamps.push(m);
  }

  let glow = null;
  if (!low) {
    glow = new THREE.PointLight(STATUS_COLORS.ready, 2, 5, 2);
    glow.name = 'dispenser.lightGlow';
    glow.position.set(0, -1.1, 0); // low enough not to flood the slats
    disp.add(glow);
  }

  // ---------------- button pedestal ----------------
  const ped = level.solids.find((s) => s.id === 'button.pedestal');
  const pw = ped.max[0] - ped.min[0], pd = ped.max[2] - ped.min[2], ph = ped.max[1] - ped.min[1];
  const btn = new THREE.Group();
  btn.name = 'button';
  btn.position.set((ped.min[0] + ped.max[0]) / 2, ped.min[1], (ped.min[2] + ped.max[2]) / 2);
  group.add(btn);
  const PLINTH = 0.06, TOP = 0.06, PP = 0.05;
  const frame = [rbox(pw, PLINTH, pd, 0.006, 0, PLINTH / 2, 0), rbox(pw, TOP, pd, 0.008, 0, ph - TOP / 2, 0)];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) frame.push(box(PP, ph - PLINTH - TOP, PP, sx * (pw - PP) / 2, (ph + PLINTH - TOP) / 2, sz * (pd - PP) / 2));
  mesh(merged(frame, 2), mats.machine, 'button.frame', btn);
  mesh(box(pw - 0.008, ph - PLINTH - TOP, pd - 0.008, 0, (ph + PLINTH - TOP) / 2, 0), mats.coated, 'button.body', btn);
  const strips = [];
  for (let k = 0; k < 4; k++) {
    const half = (k % 2 ? pw : pd) / 2;
    strips.push(box(0.03, 0.6, 0.002, 0, 0.47, half - 0.0025).rotateY((k * Math.PI) / 2));
  }
  mesh(merged(strips), status, 'button.lights', btn, false);
  const capR = level.button.radius - 0.012;
  const bezel = new THREE.LatheGeometry([
    new THREE.Vector2(capR + 0.004, 0), new THREE.Vector2(capR + 0.04, 0), new THREE.Vector2(capR + 0.04, 0.012),
    new THREE.Vector2(capR + 0.03, 0.022), new THREE.Vector2(capR + 0.004, 0.022), new THREE.Vector2(capR + 0.004, 0),
  ], seg);
  mesh(bezel.translate(0, ph, 0), chrome, 'button.bezel', btn);
  const cap = new THREE.Group();
  cap.name = 'button.cap';
  cap.position.y = level.button.position[1] - CAP_H - ped.min[1];
  btn.add(cap);
  const capRest = cap.position.y;
  mesh(new THREE.LatheGeometry([
    new THREE.Vector2(0, 0), new THREE.Vector2(capR, 0), new THREE.Vector2(capR, 0.03), new THREE.Vector2(capR - 0.003, 0.038),
    new THREE.Vector2(capR - 0.02, 0.045), new THREE.Vector2(capR - 0.06, 0.049), new THREE.Vector2(0, CAP_H),
  ], seg), capMat, 'button.capLens', cap);

  // ---------------- flush floor link: pedestal → landing square under the hatch ----------------
  const link = new THREE.Group();
  link.name = 'dispenser.link';
  group.add(link);
  const half = H - 0.035; // landing square, corner right under the conduit post
  const corner = [dx + cx * half, dz + cz * half];
  const startX = cx < 0 ? ped.max[0] : ped.min[0];
  const runs = [
    [startX, bz, corner[0], bz], [corner[0], bz, corner[0], corner[1]],
    [dx - half, dz - half, dx + half, dz - half], [dx - half, dz + half, dx + half, dz + half],
    [dx - half, dz - half, dx - half, dz + half], [dx + half, dz - half, dx + half, dz + half],
  ];
  const floorY = ped.min[1]; // the floor the pedestal stands on (chamber 3's lab is at -2)
  const bar = (w, h, [x0, z0, x1, z1]) => box(Math.abs(x1 - x0) + w, h, Math.abs(z1 - z0) + w, (x0 + x1) / 2, floorY, (z0 + z1) / 2);
  mesh(merged(runs.map((r) => bar(0.07, 0.002, r))), inset, 'link.inset', link, false).receiveShadow = true;
  const lights = mesh(merged(runs.map((r) => bar(0.032, 0.004, r))), status, 'link.lights', link, false);
  const linkGlow = opts.glow ? floorGlow(link, [lights], status.emissive, { power: () => status.emissiveIntensity / 2 }) : null; // Overload: the link blooms

  // ---------------- per-frame ----------------
  const colors = Object.fromEntries(Object.entries(STATUS_COLORS).map(([k, v]) => [k, new THREE.Color(v)]));
  const pose = [0, 0, 0];
  let pressT = Infinity, buzzT = Infinity;

  function update(snapshot = {}, frame = NO_FRAME) {
    const d = snapshot.dispenser ?? IDLE;
    const dt = frame.dt ?? 0;
    for (const e of frame.events ?? NO_FRAME.events) {
      if (e.kind !== 'button' || (e.supply != null && e.supply !== d.supply)) continue;
      pressT = 0;
      if (e.accepted === false) buzzT = 0;
    }
    pressT += dt; buzzT += dt;

    const key = d.blocked ? 'cooldown' : statusOf(d.state);
    const elapsed = d.elapsed ?? 0;
    const pulse = key === 'active' ? 0.5 + 0.5 * Math.sin(elapsed * TAU * 2.5) : d.blocked ? 0.5 + 0.5 * Math.sin(elapsed * TAU * 4) : 1;
    // modest intensities: AgX bleaches strong emissive towards white and red towards salmon
    const intensity = key === 'active' ? 0.9 + 1.4 * pulse : 0.35 + 0.35 * pulse;
    status.emissive.copy(colors[key]);
    status.emissiveIntensity = intensity;
    if (glow) { glow.color.copy(colors[key]); glow.intensity = 2.5 * intensity; }
    if (buzzT < 0.5) {
      capMat.emissive.copy(colors.cooldown);
      capMat.emissiveIntensity = Math.floor(buzzT * 14) % 2 ? 0.1 : 1.2;
    } else {
      capMat.emissive.copy(colors[key]);
      capMat.emissiveIntensity = intensity * 1.1;
    }

    const h = THREE.MathUtils.clamp(d.hatch ?? 0, 0, 1);
    for (const m of slats) {
      slatPose(m.userData.s + h * SHIFT, pose);
      m.position.set(m.userData.side * pose[0], pose[1], 0);
      m.rotation.z = m.userData.side * pose[2];
    }

    const c = d.state === 'stocked' ? 1 : d.state === 'preparing' ? smooth(0, 0.3, elapsed) : d.state === 'dispensing' ? 1 - smooth(0, 0.12, elapsed) : 0;
    const r = LATCH_OUT + (LATCH_IN - LATCH_OUT) * c;
    for (const m of clamps) m.position.set(m.userData.dir[0] * r, LATCH_Y, m.userData.dir[1] * r);

    cap.position.y = capRest - (pressT < 1 ? capOffset(pressT) : 0);
  }
  update();

  // A single circulating cell needs one articulated rig. The other supply
  // keeps its own live lamps and link but batches all closed moving parts.
  let faults;
  let assembly=group, select=update;
  if(level.supplies?.length){
    assembly=new THREE.Group();
    assembly.name='overload.stations';
    faults=createPillarFaults(level.supplies);
    assembly.add(group,faults.mesh);
    const parked=new THREE.Group(), batches=new Map();
    group.updateMatrixWorld(true);
    group.traverse(obj=>{
      if(!obj.isMesh)return;
      const mat=obj.material===capMat ? status : [status,glass,mats.coated].includes(obj.material) ? obj.material : mats.machine;
      if(!batches.has(mat))batches.set(mat,[]);
      batches.get(mat).push(obj.geometry.clone().applyMatrix4(obj.matrixWorld));
    });
    for(const [mat,parts] of batches){
      const idle=mesh(merged(parts),mat,'station.idle',parked,false);
      if(mat===glass)idle.renderOrder=GLASS_RENDER_ORDER;
      else idle.receiveShadow=true;
    }
    const lamps=[];
    const haloGeometry=own(pillarGlowGeometry(),geometries);
    const halos=level.supplies.map(({button})=>{
      const halo=new THREE.Mesh(haloGeometry,own(pillarGlowMaterial(),materials));
      halo.name='button.aura';
      halo.position.fromArray(button.position);
      halo.renderOrder=4;
      assembly.add(halo);
      return halo;
    });
    // Reuse the existing point light for spill on nearby machinery.
    if(glow)assembly.add(glow);
    const copies=level.supplies.map((station,i)=>{
      const copy=parked.clone();
      copy.name='supply.'+station.name;
      const lamp=own(status.clone(),materials);
      lamps.push(lamp);
      for(const child of copy.children)if(child.material===status)child.material=lamp;
      copy.scale.x=Math.sign((station.button.position[0]-station.dispenser.position[0])/(bx-dx));
      copy.position.x=station.dispenser.position[0]-copy.scale.x*dx;
      assembly.add(copy);
      return copy;
    });
    let last=-1;
    select=(snapshot={},frame)=>{
      const active=snapshot.dispenser?.supply??0;
      const index=snapshot.boss?.phase==='dead'?-1:active;
      if(last!==index){
        last=index;
        pressT=buzzT=Infinity;
        for(let i=0;i<copies.length;i++)copies[i].visible=i!==index;
        // The active assembly is mirrored when the button is to the right.
        if(index>=0){
          group.position.copy(copies[index].position);
          group.scale.copy(copies[index].scale);
        }
        group.traverse(obj=>{ if(obj.isMesh)obj.visible=index>=0; });
        if(glow && index<0)glow.intensity=0;
      }
      if(index>=0)update(snapshot,frame);
      faults.update(snapshot);
      if(glow && index<0)glow.intensity=0;
      if(glow && index>=0){
        glow.position.fromArray(level.supplies[index].dispenser.position);
        glow.position.y-=1.1;
      }
      // Follow the most recent strike, never switch sides with the pulse.
      let latest=0;
      for(let i=0;i<lamps.length;i++){
        const seconds=snapshot.dispenser?.disabled?.[i]??0;
        const lamp=i===index?status:lamps[i];
        const halo=halos[i];
        halo.visible=seconds>0;
        if(seconds>0){
          const age=5-seconds;
          const pulse=smooth(0,.42,seconds)*(.92+.13*Math.sin(age*5.1)+.055*Math.sin(age*12)+.45*Math.exp(-age*6));
          halo.material.uniforms.strength.value=pulse;
          lamp.emissive.setHex(0x937bff);
          lamp.emissiveIntensity=.18+.9*pulse;
          if(i===index){
            capMat.emissive.setHex(0x86d9ff);
            capMat.emissiveIntensity=.21+.65*pulse;
          }
          if(glow && seconds>latest){
            latest=seconds;
            glow.position.copy(halo.position);
            glow.position.y+=.55;
            glow.color.setHex(0x927bff);
            glow.intensity=1.7*pulse;
          }
        }else if(i!==index){
          lamp.emissive.copy(colors.ready);
          lamp.emissiveIntensity=index<0?0:.7;
        }
      }
    };
    select();
  }

  return {
    group:assembly,
    update:select,
    dispose() {
      assembly.removeFromParent();
      faults?.dispose();
      glow?.dispose();
      linkGlow?.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      if (ownMats) {
        for (const m of Object.values(ownMats)) if (m.isMaterial) m.dispose();
        for (const t of ownMats.textures) t.dispose();
      }
    },
  };
}
