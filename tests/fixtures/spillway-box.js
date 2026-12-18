// The original Spillway box (before the tutorial layout): a fixed fixture for the mechanics tests,
// so physics, portals, the cube and the dispenser are tested against geometry that never moves.
// Hosts reference a solid face: {id, solid, center, right, up, normal, width, height}.

const box = (id, surface, min, max) => ({ id, surface, min, max });

export const level = {
  id: 'relay-spillway',
  solids: [
    // decks are solid down to the trench floor so their trench faces are real collision
    // the south deck is cut around the arrival lift shaft (x 1..3, z 8..10); deck.south keeps C
    box('deck.south', 'deck', [-8, -3, 2], [8, 0, 8]),
    box('deck.south.w', 'deck', [-8, -3, 8], [1, 0, 11]),
    box('deck.south.e', 'deck', [3, -3, 8], [8, 0, 11]),
    box('deck.south.s', 'deck', [1, -3, 10], [3, 0, 11]),
    box('deck.north', 'deck', [-8, -3, -10], [8, 2, -4]),
    box('trench.floor', 'trench', [-8, -3.5, -4], [8, -3, 2]),
    box('wall.west', 'wall', [-8.5, -3.5, -10.5], [-8, 9, 11.5]),
    // east wall is split around an observation window into a booth beyond reach
    box('wall.east.low', 'wall', [8, -3.5, -10.5], [8.5, 4.2, 11.5]),
    box('wall.east.high', 'wall', [8, 6.6, -10.5], [8.5, 9, 11.5]),
    box('wall.east.n', 'wall', [8, 4.2, -10.5], [8.5, 6.6, -3]),
    box('wall.east.s', 'wall', [8, 4.2, 3], [8.5, 6.6, 11.5]),
    box('booth.floor', 'deck', [8.5, 3.7, -3.5], [11, 4.2, 3.5]),
    box('booth.back', 'wall', [11, 3.7, -3.5], [11.5, 7.1, 3.5]),
    box('booth.n', 'wall', [8.5, 4.2, -3.5], [11, 7.1, -3]),
    box('booth.s', 'wall', [8.5, 4.2, 3], [11, 7.1, 3.5]),
    box('booth.roof', 'ceiling', [8.5, 6.6, -3], [11, 7.1, 3]),
    box('wall.south', 'wall', [-8, -3.5, 11], [8, 9, 11.5]),
    box('wall.north.w', 'wall', [-8, 2, -10.5], [-6, 9, -10]),
    box('wall.north.e', 'wall', [-4, 2, -10.5], [8, 9, -10]),
    box('wall.north.lintel', 'wall', [-6, 5, -10.5], [-4, 9, -10]),
    box('ceiling', 'ceiling', [-8.5, 9, -10.5], [8.5, 9.5, 11.5]),
    box('panel.A', 'trim', [-6, 0, 2.6], [-2, 3.2, 3]),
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
    // Glass: solid to bodies and shots, never a host. Frames and brackets are visual only.
    box('glass.observation', 'glass', [8.2, 4.2, -3], [8.26, 6.6, 3]),
    // safety screen on the north trench edge, west of B so fling landings stay clear
    box('glass.rail', 'glass', [-7.6, 2, -4.12], [1, 2.95, -4.08]),
    // 'prop' solids are collision for rendered machinery; the chamber shell skips them
    box('dispenser.tube', 'prop', [-1.45, 3, 4.05], [-0.55, 9, 4.95]),
    box('button.pedestal', 'prop', [-2.62, 0, 6.68], [-2.18, 0.95, 7.12]),
    // lift cab floors at rest, flush with the deck (src/sim/lift.js moves them when lifts run)
    box('lift.arrival.floor', 'prop', [1, -0.25, 8], [3, 0, 10]),
    box('lift.exit.floor', 'prop', [-6, 1.75, -13], [-4, 2, -10.5]),
  ],
  hosts: [
    { id: 'A', solid: 'panel.A', center: [-4, 1.4, 3], right: [1, 0, 0], up: [0, 1, 0], normal: [0, 0, 1], width: 4, height: 2.8 },
    { id: 'B', solid: 'panel.B', center: [4, 3.4, -9], right: [1, 0, 0], up: [0, 1, 0], normal: [0, 0, 1], width: 4, height: 2.8 },
    { id: 'C', solid: 'deck.south', center: [4, 0, 5], right: [1, 0, 0], up: [0, 0, -1], normal: [0, 1, 0], width: 4, height: 4 },
  ],
  triggers: [
    { id: 'hazard.water', kind: 'hazard', min: [-8, -3, -4], max: [8, -1.5, 2] },
    { id: 'exit', kind: 'exit', min: [-6, 2, -13], max: [-4, 4, -11.5] },
  ],
  // Lift cabs in floor shafts (src/sim/lift.js). With lifts running the player starts in the
  // arrival cab instead of at spawn. floor = top centre of the cab floor at rest,
  // size = footprint (x, z), door = side the doors face (-1 min z, +1 max z), solid = cab floor,
  // throat = depth of the tight shaft through the deck before it opens out, well = clearance
  // round the cab below it (both render only).
  lifts: {
    arrival: { id: 'lift.arrival', floor: [2, 0, 9], size: [2, 2], door: -1, solid: 'lift.arrival.floor', throat: 3 },
    exit: { id: 'lift.exit', floor: [-5, 2, -11.75], size: [2, 2.5], door: 1, solid: 'lift.exit.floor', throat: 0.6, well: 0.4 },
  },
  spawn: { id: 'spawn', position: [0, 0, 9], yaw: 0 },
  cell: { id: 'cell', position: [-1, 0.3, 4.5], size: 0.6 },
  // Ceiling tube delivering the cell. position = hatch bottom centre; the reset cell rests below it.
  dispenser: { id: 'dispenser', position: [-1, 3, 4.5], radius: 0.45, top: 9 },
  // Pedestal push button. position = top centre of the cap; pressed with E within reach and clear sight.
  button: { id: 'button', position: [-2.4, 1.0, 6.9], radius: 0.16, reach: 1.8 },
  // position = plate top centre at rest; plate top sits at position.y - padDepth
  pad: { id: 'pad', position: [-2, 2, -6.5], radius: 0.6 },
  // position = bottom centre of the opening, mid-thickness of the wall
  door: { id: 'door', position: [-5, 2, -10.25], width: 2, height: 3, depth: 0.5, leafDepth: 0.12, normal: [0, 0, 1] },
};
