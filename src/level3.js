// Chamber 3, Lockdown: the ship's security robots have gone hostile. Same schema as src/level2.js,
// plus robots (floor-standing, gyro-balanced security units: sight cone, lock-on, electric bolts;
// src/sim/security.js) that can be picked up, carried and thrown like the cell, and once knocked
// over never stand again, and checkpoints (where a death puts you back once you have reached them).
// Deeper into the wreck than Breach: a balcony floor fallen into the hall below, a collapsed ceiling
// bay, dead light runs, and the units that were meant to keep the deck safe shooting at anyone.
//
// Plan (x east, z south; floor heights in brackets). The run winds north through four spaces on
// three levels: an S, never a box.
//
//   z -42          [exit vestibule]
//   z -38   +--DAIS(4.4)------K---[door]:|-------+H        ATRIUM, upper LEDGE (2): the exit; the pad
//          M| pad  |   R3 (on the lip,  ':'      |         up on the DAIS; R3 stands on the ledge
//           |------+   facing south) ion field   |         back from its lip, watching the floor
//   z -26   +=========G=========ledge face=====+  <- dead ground under the lip: R3 can't see in
//           | ATRIUM floor (-2)               [  entry from the gauntlet (z -22..-18)
//   z -11  E<~~~~~~~~~~~~~~~ beam ~~~~~~~~~ [emitter      | GAUNTLET (-2), x -8.5..-4.5
//   z -8    +-------------F (mid)-------------+           | R2 on the floor at z -12,
//          x -33                            x -9          |   facing south down the gauntlet
//                                                         |
//   z 6                                   +---door-------+-----------------------------+
//                                         |  CELL LAB (-2)   button  dispenser         |
//   z 17.5                                +------------------------------+ neck +------+
//   z 24    +---------------------------------------------------------- +  :   +------+
//           | SENTRY HALL (-2)     slab        crates   column            R1 (on the   |
//           |   (the collapsed ceiling bay and wreckage are cover)      floor, facing west)
//   z 41.6  |POCKET+=====glass=====+ board                                             |
//           | (-2) |  OBS (0)  R0  |  <- balcony; its west floor fell into the pocket   |
//   z 50    +------+-----+ :+------+----------------------------------------------------+
//                        |  | ARRIVAL corridor (0), spawn
//   z 60                 +--+  (sealed bulkhead)
//          x -10    -2   2   6                                                     x 12
//   ':' = an ion field (EF): the arrival doorway, the neck, across the ledge west of H.
//
// The lesson order, one idea at a time, each a new way past a unit:
//  1 OBS: the first live unit seen through glass (glass blocks sight and bolts), the board beside
//    it; a dead one (R0) lies on the balcony: pick it up, carry it, throw it (E), no risk.
//  2 SENTRY HALL: drop through the collapsed floor; R1 sweeps the hall: move cover to cover while
//    it looks away (it locks on, amber to red over 1.1 s, before it fires: break sight and it
//    gives up), round behind it where it is blind, pick it up and throw it down: it can't get up.
//    Or link W and X across the hall, flank R1 and carry it into the recycling field.
//  3 CELL LAB: the button lets the cell down. GAUNTLET: R2 watches the open line between two staggered baffles; carry
//    the cell and keep it between you and its slit (the cell blocks sight and bolts), walk up and
//    throw the cell into it: knocked over. Take it back and jump the bulkhead from the blue pool.
//  4 ATRIUM: from the dead ground under the ledge, link E (in the beam) and F (on the south wall,
//    level with R3): the beam burns R3 out and charges the bank on the opposite wall.
//  5 THE EF: the field across the ledge destroys a cell and stops portal shots, so the cell can't
//    be carried to the dais. From the open floor link G (low in the ledge face) and M (over the
//    dais, seen past the field's end); carry the cell into G and out of M onto the dais, set it
//    on the pad, then ride the launcher to the exit lift.

const box = (id, surface, min, max, extra) => ({ id, surface, min, max, ...extra });
const kit = (id, surface, min, max, extra) => ({ id, surface, min, max, kit: true, ...extra });
const pane = (id, min, max, glass) => ({ id, surface: 'glass', min, max, kit: true, glass });
const T = Math.PI;

