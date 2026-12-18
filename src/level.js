// Shared geometry for the renderer, simulation and tests. Coordinates in metres, Y up.
// Solids are axis-aligned boxes {id, min, max, surface}; surface picks the visual family.
// Hosts reference a solid face: {id, solid, center, right, up, normal, width, height}.
//
// Chamber 1, Spillway: the onboarding run, one idea per space (plan, x east, z south; floor heights):
//
//   z -13         [exit lift] (2)
//   z -10.5  +------door------------------+
//            |  POWER DECK (2)  pad   B   |=booth (control room behind glass, x 8.5..11)
//   z -4     +--rail----------------------+
//            |~~~~~~~~~~ TRENCH (water) ~~|
//   z 0      |                            +-------+
//   z 2      +rail-+-----rail-------------+ LANDING|  (2)  P2 on the east wall
//            | BAY |  GALLERY (2) overlooks the hall  |
//   z 4.5    | (0) +======+-------riser-------------+
//            |A    G LOBBY |      PORTAL LAB (0)  P1 |
//            | cell G (0)  >                         |
//   z 11     +-----+------+=========glass============+
//                         |  PREP LAB (sealed, 0)    |
//   x       -8   -0.5 0  4.5                        12
//
// 1 lobby: arrive, board ahead. 2 portal lab: P1 low, P2 up on the landing; link them and walk
// through. 3 gallery: a look over the hall, then a one-way 2 m drop into 4 the cell bay: button,
// dispenser, carry. 5 carry the cell through A (bay west wall) to B over the trench; 6 pad, exit.
// The lift, door, pad, trench, B and the north deck are the original chamber's, unchanged.

const box = (id, surface, min, max) => ({ id, surface, min, max });

