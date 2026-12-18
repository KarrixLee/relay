// Lift cabs: shared geometry and motion for the simulation (collision) and the renderer.
// A cab is a square-plan box riding a floor shaft. Its footprint is level.lifts[id].size
// (x, z) centred on `floor` (top centre of the cab floor at rest); `door` is the side the doors
// face (-1 = min z, +1 = max z). Offsets are vertical, metres, 0 = at rest flush with the deck.

export const CAB = {
  inset: 0.03,      // walls stand this far inside the footprint (guide shoes use the gap)
  wall: 0.08,       // side and back wall thickness
  front: 0.16,      // front wall depth (the leaves run in a pocket inside it)
  leaf: 0.05,       // door leaf thickness
  plinth: 0.25,     // floor slab under the walking surface
  height: 2.6,      // clear interior height
  crown: 0.4,       // roof slab plus machinery crown above the interior
  door: 0.96,       // clear door opening width
  doorHeight: 2.2,
};

// Times in seconds. Arrival: ride (rise and decelerate), bounce and settle, doors open.
export const LIFT = {
  depth: 6,          // cab floor starts this far below its rest height
  ride: 3.2,
  vEnd: 0.35,        // speed at the stop; a damped bounce takes it from there
  bounceHz: 3.2, bounceDamp: 9,
  settle: 0.45,      // stop → doors start (pneumatic hiss)
  doorTime: 0.8,
  chime: 0.3,        // after the stop
  resetFrom: 2.2,    // a reset replays the arrival from here (last metre and the stop)
  close: 0.9, hold: 0.35, descend: 3.0,
};
LIFT.arrive = LIFT.ride + LIFT.settle + LIFT.doorTime;

const smooth = x => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

// Arrival cab offset at time t into out.offset: cubic Hermite rise ending at vEnd, then a
// damped bounce. Written, not returned: a returned double is boxed, and the renderer calls
// this every frame.
function arrivalOffset(t, out) {
  const { depth, ride, vEnd } = LIFT;
  if (t <= 0) out.offset = -depth;
  else if (t < ride) {
    const u = t / ride, m1 = vEnd * ride / depth;
    out.offset = -depth + depth * ((u * u * u - u * u) * m1 + 3 * u * u - 2 * u * u * u);
  } else {
    const w = 2 * Math.PI * LIFT.bounceHz, tau = t - ride;
    out.offset = (vEnd / w) * Math.exp(-LIFT.bounceDamp * tau) * Math.sin(w * tau);
  }
}

// → {offset, doors} for a lift in a phase at phase time t. Pure; the renderer calls it too.
export function liftPose(phase, t, out = { offset: 0, doors: 1 }) {
  out.offset = 0; out.doors = 1;
  if (phase === 'arriving') {
    arrivalOffset(t, out);
    out.doors = smooth((t - LIFT.ride - LIFT.settle) / LIFT.doorTime);
  } else if (phase === 'closing') out.doors = 1 - smooth(t / LIFT.close);
  else if (phase === 'departing') { out.doors = 0; out.offset = -LIFT.depth * smooth(t / LIFT.descend); }
  else if (phase === 'gone') { out.doors = 0; out.offset = -LIFT.depth; }
  return out;
}

// The run is over once the exit cab has gone (or there is no exit lift sequence).
export const runOver = s => !!s.won && !['open', 'closing', 'departing'].includes(s.lifts?.exit?.phase);

// Collision boxes of a cab at an offset and door fraction (0 closed, 1 open):
// [{id, part, min, max}]. part: floor, wall, front, header, roof, leaf.
export function cabBoxes(def, offset = 0, doors = 1) {
  const [cx, fy, cz] = def.floor, hx = def.size[0] / 2, hz = def.size[1] / 2, s = def.door;
  const y = fy + offset, top = y + CAB.height, i = CAB.inset;
  const x0 = cx - hx + i, x1 = cx + hx - i;
  const zf = cz + s * (hz - i), zfi = zf - s * CAB.front;   // front outer / inner face
  const zb = cz - s * (hz - i - (def.rearClearance ?? 0)), zbi = zb + s * CAB.wall;    // back outer / inner face
  const zr = (a, b) => [Math.min(a, b), Math.max(a, b)];
  const out = [];
  const put = (part, name, [ax, ay, az], [bx, by, bz]) => out.push({ id: `${def.id}.${name}`, part, min: [ax, ay, az], max: [bx, by, bz] });
  const [fz0, fz1] = zr(zf, zfi), [bz0, bz1] = zr(zb, zbi), [sz0, sz1] = zr(zf, zb);
  put('floor', 'floor', [cx - hx, y - CAB.plinth, cz - hz], [cx + hx, y, cz + hz]);
  put('roof', 'roof', [x0, top, sz0], [x1, top + CAB.crown, sz1]);
  put('wall', 'back', [x0, y, bz0], [x1, top, bz1]);
  put('wall', 'left', [x0, y, sz0], [x0 + CAB.wall, top, sz1]);
  put('wall', 'right', [x1 - CAB.wall, y, sz0], [x1, top, sz1]);
  const d = CAB.door / 2;
  put('front', 'jambL', [x0, y, fz0], [cx - d, top, fz1]);
  put('front', 'jambR', [cx + d, y, fz0], [x1, top, fz1]);
  put('header', 'header', [cx - d, y + CAB.doorHeight, fz0], [cx + d, top, fz1]);
  // leaves: d wide each, centred in the front wall depth, sliding into the jamb pockets
  const lz = (zf + zfi) / 2, l0 = lz - CAB.leaf / 2, l1 = lz + CAB.leaf / 2, slide = d * doors;
  put('leaf', 'leafL', [cx - d - slide, y, l0], [cx - slide, y + CAB.doorHeight, l1]);
  put('leaf', 'leafR', [cx + slide, y, l0], [cx + d + slide, y + CAB.doorHeight, l1]);
  return out;
}

// Region a body must be clear of before the leaves may close: the leaf plane across the
// opening, grown by `pad` (a body's half width) on every side.
export function doorway(def, pad = 0) {
  const [cx, fy, cz] = def.floor, hz = def.size[1] / 2, s = def.door;
  const zf = cz + s * (hz - CAB.inset), zfi = zf - s * CAB.front, d = CAB.door / 2;
  return { min: [cx - d - pad, fy - pad, Math.min(zf, zfi) - pad], max: [cx + d + pad, fy + CAB.doorHeight + pad, Math.max(zf, zfi) + pad] };
}