export const level = {
  id: 'relay-lockdown',
  title: 'Lockdown',
  solids: [
    // ---- ARRIVAL corridor (0): x -2..2, z 50..60; a shut bulkhead behind spawn ----
    box('deck.corridor', 'deck', [-2, -0.5, 50], [2, 0, 56]),
    box('deck.corridor.w', 'deck', [-2, -0.5, 56], [-1, 0, 58]),
    box('deck.corridor.e', 'deck', [1, -0.5, 56], [2, 0, 58]),
    box('deck.corridor.s', 'deck', [-2, -0.5, 58], [2, 0, 60]),
    box('lift.arrival.floor', 'prop', [-1, -0.25, 56], [1, 0, 58]),
    box('wall.corridor.w', 'wall', [-2.5, -0.5, 50.5], [-2, 3.8, 60.4]),
    box('wall.corridor.e', 'wall', [2, -0.5, 50.5], [2.5, 3.8, 60.4]),
    box('ceiling.corridor', 'ceiling', [-2.5, 3.8, 50.5], [2.5, 4.2, 60.4]),
    box('corridor.end.w', 'wall', [-2, 0, 60], [-1.3, 3.8, 60.4]),
    box('corridor.end.e', 'wall', [1.3, 0, 60], [2, 3.8, 60.4]),
    box('corridor.end.head', 'wall', [-1.3, 2.7, 60], [1.3, 3.8, 60.4]),
    box('corridor.door', 'wall', [-1.3, 0, 60], [1.3, 2.7, 60.4], { custom: true, door: { face: [0, 0, -1] } }),

    // ---- OBS balcony (0): x -10..6, z 41.6..50; its west floor (x < -6, z < 46.5) is gone ----
    box('deck.obs', 'deck', [-6, -2, 41.6], [6, 0, 50]),
    box('deck.obs.w', 'deck', [-10, -2, 46.5], [-6, 0, 50]),
    box('wall.obs.e', 'wall', [6, 0, 41.6], [6.5, 4.6, 50.5]),
    box('wall.obs.s.w', 'wall', [-10.5, 0, 50], [-2, 4.6, 50.5]),
    box('wall.obs.s.e', 'wall', [2, 0, 50], [6.5, 4.6, 50.5]),
    box('wall.obs.s.head', 'wall', [-2, 3.8, 50], [2, 4.6, 50.5]),
    box('ceiling.obs', 'ceiling', [-10.5, 4.6, 41.6], [6.5, 5, 50.5]),
    // the north wall over the hall: glass in the middle, the board east of it; over the pocket it
    // hangs on (the floor under it fell away)
    box('wall.obs.n.w', 'wall', [-10, 0, 41.2], [-5, 6, 41.6]),
    box('wall.obs.n.e', 'wall', [2, 0, 41.2], [6, 6, 41.6]),
    box('wall.obs.n.top', 'wall', [-5, 3, 41.2], [2, 6, 41.6]),
    pane('glass.obs', [-5, 0, 41.35], [2, 3, 41.45], { state: 'cracked', cracks: 3, bays: 4, seed: 31 }),

    // ---- SENTRY HALL (-2): x -10..12, z 24..41.2, ceiling 6; the pocket under the fallen floor ----
    box('deck.hall', 'deck', [-10, -3, 24], [12, -2, 41.6]),
    box('deck.pocket', 'deck', [-10, -3, 41.6], [-6, -2, 46.5]),
    box('wall.hall.w', 'wall', [-10.5, -3, 23.5], [-10, 6.5, 50.5]),
    box('wall.hall.e', 'wall', [12, -3, 23.5], [12.5, 6.5, 41.6]),
    box('wall.hall.s', 'wall', [6, -3, 41.2], [12.5, 6, 41.6]),
    box('wall.hall.s.low', 'wall', [-6, -2, 41.2], [6, 0, 41.6]), // under the balcony: no slot to the void
    box('wall.hall.n.w', 'wall', [-10.5, -3, 23.5], [8, 6.5, 24]),
    box('wall.hall.n.e', 'wall', [11, -3, 23.5], [12.5, 6.5, 24]),
    box('wall.hall.n.head', 'wall', [8, 1.4, 23.5], [11, 6.5, 24]),
    // the hall's ceiling, torn open over the fallen bay (x -6.5..-1, z 32..37.5); the deck above caps it
    box('ceiling.hall.n', 'ceiling', [-10.5, 6, 23.5], [12.5, 6.5, 32]),
    box('ceiling.hall.s', 'ceiling', [-10.5, 6, 37.5], [12.5, 6.5, 41.2]),
    box('ceiling.hall.w', 'ceiling', [-10.5, 6, 32], [-6.5, 6.5, 37.5]),
    box('ceiling.hall.e', 'ceiling', [-1, 6, 32], [12.5, 6.5, 37.5]),
    box('ceiling.hall.void', 'ceiling', [-6.5, 8.5, 32], [-1, 9, 37.5], { custom: true }),
    // Portal route across the exposed southern lane to R1's blind side.
    box('panel.W', 'trim', [-10, -2, 37.8], [-9, 0.8, 40.2]),
    box('panel.X', 'trim', [11, -2, 37.8], [12, 0.8, 40.2]),
    // cover: the collapsed ceiling bay, a run of toppled cabinets, a column (drawn by lockdown.js)
    box('cover.slab', 'prop', [-6, -2, 32.5], [-1.5, 1, 37]),
    box('cover.crates', 'prop', [1.5, -2, 27.5], [4.5, 0.6, 30.5]),
    box('cover.column', 'wall', [7, -2, 26.6], [8.2, 6, 27.8]),

    // ---- NECK (-2): x 8..11, z 17.5..23.5, the dog-leg into the lab ----
    box('deck.neck', 'deck', [8, -3, 17.5], [11, -2, 23.5]),
    box('wall.neck.w', 'wall', [7.5, -2, 18], [8, 1.4, 23.5]),
    box('wall.neck.e', 'wall', [11, -2, 18], [11.5, 1.4, 23.5]),
    box('ceiling.neck', 'ceiling', [7.5, 1.4, 18], [11.5, 1.8, 23.5]),

    // ---- CELL LAB (-2): x -4..12, z 6..17.5, ceiling 2 ----
    // The grates support bodies while either stream can be routed into the gauntlet.
    box('deck.lab', 'deck', [-4, -3, 6], [12, -2, 13]),
    box('deck.lab.s', 'deck', [-4, -3, 17], [12, -2, 17.5]),
    box('deck.lab.w', 'deck', [-4, -3, 13], [-3, -2, 17]),
    box('deck.lab.mid', 'deck', [1, -3, 13], [1.5, -2, 17]),
    box('deck.lab.e', 'deck', [5.5, -3, 13], [12, -2, 17]),
    box('sump.C', 'deck', [-3, -3, 13], [1, -2.5, 17]),
    box('grate.C', 'grate', [-3, -2.06, 13], [1, -2, 17]),
    box('sump.L', 'deck', [1.5, -3, 13], [5.5, -2.5, 17]),
    box('grate.L', 'grate', [1.5, -2.06, 13], [5.5, -2, 17]),
    box('wall.lab.n.w', 'wall', [-4.5, -2, 17.5], [8, 2, 18]),
    box('wall.lab.n.e', 'wall', [11, -2, 17.5], [12.5, 2, 18]),
    box('wall.lab.n.head', 'wall', [8, 1.4, 17.5], [11, 2, 18]), // over the neck: no slot to the void
    box('wall.lab.e', 'wall', [12, -2, 5.5], [12.5, 2, 18]),
    box('wall.lab.s', 'wall', [-4, -2, 5.5], [12.5, 2, 6]),
    // shared with the gauntlet: a doorway at z 8..10.5
    box('wall.lab.w.s', 'wall', [-4.5, -2, 10.5], [-4, 2, 18]),
    box('wall.gauntlet.e', 'wall', [-4.5, -2, -22.5], [-4, 2, 8]),
    box('wall.lab.w.head', 'wall', [-4.5, 1, 8], [-4, 2, 10.5]),
    box('ceiling.lab', 'ceiling', [-4.5, 2, 5.5], [12.5, 2.4, 18]),
    box('dispenser.tube', 'prop', [7.55, 1, 11.55], [8.45, 7, 12.45]),
    box('button.pedestal', 'prop', [5.38, -2, 11.58], [5.82, -1.05, 12.02]),

    // ---- GAUNTLET (-2): x -8.5..-4.5, z -22..10.5, ceiling 2; R2 watches from z -12 ----
    box('deck.gauntlet', 'deck', [-8.5, -3, -10], [-4.5, -2, 10.5]),
    box('deck.climb', 'deck', [-8.5, -3, -22], [-4.5, -2, -10]),
    // A 1.7 m bulkhead needs the blue pool to clear, even with a cube as a step.
    // The return side has a foothold so the cell can be retrieved after a death.
    box('climb.bulkhead', 'trim', [-8.5, -2, -17.6], [-4.5, -0.3, -16.6]),
    box('climb.return', 'trim', [-5.9, -2, -19], [-4.5, -1.15, -17.6]),
    box('cover.west', 'trim', [-8.5, -2, 3], [-7.25, 0.3, 4.2]),
    box('cover.east', 'trim', [-5.75, -2, -4], [-4.5, 0.3, -3]),
    // the floor through the two doorways (the walls' thickness)
    box('deck.door.lab', 'deck', [-4.5, -3, 8], [-4, -2, 10.5]),
    box('deck.door.atrium', 'deck', [-9, -3, -22], [-8.5, -2, -18]),
    box('wall.gauntlet.w', 'wall', [-9, -2, -7.5], [-8.5, 2, 11]),
    box('wall.gauntlet.s.w', 'wall', [-9, -2, 10.5], [-7.7, 2, 11]),
    box('wall.gauntlet.s.e', 'wall', [-5.3, -2, 10.5], [-4.5, 2, 11]),
    box('wall.gauntlet.s.head', 'wall', [-7.7, 0.8, 10.5], [-5.3, 2, 11]),
    box('panel.P', 'trim', [-7.7, -2, 10.3], [-5.3, 0.8, 11.3]),
    box('wall.gauntlet.n', 'wall', [-8.5, -2, -22.5], [-4, 3.8, -22]),
    box('wall.climb.e', 'wall', [-4.5, 2, -22], [-4, 3.8, -10]),
    box('wall.climb.s', 'wall', [-8.5, 2.4, -10], [-4, 3.8, -9.5]),
    box('ceiling.climb', 'ceiling', [-8.5, 3.8, -22.5], [-4, 4.2, -10]),
    box('ceiling.gauntlet', 'ceiling', [-8.5, 2, -10], [-4, 2.4, 11]),

    // ---- ATRIUM (-2 floor, 2 ledge): x -33..-9, z -38..-8, ceiling 10 ----
    // Ruptured coolant channel under F's firing line. Both flanks remain passable.
    box('deck.atrium.n', 'deck', [-33, -3, -26], [-9, -2, -18]),
    box('deck.atrium.w', 'deck', [-33, -3, -18], [-31, -2, -15]),
    box('deck.atrium.e', 'deck', [-21, -3, -18], [-9, -2, -15]),
    box('deck.atrium.s', 'deck', [-33, -3, -15], [-9, -2, -8]),
    box('deck.ledge', 'deck', [-33, -2, -38], [-9, 2, -27]),
    box('deck.ledge.w', 'deck', [-33, -2, -27], [-16.2, 2, -26]),
    box('deck.ledge.e', 'deck', [-13.8, -2, -27], [-9, 2, -26]),
    box('deck.ledge.g', 'deck', [-16.2, 0.8, -27], [-13.8, 2, -26]),
    box('panel.G', 'trim', [-16.2, -2, -27], [-13.8, 0.8, -26]),
    // a column at the ledge field's south end, floor to roof: the cell can't be held out round it
    box('column.ledge', 'wall', [-12.9, -2, -26], [-11.9, 10, -24.6]),
    // west wall, cut round E (low, in the beam's path)
    box('wall.atrium.w', 'wall', [-33.5, -3, -33.3], [-33, 10.5, -12.2]),
    box('wall.atrium.w.n', 'wall', [-33.5, -3, -38.5], [-33, 10.5, -35.7]),
    box('wall.atrium.w.ml', 'wall', [-33.5, -3, -35.7], [-33, 4.4, -33.3]),
    box('wall.atrium.w.mh', 'wall', [-33.5, 7.2, -35.7], [-33, 10.5, -33.3]),
    box('panel.M', 'trim', [-34, 4.4, -35.7], [-32.8, 7.2, -33.3]),
    // the control dais in the ledge's north-west corner: the pad is up here, M above it
    box('deck.dais', 'deck', [-33, 2, -38], [-27, 4.4, -31]),
    box('wall.atrium.w.s', 'wall', [-33.5, -3, -9.8], [-33, 10.5, -7.5]),
    box('wall.atrium.w.e', 'wall', [-33.5, 0.8, -12.2], [-33, 10.5, -9.8]),
    box('panel.E', 'trim', [-34, -2, -12.2], [-32.8, 0.8, -9.8]),
    // south wall, cut round F (level with R3 up on the ledge)
    box('wall.atrium.s.w', 'wall', [-33.5, -3, -8], [-25.2, 10.5, -7.5]),
    box('wall.atrium.s.e', 'wall', [-22.8, -3, -8], [-8.5, 10.5, -7.5]),
    box('wall.atrium.s.low', 'wall', [-25.2, -3, -8], [-22.8, 1.8, -7.5]),
    box('wall.atrium.s.high', 'wall', [-25.2, 4.6, -8], [-22.8, 10.5, -7.5]),
    box('panel.F', 'trim', [-25.2, 1.8, -8.2], [-22.8, 4.6, -7.2], { swing: true }),
    box('panel.F2', 'trim', [-25.36, 1.8, -10.6], [-25.2, 4.6, -8.2], { swing: true }),
    box('F.back', 'wall', [-25.2, 1.8, -7.55], [-22.8, 4.6, -7.2], { swingFill: true }),
    box('F.mount', 'prop', [-25.36, 1.8, -8.04], [-25.2, 4.6, -8], { swingFill: true }),
    // east wall: the gauntlet's west wall below, cut for the entry (z -22..-18) and round H
    box('wall.atrium.e.n', 'wall', [-9, -3, -38.5], [-8.5, 10.5, -33.2]),
    box('wall.atrium.e.hl', 'wall', [-9, -3, -33.2], [-8.5, 2, -30.8]),
    box('wall.atrium.e.hh', 'wall', [-9, 4.8, -33.2], [-8.5, 10.5, -30.8]),
    box('wall.atrium.e.m', 'wall', [-9, -3, -30.8], [-8.5, 10.5, -22]),
    box('wall.atrium.e.head', 'wall', [-9, 1.5, -22], [-8.5, 10.5, -18]),
    box('wall.atrium.e.s', 'wall', [-9, -3, -18], [-8.5, 10.5, -8]),
    box('panel.H', 'trim', [-9.2, 2, -33.2], [-8.2, 4.8, -30.8]),
    // north wall with the exit door (x -15..-13)
    box('wall.atrium.n.w', 'wall', [-33.5, -2, -38.5], [-20.2, 10.5, -38]),
    box('wall.atrium.n.k', 'wall', [-17.8, -2, -38.5], [-15, 10.5, -38]),
    box('wall.atrium.n.kl', 'wall', [-20.2, -2, -38.5], [-17.8, 2, -38]),
    box('wall.atrium.n.kh', 'wall', [-20.2, 4.8, -38.5], [-17.8, 10.5, -38]),
    box('panel.K', 'trim', [-20.2, 2, -39], [-17.8, 4.8, -37.8]),
    box('wall.atrium.n.e', 'wall', [-13, -2, -38.5], [-8.5, 10.5, -38]),
    box('wall.atrium.n.head', 'wall', [-15, 5, -38.5], [-13, 10.5, -38]),
    box('ceiling.atrium', 'ceiling', [-33.5, 10, -38.5], [-8.5, 10.5, -7.5]),
    // exit vestibule behind the door
    box('vestibule.floor', 'deck', [-15, 1.5, -39.5], [-13, 2, -38]),
    box('lift.exit.floor', 'prop', [-15, 1.75, -42], [-13, 2, -39.5]),
    box('vestibule.west', 'wall', [-15.5, 1.5, -42], [-15, 5.5, -38.5]),
    box('vestibule.east', 'wall', [-13, 1.5, -42], [-12.5, 5.5, -38.5]),
    box('vestibule.back', 'wall', [-15, 1.5, -42.5], [-13, 5.5, -42]),
    box('vestibule.roof', 'ceiling', [-15, 5, -42], [-13, 5.5, -38.5]),
    // the beam projector's housing (drawn by blockout.js emitterParts); the beam starts inside it
    box('emitter.body', 'prop', [-9.54, -2, -11.26], [-9, -0.94, -10.74]),
  ],
  hosts: [
    { id: 'C', solid: 'sump.C', center: [-1, -2.5, 15], right: [1, 0, 0], up: [0, 0, -1], normal: [0, 1, 0], width: 3, height: 3 },
    { id: 'L', solid: 'sump.L', center: [3.5, -2.5, 15], right: [1, 0, 0], up: [0, 0, -1], normal: [0, 1, 0], width: 3, height: 3 },
    { id: 'P', solid: 'panel.P', center: [-6.5, -0.6, 10.3], right: [-1, 0, 0], up: [0, 1, 0], normal: [0, 0, -1], width: 2.4, height: 2.8 },
    { id: 'W', solid: 'panel.W', center: [-9, -0.6, 39], right: [0, 0, -1], up: [0, 1, 0], normal: [1, 0, 0], width: 2.4, height: 2.8 },
    { id: 'X', solid: 'panel.X', center: [11, -0.6, 39], right: [0, 0, 1], up: [0, 1, 0], normal: [-1, 0, 0], width: 2.4, height: 2.8 },
    // the beam (hip height) runs west across the atrium's south end into E
    { id: 'E', solid: 'panel.E', center: [-32.8, -0.6, -11], right: [0, 0, -1], up: [0, 1, 0], normal: [1, 0, 0], width: 2.4, height: 2.8 },
    // on the south wall, square on to R3: a beam out of F runs north over the floor into it
    { id: 'F', solid: 'panel.F', center: [-24, 3.2, -8.2], right: [-1, 0, 0], up: [0, 1, 0], normal: [0, 0, -1], width: 2.4, height: 2.8 },
    { id: 'F2', solid: 'panel.F2', center: [-25.2, 3.2, -9.4], right: [0, 0, -1], up: [0, 1, 0], normal: [1, 0, 0], width: 2.4, height: 2.8 },
    // the climb: G low in the ledge face, H on the east wall up on the ledge
    { id: 'G', solid: 'panel.G', center: [-15, -0.6, -26], right: [1, 0, 0], up: [0, 1, 0], normal: [0, 0, 1], width: 2.4, height: 2.8 },
    { id: 'H', solid: 'panel.H', center: [-9.2, 3.4, -32], right: [0, 0, 1], up: [0, 1, 0], normal: [-1, 0, 0], width: 2.4, height: 2.8 },
    // past the ion field: K low in the ledge's north wall, M over the dais
    { id: 'K', solid: 'panel.K', center: [-19, 3.4, -37.8], right: [1, 0, 0], up: [0, 1, 0], normal: [0, 0, 1], width: 2.4, height: 2.8 },
    { id: 'M', solid: 'panel.M', center: [-32.8, 5.8, -34.5], right: [0, 0, -1], up: [0, 1, 0], normal: [1, 0, 0], width: 2.4, height: 2.8 },
  ],
  triggers: [
    { id: 'hazard.water', kind: 'hazard', min: [-31, -3, -18], max: [-21, -2.45, -15] },
    { id: 'exit', kind: 'exit', min: [-15, 2, -42], max: [-13, 4, -40.5] },
  ],
  // Ion fields, EF (src/sim/index.js): you pass (both portals close); a cell that touches one is
  // destroyed and a robot is fried; portal shots stop at it; beams, paint and bolts pass.
  //  corridor: the first one, on the way in: walk through it, see a shot stop on it (plaque).
  //  neck: between R1's hall and the lab: carry R1 into it and it is fried (one more way down).
  //  ledge: across the ledge west of H, floor to well over head height: the cell can't be walked
  //    to the dais; it goes up by portal, G low in the ledge face to M over the dais, both shot
  //    from the atrium floor, which sees M past the field's end.
  // The lab and the gauntlet carry the cell through, so their doorways have no field.
  fields: [
    { id: 'field.corridor', min: [-2, 0, 50.1], max: [2, 3.8, 50.4] },
    { id: 'field.neck', min: [8, -2, 23.6], max: [11, 1.4, 23.9] },
    { id: 'field.ledge', min: [-12.6, 2, -38], max: [-12.2, 6.2, -26] },
    { id: 'field.recycle', min: [4.5, -2, 35.8], max: [7.6, 1.3, 36.1] },
  ],
  emitters: [{ id: 'emitter', position: [-9.05, -1.15, -11], direction: [-1, 0, 0] }],
  // Charge through the sentry once, freeing both slots for the climb. The plate
  // parks the beam panel sideways so the live beam cannot sweep the exit path.
  receivers: [{ id: 'relay.bank', position: [-24, 2.65, -37.95], normal: [0, 0, 1], radius: 0.6, latch: true }],
  swing: { id: 'swing.F', needsPower: true, hinge: [-25.28, -8.12], t: 0.16, y: [1.8, 4.6], time: 1.4,
    hosts: ['F', 'F2'], solids: ['panel.F', 'panel.F2'], fills: ['F.back', 'F.mount'] },
  launchers: [{ id: 'launch.exit', position: [-28.2, 4.4, -32.1], radius: 0.75, target: [-16, 2, -34], time: 1.22 }],
  // Security robots (src/sim/security.js), bodies in the sim. position = the floor point it stands
  // on; yaw as the player's (0 faces -z); pitch < 0 looks down; arc = the head's sweep half-range
  // about the body's heading; fov = sight half-angle; down: starts knocked over (dead).
  robots: [
    { id: 'R0', position: [3.6, 0, 46.6], yaw: 2.2, pitch: 0, arc: 0, period: 6, phase: 0, fov: 0.42, range: 0, down: true },
    { id: 'R1', position: [6.5, -2, 33.5], yaw: T / 2, pitch: -0.04, arc: 0.75, period: 9, phase: 0, fov: 0.42, range: 30 },
    { id: 'R2', position: [-6.5, -2, -12], yaw: T, pitch: -0.02, arc: 0.3, period: 5, phase: 1.3, fov: 0.42, range: 24 },
    // back from the lip, so the floor under it is dead ground; short-sighted: the laser's end of
    // the floor is out of its range
    { id: 'R3', position: [-24, 2, -28], yaw: T, pitch: -0.3, arc: 0.85, period: 8, phase: 0.6, fov: 0.42, range: 12.5 },
  ],
  // Reaching a box moves where a death puts you back (position = feet, yaw as the player's).
  checkpoints: [
    { id: 'cp.hall', min: [-10, -3, 41.6], max: [-6, 0, 46.5], position: [-8, -2, 45], yaw: 0 },
    { id: 'cp.lab', min: [-4, -3, 6], max: [12, 2, 17.5], position: [9.5, -2, 15.5], yaw: T / 2 },
    { id: 'cp.atrium', min: [-14, -3, -24], max: [-9, 1, -17], position: [-10.5, -2, -20], yaw: T / 2 },
  ],
  spaces: [
    { id: 'corridor', min: [-2, 0, 50], max: [2, 3.8, 60], guide: 0.5 },
    { id: 'obs', min: [-10, 0, 41.6], max: [6, 4.6, 50] },
    { id: 'pocket', min: [-10, -2, 41.2], max: [-6, 0, 46.5] },
    { id: 'hall', min: [-10, -2, 24], max: [12, 6, 41.2] },
    { id: 'neck', min: [8, -2, 17.5], max: [11, 1.4, 23.5], guide: 0.5 },
    { id: 'lab', min: [-4, -2, 6], max: [12, 2, 17.5] },
    { id: 'gauntlet', min: [-8.5, -2, -10], max: [-4.5, 2, 10.5] },
    { id: 'climb', min: [-8.5, -2, -22], max: [-4.5, 3.8, -10] },
    // the two open doorways' reveals (the walls' thickness): dressed jambs, floor and head
    { id: 'door.lab', min: [-4.5, -2, 8], max: [-4, 1, 10.5] },
    { id: 'door.atrium', min: [-9, -2, -22], max: [-8.5, 1.5, -18] },
    { id: 'atrium', min: [-33, -2, -26], max: [-9, 10, -8] },
    { id: 'ledge', min: [-33, 2, -38], max: [-9, 10, -26] },
  ],
  // Tutorial spaces in order (render, story, board; the sim ignores them).
  zones: [
    { id: 'corridor', min: [-2, -1, 50], max: [2, 4, 60] },
    { id: 'obs', min: [-10, -0.5, 41.6], max: [6, 5, 50] },
    { id: 'hall', min: [-10, -3, 23.5], max: [12, 6, 46.5] },
    { id: 'lab', min: [-4, -3, 6], max: [12, 2, 23.5] },
    { id: 'gauntlet', min: [-8.5, -3, -22], max: [-4.5, 3.8, 10.5] },
    { id: 'atrium', min: [-33, -3, -26], max: [-9, 10, -8] },
    { id: 'ledge', min: [-33, 1.5, -42], max: [-9, 10, -26] },
  ],
  // Floor guide dots, one polyline per beat (render only): to the drop, across the hall's cover,
  // the lab to the button and the gauntlet, the atrium's dead ground to G.
  guide: [
    [[0, 0, 52], [0, 0, 47.5], [-5.4, 0, 47.5], [-5.4, 0, 46.8]],
    [[-8, -2, 43], [-8, -2, 38], [-7, -2, 33], [0.5, -2, 29], [5.5, -2, 26.2], [8.4, -2, 28], [8.4, -2, 32.2]],
    [[9.5, -2, 25.5], [9.5, -2, 24.3], [9.5, -2, 19]],
    [[9.5, -2, 17], [6.6, -2, 13.2], [-2.5, -2, 9.2], [-6.5, -2, 9.2], [-6.5, -2, 6]],
    [[-6.5, -2, -18.2], [-6.5, -2, -20], [-11, -2, -20], [-15, -2, -21], [-15, -2, -24.6]],
  ],
  moss: [],
  // caged amber emergency lamps (blockout.js blockoutParts): position on a wall, normal out of it
  emergency: [
    { position: [-1.98, 2.9, 53], normal: [1, 0, 0] },
    { position: [-9.98, 3.6, 29.5], normal: [1, 0, 0] },
    { position: [11.98, 1.4, 38.5], normal: [-1, 0, 0] },
    { position: [-8.48, 1.3, 1], normal: [1, 0, 0] },
    { position: [-32.98, 2.6, -19], normal: [1, 0, 0] },
    { position: [-32.98, 6.2, -29], normal: [1, 0, 0] },
  ],
  // Render culling (src/chamber/lockdown.js): the zones that can be seen from inside each zone.
  // Open portals add their hosts' zones' sets.
  pvs: {
    corridor: ['corridor', 'obs', 'hall'],
    obs: ['corridor', 'obs', 'hall'],
    hall: ['corridor', 'obs', 'hall', 'lab'],
    lab: ['hall', 'lab', 'gauntlet'],
    gauntlet: ['lab', 'gauntlet', 'atrium', 'ledge'],
    atrium: ['gauntlet', 'atrium', 'ledge'],
    ledge: ['gauntlet', 'atrium', 'ledge'],
  },
  lifts: {
    arrival: { id: 'lift.arrival', floor: [0, 0, 57], size: [2, 2], door: -1, solid: 'lift.arrival.floor', throat: 0.6 },
    exit: { id: 'lift.exit', floor: [-14, 2, -40.75], size: [2, 2.5], rearClearance: 0.5, door: 1, solid: 'lift.exit.floor', throat: 0.6, well: 0.4 },
  },
  spawn: { id: 'spawn', position: [0, 0, 57], yaw: 0 },
  cell: { id: 'cell', position: [8, -1.7, 12], size: 0.6, stocked: true },
  dispenser: { id: 'dispenser', position: [8, 1, 12], radius: 0.45, top: 7 },
  pourers: [
    { id: 'tube.climb', kind: 'bounce', ceiling: 3.8, position: [-6.5, 2.8, -14.6], direction: [0, -1, 0], speed: 1, rate: 12, spread: 0.05 },
    { id: 'tube.speed', kind: 'speed', ceiling: 2, position: [-1, 1, 15], direction: [0, -1, 0], speed: 1, rate: 30, spread: 0.05 },
    { id: 'tube.bounce', kind: 'bounce', ceiling: 2, position: [3.5, 1, 15], direction: [0, -1, 0], speed: 1, rate: 30, spread: 0.05 },
  ],
  button: { id: 'button', position: [5.6, -1.0, 11.8], radius: 0.16, reach: 1.8 },
  pad: { id: 'pad', position: [-29.5, 4.4, -35], radius: 0.6 },
  door: { id: 'door', position: [-14, 2, -38.25], width: 2, height: 3, depth: 0.5, leafDepth: 0.12, normal: [0, 0, 1] },
};