export const level = {
  id: 'relay-spillway',
  solids: [
    // ---- hall: trench, power deck, exit (unchanged) ----
    box('deck.north', 'deck', [-8, -3, -10], [8, 2, -4]),
    box('trench.floor', 'trench', [-8, -3.5, -4], [8, -3, 2]),
    box('wall.west', 'wall', [-8.5, -3.5, -10.5], [-8, 9, 4.7]),
    // east wall: a window into the control booth, beyond reach
    box('wall.east.low', 'wall', [8, -3.5, -10.5], [8.5, 5.3, -0.5]),
    box('wall.east.high', 'wall', [8, 7.6, -10.5], [8.5, 9, -0.5]),
    box('wall.east.n', 'wall', [8, 5.3, -10.5], [8.5, 7.6, -7]),
    box('wall.east.s', 'wall', [8, 5.3, -1.5], [8.5, 7.6, -0.5]),
    box('booth.floor', 'deck', [8.5, 4.8, -7.5], [11, 5.3, -1]),
    box('booth.back', 'wall', [11, 4.7, -7.5], [11.5, 8.1, -1]),
    box('booth.n', 'wall', [8.5, 5.3, -7.5], [11, 8.1, -7]),
    box('booth.s', 'wall', [8.5, 5.3, -1.5], [11, 8.1, -1]),
    box('booth.roof', 'ceiling', [8.5, 7.6, -7], [11, 8.1, -1.5]),
    box('wall.north.w', 'wall', [-8, 2, -10.5], [-6, 9, -10]),
    box('wall.north.e', 'wall', [-4, 2, -10.5], [8, 9, -10]),
    box('wall.north.lintel', 'wall', [-6, 5, -10.5], [-4, 9, -10]),
    box('ceiling', 'ceiling', [-8.5, 9, -10.5], [8.5, 9.5, 4.5]),
    box('panel.B', 'trim', [2, 2, -10], [6, 4.8, -9]),
    box('frame.B.left', 'trim', [1.6, 2, -10], [2, 5.2, -8.8]),
    box('frame.B.right', 'trim', [6, 2, -10], [6.4, 5.2, -8.8]),
    box('frame.B.top', 'trim', [2, 4.8, -10], [6, 5.2, -8.8]),
    // threshold under the door; the rest of the vestibule floor is the exit lift's cab floor
    box('vestibule.floor', 'deck', [-6, 1.5, -10.5], [-4, 2, -10]),
    box('vestibule.west', 'wall', [-6.5, 1.5, -13.5], [-6, 5.5, -10.5]),
    box('vestibule.east', 'wall', [-4, 1.5, -13.5], [-3.5, 5.5, -10.5]),
    box('vestibule.back', 'wall', [-6, 1.5, -13.5], [-4, 5.5, -13]),
    box('vestibule.roof', 'ceiling', [-6, 5, -13], [-4, 5.5, -10.5]),

    // ---- 1 lobby (cut around the arrival lift shaft, x 1..3, z 8..10) ----
    box('deck.lobby', 'deck', [0, -3, 5], [4.5, 0, 8]),
    box('deck.lobby.w', 'deck', [0, -3, 8], [1, 0, 11]),
    box('deck.lobby.e', 'deck', [3, -3, 8], [4, 0, 11]),
    box('deck.lobby.s', 'deck', [1, -3, 10], [3, 0, 11]),
    box('wall.lobby.n', 'wall', [0, -3, 4.5], [4.5, 9, 5]), // the board wall; the gallery's back above
    box('wall.lobby.e', 'wall', [4, -3, 8], [4.5, 7, 11.5]),
    box('lintel.lobby', 'wall', [4, 4.5, 5], [4.5, 7, 8]),
    box('wall.lobby.s', 'wall', [0, -3, 11], [4, 5, 11.5]),
    box('ceiling.lobby', 'ceiling', [0, 4.5, 5], [4, 5, 11]),
    // glass partition between the lobby and the cell bay: the cell is in sight from the start
    box('wall.bay.e.n', 'wall', [-0.5, 0, 4.5], [0, 9, 5.2]),
    box('wall.bay.e.s', 'wall', [-0.5, 0, 10.4], [0, 9, 11]),
    box('wall.bay.e.top', 'wall', [-0.5, 3.4, 5.2], [0, 9, 10.4]),
    { ...box('glass.bay', 'glass', [-0.28, 0, 5.2], [-0.22, 3.4, 10.4]), kit: true, glass: { state: 'intact', bays: 4 } },

    // ---- 2 portal lab, the landing above it and P1 / P2 on the east wall ----
    box('deck.lab', 'deck', [4.5, -3, 4.5], [12, 0, 11]),
    box('deck.landing', 'deck', [8, -3, 0], [12, 2, 4.5]),
    box('wall.landing.n', 'wall', [8, -3.5, -0.5], [12.5, 7, 0]),
    box('wall.east.lab.s', 'wall', [12, -3, 9.2], [12.5, 7, 11.5]),
    box('wall.east.p1.low', 'wall', [12, -3, 6.8], [12.5, 0, 9.2]),
    box('wall.east.p1.high', 'wall', [12, 2.8, 6.8], [12.5, 7, 9.2]),
    box('wall.east.mid', 'wall', [12, -3, 3.45], [12.5, 7, 6.8]),
    box('wall.east.p2.low', 'wall', [12, -3, 1.05], [12.5, 2, 3.45]),
    box('wall.east.p2.high', 'wall', [12, 4.8, 1.05], [12.5, 7, 3.45]),
    box('wall.east.p2.n', 'wall', [12, -3, 0], [12.5, 7, 1.05]),
    // wall panels run back through the wall: a portal only lets a body through its own panel
    box('panel.P1', 'trim', [11.8, 0, 6.8], [13, 2.8, 9.2]),
    box('panel.P2', 'trim', [11.8, 2, 1.05], [13, 4.8, 3.45]),
    box('ceiling.lab', 'ceiling', [4, 7, 4.5], [12.5, 7.5, 11.5]),
    box('ceiling.landing', 'ceiling', [8.5, 7, -0.5], [12.5, 7.5, 4.5]),
    box('soffit.lab', 'wall', [4.5, 7.5, 4.5], [8.5, 9, 5]),
    box('soffit.landing', 'wall', [8, 7, -0.5], [8.5, 9, 4.5]),
    // sealed prep lab behind the lab's south glass (render only beyond the glass)
    box('deck.prep', 'deck', [4.5, -3, 11], [12, 0, 15]),
    { ...box('glass.prep', 'glass', [4.5, 0, 11.22], [12, 3, 11.28]), kit: true, glass: { state: 'intact', bays: 5 } },
    box('wall.prep.top', 'wall', [4.5, 3, 11], [12, 7, 11.5]),
    box('wall.prep.w', 'wall', [4, -3, 11.5], [4.5, 4.5, 15.5]),
    box('wall.prep.e', 'wall', [12, -3, 11.5], [12.5, 4.5, 15.5]),
    box('wall.prep.s', 'wall', [4.5, -3, 15], [12, 4.5, 15.5]),
    box('ceiling.prep', 'ceiling', [4.5, 4, 11.5], [12, 4.5, 15]),

    // ---- 3 gallery over the trench ----
    box('deck.gallery', 'deck', [0, -3, 2], [8, 2, 4.5]),

    // ---- 4 cell bay, panel A on its west wall ----
    box('deck.bay', 'deck', [-8, -3, 2], [0, 0, 11]),
    box('wall.west.a.low', 'wall', [-8.5, -3, 4.7], [-8, 0, 7.3]),
    box('wall.west.a.high', 'wall', [-8.5, 2.8, 4.7], [-8, 9, 7.3]),
    box('wall.west.s', 'wall', [-8.5, -3, 7.3], [-8, 9, 11.5]),
    box('panel.A', 'trim', [-9, 0, 4.7], [-7.8, 2.8, 7.3]),
    box('wall.south.bay', 'wall', [-8, -3, 11], [-0.5, 9, 11.5]),
    box('ceiling.bay', 'ceiling', [-8.5, 9, 4.5], [0, 9.5, 11.5]),

    // Glass: solid to bodies and shots, never a host. Frames and brackets are visual only.
    box('glass.observation', 'glass', [8.2, 5.3, -7], [8.26, 7.6, -1.5]),
    // waist-high safety screens on the trench edges (too tall to jump: a jump clears 0.97 m).
    // The north one stays west of B so fling landings stay clear.
    box('glass.rail', 'glass', [-7.6, 2, -4.12], [1, 2.95, -4.08]),
    box('glass.rail.bay', 'glass', [-8, 0, 2.08], [0, 1.2, 2.12]),
    box('glass.rail.gallery', 'glass', [0, 2, 2.08], [8.12, 3.2, 2.12]),
    box('glass.rail.landing', 'glass', [8.08, 2, 0], [8.12, 3.2, 2.08]),
    // 'prop' solids are collision for rendered machinery; the chamber shell skips them
    box('dispenser.tube', 'prop', [-4.45, 3, 7.05], [-3.55, 9, 7.95]),
    box('button.pedestal', 'prop', [-2.22, 0, 8.58], [-1.78, 0.95, 9.02]),
    // lift cab floors at rest, flush with the deck (src/sim/lift.js moves them when lifts run)
    box('lift.arrival.floor', 'prop', [1, -0.25, 8], [3, 0, 10]),
    box('lift.exit.floor', 'prop', [-6, 1.75, -13], [-4, 2, -10.5]),
  ],
  hosts: [
    // the crossing: A on the bay's west wall, B high on the north wall over the trench
    { id: 'A', solid: 'panel.A', center: [-7.8, 1.4, 6], right: [0, 0, -1], up: [0, 1, 0], normal: [1, 0, 0], width: 2.4, height: 2.8 },
    { id: 'B', solid: 'panel.B', center: [4, 3.4, -9], right: [1, 0, 0], up: [0, 1, 0], normal: [0, 0, 1], width: 4, height: 2.8 },
    // the lesson pair: P1 on the lab floor, P2 up on the landing, both on the east wall
    { id: 'P1', solid: 'panel.P1', center: [11.8, 1.4, 8], right: [0, 0, 1], up: [0, 1, 0], normal: [-1, 0, 0], width: 2.4, height: 2.8 },
    { id: 'P2', solid: 'panel.P2', center: [11.8, 3.4, 2.25], right: [0, 0, 1], up: [0, 1, 0], normal: [-1, 0, 0], width: 2.4, height: 2.8 },
  ],
  triggers: [
    { id: 'hazard.water', kind: 'hazard', min: [-8, -3, -4], max: [8, -1.5, 2] },
    { id: 'exit', kind: 'exit', min: [-6, 2, -13], max: [-4, 4, -11.5] },
  ],
  // Air volumes the lab kit (src/chamber/labKit.js) dresses: inset wall panels, plated floors,
  // coffered ceilings. Spillway is the intact lab: no damage, every light on.
  spaces: [
    { id: 'deck', min: [-8, 2, -10], max: [8, 9, -4] },
    { id: 'trench', min: [-8, -3, -4], max: [8, 9, 2] },
    { id: 'gallery', min: [0, 2, 2], max: [8, 9, 4.5] },
    { id: 'landing', min: [8, 2, 0], max: [12, 7, 4.5] },
    { id: 'lab', min: [4, 0, 4.5], max: [12, 7, 11] },
    { id: 'lobby', min: [0, 0, 5], max: [4.5, 4.5, 11], guide: 0.6 },
    { id: 'bay', min: [-8, 0, 2], max: [0, 9, 11] },
    { id: 'prep', min: [4.5, 0, 11.5], max: [12, 4, 15], sealed: true },
    { id: 'booth', min: [8.5, 5.3, -7], max: [11, 7.6, -1.5], sealed: true },
  ],
  // Floor guide dots, one polyline per beat (lobby → P1, P2 → the bay drop, bay → button → A);
  // each lights as its space is reached (render only).
  guide: [
    [[2, 0, 7.4], [2, 0, 6.6], [10.4, 0, 6.6], [10.4, 0, 8]],
    [[10.6, 2, 2.25], [9.4, 2, 3.4], [0.6, 2, 3.4]],
    [[-1.2, 0, 3.4], [-1.2, 0, 8], [-3.2, 0, 8], [-3.2, 0, 6], [-7.2, 0, 6]],
  ],
  // Tutorial spaces in order (render, story and board only; the sim ignores them).
  zones: [
    { id: 'lobby', min: [0, -7, 5], max: [4.5, 5, 11] }, // down to the arrival cab's start
    { id: 'lab', min: [4.5, -1, 4.5], max: [12, 7, 11] },
    { id: 'gallery', min: [0, 1.5, 0], max: [12, 7, 4.5] },
    { id: 'bay', min: [-8, -1, 2], max: [0, 9, 11] },
    { id: 'deck', min: [-8, 1.5, -10.5], max: [8, 9, -4] },
  ],
  // Lift cabs in floor shafts (src/sim/lift.js). With lifts running the player starts in the
  // arrival cab instead of at spawn. floor = top centre of the cab floor at rest,
  // size = footprint (x, z), door = side the doors face (-1 min z, +1 max z), solid = cab floor,
  // throat = depth of the tight shaft through the deck before it opens out, well = clearance
  // round the cab below it (both render only).
  lifts: {
    arrival: { id: 'lift.arrival', floor: [2, 0, 9], size: [2, 2], door: -1, solid: 'lift.arrival.floor', throat: 3 },
    // The rear half metre of the platform carries the lift machinery.
    exit: { id: 'lift.exit', floor: [-5, 2, -11.75], size: [2, 2.5], rearClearance: 0.5, door: 1, solid: 'lift.exit.floor', throat: 0.6, well: 0.4 },
  },
  spawn: { id: 'spawn', position: [2, 0, 6.5], yaw: 0 },
  // stocked: the run starts with the cell held up in the dispenser tube; the button lets it down
  cell: { id: 'cell', position: [-4, 0.3, 7.5], size: 0.6, stocked: true },
  // Ceiling tube delivering the cell. position = hatch bottom centre; the reset cell rests below it.
  dispenser: { id: 'dispenser', position: [-4, 3, 7.5], radius: 0.45, top: 9 },
  // Pedestal push button. position = top centre of the cap; pressed with E within reach and clear sight.
  button: { id: 'button', position: [-2, 1.0, 8.8], radius: 0.16, reach: 1.8 },
  // position = plate top centre at rest; plate top sits at position.y - padDepth
  pad: { id: 'pad', position: [-2, 2, -6.5], radius: 0.6 },
  // position = bottom centre of the opening, mid-thickness of the wall
  door: { id: 'door', position: [-5, 2, -10.25], width: 2, height: 3, depth: 0.5, leafDepth: 0.12, normal: [0, 0, 1] },
};

// Which tutorial space a point is in (first match), or null.
export const zoneAt = (lv, p) => lv.zones?.find((z) => p.every((v, k) => v >= z.min[k] && v <= z.max[k]))?.id ?? null;
