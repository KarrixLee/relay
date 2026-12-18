// Chamber 2, Breach: beams and poured coatings. Same schema as src/level.js, plus
// emitters (beam sources), receivers (beam targets that power the door), pourers (paint tubes)
// and 'grate' solids (bodies walk on them; shots, beams and paint pass through).
// The same lab deck as chamber 1, after the impact: the first look at what is outside. The hall
// is an L round a lab block: walk up the leg from the corridor, and at the pit edge the north leg
// opens to the west (B on its far wall) while the torn corner hangs straight ahead.
//
//            x -10        -2       0                 10
//   z -24                     [exit vestibule]
//   z -20    +-----------------[door]--------+=======+   NE: TEST CONTROL, a glass room hung in the
//            |  ledge (y 2.2)                | ctrl  |   corner at y 5.6; the impact tore the hull off
//   z -14    |-------------------------------+=======+   behind it, its glass is gone, the floor sags
//            |  landing            blue pour    [window east]
//   z -10    |~~~~~~~~~~~~~~ pit ~~~~~~~~~~~~~~~~~~~~|
//          B (high)                          receiver |
//   z -4     +------------+  - - - - - - - - - - - - |
//            | LAB BLOCK  [g]           W        A    |  leg: shin-high beam at z 4 into A;
//            | hydroponics[E] (emitter pier)          |  orange pour on the grate over C, out of W
//            |   lab      [g] disp btn      grate     |
//   z 12     +---------+--+ mouth +-------------------+
//            | OPTICS  [g] corridor [g] COATINGS|   two glass-walled labs either side of the
//            |  lab    [g]  x -2..2 [g]   lab   |   arrival corridor (sealed: glass solids)
//   z 24     +---------+ sealed  +--------------+   spawn at the corridor's south end
//
// Solids marked kit: true are dressed by src/chamber/labKit.js (and not by hull.js / blockout.js);
// glass solids are framed glass walls (kit), except the east window's (hull.js). spaces: the air
// volumes, so the kit only dresses faces someone can see. rooms: what furnishes each lab.
const box = (id, surface, min, max, extra) => ({ id, surface, min, max, ...extra });
const kit = (id, surface, min, max, extra) => ({ id, surface, min, max, kit: true, ...extra });
// framed glass wall (labKit glassPartition): state intact | cracked | shattered
const pane = (id, min, max, glass) => ({ id, surface: 'glass', min, max, kit: true, glass });

export const level = {
  id: 'relay-breach',
  title: 'Breach',
  solids: [
    // start deck: the leg of the L (x -2..10), cut around the 4 x 4 m sump under the grate
    box('deck.start', 'deck', [-2, -3, -4], [4, 0, 12]),
    box('deck.start.e', 'deck', [4, -3, -4], [10, 0, 6]),
    box('deck.start.se', 'deck', [8, -3, 6], [10, 0, 12]),
    box('deck.start.s', 'deck', [4, -3, 10], [8, 0, 12]),
    box('sump.C', 'deck', [4, -3, 6], [8, -0.5, 10]),
    box('grate.C', 'grate', [4, -0.06, 6], [8, 0, 10]),
    box('deck.landing', 'deck', [-10, -3, -14], [10, 0, -10]),
    // the ledge, cut round a 4 x 4 m sump under a grate (as C's) on its west side: the blue tube
    // pours onto panel L
    box('deck.ledge', 'deck', [-10, -3, -20], [-8, 2.2, -14]),
    box('deck.ledge.e', 'deck', [-4, -3, -20], [10, 2.2, -14]),
    box('deck.ledge.n', 'deck', [-8, -3, -20], [-4, 2.2, -18.6]),
    box('deck.ledge.s', 'deck', [-8, -3, -14.6], [-4, 2.2, -14]),
    box('sump.L', 'deck', [-8, -3, -18.6], [-4, 1.8, -14.6]),
    box('grate.L', 'grate', [-8, 2.14, -18.6], [-4, 2.2, -14.6]),
    // shell
    // south wall: the corridor mouth (x -2..2, 3.8 m high) opens at the leg's west corner; west of it
    // the wall closes the hydroponics lab and the optics lab (kit: it faces those two only)
    kit('wall.south.w', 'wall', [-10, -3, 12], [-2, 10, 12.5]),
    box('wall.south.e', 'wall', [2, -3, 12], [10, 10, 12.5]),
    box('wall.south.lintel', 'wall', [-2, 3.8, 12], [2, 10, 12.5]),
    // Wall panels run 1 m back through the hull: a portal only lets a body through its own panel,
    // so the wall around each one is split rather than left standing behind it.
    // The lab block (x -10..-2, z -4..12) fills the hall's south-west quarter, so the hall is an L
    // round it. Its east face carries on the corridor's west wall: the hydroponics lab looks out
    // through two glass bays either side of the emitter's pier (header from y 3); its north face
    // drops sheer into the pit.
    box('block.e.high', 'wall', [-2.5, 3, -4], [-2, 10, 12]),
    box('block.e.corner', 'wall', [-2.5, -3, -4], [-2, 3, -1.8]),
    pane('glass.hydro.n', [-2.1, 0, -1.8], [-2, 3, 2.4], { state: 'cracked', cracks: 2, bays: 3, seed: 3 }),
    box('block.e.pier', 'wall', [-2.5, 0, 2.4], [-2, 3, 7.6]),
    pane('glass.hydro.s', [-2.1, 0, 7.6], [-2, 3, 11.6], { state: 'intact', bays: 3, seed: 4 }),
    box('block.e.end', 'wall', [-2.5, 0, 11.6], [-2, 3, 12]),
    // north face, over the pit: the hydroponics lab's back window looks out across the north leg
    // (split round Bn, B's rest pose: block.n.Bn fills it while B is swung away)
    box('block.n.w', 'wall', [-10.5, -3, -4], [-9.84, 10, -3.5]),
    box('block.n.w.low', 'wall', [-9.84, -3, -4], [-7.2, 4.2, -3.5]),
    box('block.n.w.high', 'wall', [-9.84, 7, -4], [-7.2, 10, -3.5]),
    box('block.n.w.e', 'wall', [-7.44, 4.2, -4], [-7.2, 7, -3.5]),
    box('block.n.Bn', 'wall', [-9.84, 4.2, -4], [-7.44, 7, -3.5], { swingFill: true }),
    box('block.n.e', 'wall', [-2.8, -3, -4], [-2, 10, -3.5]),
    box('block.n.low', 'wall', [-7.2, -3, -4], [-2.8, 0.7, -3.5]),
    box('block.n.high', 'wall', [-7.2, 2.9, -4], [-2.8, 10, -3.5]),
    pane('glass.hydro.pit', [-7.2, 0.7, -4], [-2.8, 2.9, -3.9], { state: 'cracked', cracks: 3, bays: 3, seed: 9 }),
    // west wall: the north leg's far end. B is a hinged slab in its corner with the block, high
    // over the pit (level.swing; its two poses are the sim's own solids, not these)
    // (split round B's swung pose: wall.west.B fills it while B rests on the block)
    box('wall.west', 'wall', [-10.5, -3, -20.5], [-10, 10, -6.56]),
    box('wall.west.low', 'wall', [-10.5, -3, -6.56], [-10, 4.2, -4]),
    box('wall.west.high', 'wall', [-10.5, 7, -6.56], [-10, 10, -4]),
    box('wall.west.c', 'wall', [-10.5, 4.2, -4.16], [-10, 7, -4]),
    box('wall.west.B', 'wall', [-10.5, 4.2, -6.56], [-10, 7, -4.16], { swingFill: true }),
    box('wall.east.s', 'wall', [10, -3, 5.2], [10.5, 10, 12.5]),
    box('wall.east.mid', 'wall', [10, -3, -10.4], [10.5, 10, 2.8]),
    box('wall.east.a.high', 'wall', [10, 2.8, 2.8], [10.5, 10, 5.2]),
    box('wall.east.a.low', 'wall', [10, -3, 2.8], [10.5, 0, 5.2]),
    box('wall.east.n', 'wall', [10, -3, -20.5], [10.5, 10, -13.6]),
    box('wall.east.low', 'wall', [10, -3, -13.6], [10.5, 1, -10.4]),
    box('wall.east.high', 'wall', [10, 7, -13.6], [10.5, 10, -10.4]),
    box('glass.breach', 'glass', [10.24, 1, -13.6], [10.3, 7, -10.4]),
    box('wall.north.w', 'wall', [-10, 2.2, -20.5], [-1, 10, -20]),
    box('wall.north.e', 'wall', [1, 2.2, -20.5], [10, 10, -20]),
    box('wall.north.lintel', 'wall', [-1, 5.2, -20.5], [1, 10, -20]),
    box('ceiling', 'ceiling', [-10.5, 10, -20.5], [10.5, 10.5, -3.5]),
    box('ceiling.leg', 'ceiling', [-2.5, 10, -3.5], [10.5, 10.5, 12.5]),
    // exit vestibule behind the door
    box('vestibule.floor', 'deck', [-1, 1.7, -21.5], [1, 2.2, -20]),
    box('lift.exit.floor', 'prop', [-1, 1.95, -24], [1, 2.2, -21.5]),
    box('vestibule.west', 'wall', [-1.5, 1.7, -24], [-1, 5.7, -20.5]),
    box('vestibule.east', 'wall', [1, 1.7, -24], [1.5, 5.7, -20.5]),
    box('vestibule.back', 'wall', [-1, 1.7, -24.5], [1, 5.7, -24]),
    box('vestibule.roof', 'ceiling', [-1, 5.2, -24], [1, 5.7, -20.5]),
    // collision for the beam projector drawn by src/chamber/blockout.js (the beam starts inside it)
    box('emitter.body', 'prop', [-2, 0, 3.74], [-1.46, 0.66, 4.26]),
    // host panels
    box('panel.A', 'trim', [9.8, 0, 2.8], [10.8, 2.8, 5.2]),
    // Cell dispenser tube from the ceiling by the block's pier and its push button, as in Spillway
    // (render: dispenser.js)
    box('dispenser.tube', 'prop', [-1.65, 3, 5.75], [-0.75, 10, 6.65]),
    box('button.pedestal', 'prop', [-1.62, 0, 8.98], [-1.18, 0.95, 9.42]),
    // B's two poses (level.swing): the sim uses only the one it rests in, swing.js draws the slab.
    // Each runs 1 m back through the wall (as every host panel does), into its split.
    box('panel.Bn', 'trim', [-9.84, 4.2, -4.16], [-7.44, 7, -3.16], { swing: true }),
    box('panel.B', 'trim', [-11, 4.2, -6.56], [-9.84, 7, -4.16], { swing: true }),
    box('panel.W', 'trim', [2.4, 0, 2.5], [4.8, 2.8, 2.9], { dress: true }), // its back and sides: lab kit

    // ---- arrival corridor (x -2..2, z 12..24, ceiling 3.8) between two glass-walled labs ----
    // Split the deck so the lab kit leaves the moving platform clear.
    kit('deck.corridor', 'deck', [-2, -0.5, 12], [2, 0, 20.8]),
    kit('deck.corridor.w', 'deck', [-2, -0.5, 20.8], [-1, 0, 22.8]),
    kit('deck.corridor.e', 'deck', [1, -0.5, 20.8], [2, 0, 22.8]),
    kit('deck.corridor.s', 'deck', [-2, -0.5, 22.8], [2, 0, 24]),
    box('lift.arrival.floor', 'prop', [-1, -0.25, 20.8], [1, 0, 22.8]),
    kit('ceiling.corridor', 'ceiling', [-2.2, 3.8, 12.5], [2.2, 4.2, 24.4]),
    // the bulkhead behind spawn: DECK 2 SEALED (its door is drawn by the lab kit, signed by breachProps)
    kit('corridor.end.w', 'wall', [-2.2, -0.5, 24], [-1.3, 3.8, 24.4]),
    kit('corridor.end.e', 'wall', [1.3, -0.5, 24], [2.2, 3.8, 24.4]),
    kit('corridor.end.head', 'wall', [-1.3, 2.7, 24], [1.3, 3.8, 24.4]),
    kit('corridor.door', 'wall', [-1.3, 0, 24], [1.3, 2.7, 24.4], { custom: true, door: { face: [0, 0, -1] } }),
    ...[-1, 1].flatMap((s) => {
      const x0 = s * 2, x1 = s * 2.2, lo = Math.min(x0, x1), hi = Math.max(x0, x1), id = s < 0 ? 'w' : 'e';
      return [
        kit(`corridor.${id}.mouth`, 'wall', [lo, 0, 12.5], [hi, 3.8, 13.2]),
        kit(`corridor.${id}.end`, 'wall', [lo, 0, 23.2], [hi, 3.8, 24]),
        kit(`corridor.${id}.head`, 'wall', [lo, 2.9, 13.2], [hi, 3.8, 23.2]),
        pane(`glass.corridor.${id}`, [s < 0 ? -2.1 : 2, 0, 13.2], [s < 0 ? -2 : 2.1, 2.9, 23.2], { state: s < 0 ? 'intact' : 'cracked', cracks: 1, bays: 6, seed: s < 0 ? 5 : 6 }),
        // the lab behind: floor, ceiling (3.4), back and south walls (the hall's south wall closes it)
        kit(`lab.${id}.floor`, 'deck', [s < 0 ? -8.6 : 2.2, -0.5, 12.5], [s < 0 ? -2.2 : 8.6, 0, 24.2]),
        kit(`lab.${id}.ceiling`, 'ceiling', [s < 0 ? -8.6 : 2.2, 3.4, 12.5], [s < 0 ? -2.2 : 8.6, 3.8, 24.2]),
        kit(`lab.${id}.back`, 'wall', [s < 0 ? -8.6 : 8.4, 0, 12.5], [s < 0 ? -8.4 : 8.6, 3.4, 24.2]),
        kit(`lab.${id}.south`, 'wall', [s < 0 ? -8.4 : 2.2, 0, 24], [s < 0 ? -2.2 : 8.4, 3.4, 24.2]),
      ];
    }),
    // ---- hydroponics lab inside the block, behind its glass (x -7.7..-2, z -3.3..12, ceiling 3.2) ----
    kit('lab.hydro.floor', 'deck', [-7.9, -0.5, -3.5], [-2, 0, 12]),
    kit('lab.hydro.ceiling', 'ceiling', [-7.9, 3.2, -3.5], [-2.5, 3.6, 12]),
    kit('lab.hydro.back', 'wall', [-7.9, 0, -3.5], [-7.7, 3.2, 12]),
    kit('lab.hydro.n.w', 'wall', [-7.7, 0, -3.5], [-7.2, 3.2, -3.3]),
    kit('lab.hydro.n.e', 'wall', [-2.8, 0, -3.5], [-2.5, 3.2, -3.3]),
    kit('lab.hydro.n.low', 'wall', [-7.2, 0, -3.5], [-2.8, 0.7, -3.3]),
    kit('lab.hydro.n.high', 'wall', [-7.2, 2.9, -3.5], [-2.8, 3.2, -3.3]),
    // ---- TEST CONTROL, hung in the north-east corner over the ledge: floor slab and the frames
    // of its shattered glass front (the glass solids keep anyone out). Drawn by hull.js.
    kit('ctrl.floor', 'wall', [2.4, 5.2, -20], [10, 5.6, -14.8], { custom: true }),
    pane('glass.ctrl.w', [2.4, 5.6, -20], [2.5, 9.4, -14.8], { state: 'shattered', bays: 4, seed: 7, blown: 0.55, snap: 1, bow: 0.25, custom: true }),
    pane('glass.ctrl.s', [2.4, 5.6, -14.9], [7.47, 9.4, -14.8], { state: 'shattered', bays: 4, seed: 8, blown: 0.6, snap: 1, bow: 0.2, custom: true }), // east of 7.47 the front is torn away
  ],
  // The hall hull.js dresses (inner faces of its walls, ceiling and decks) and the air volumes
  // the lab kit dresses. hull: true = the space's own walls are hull.js's.
  // hall: its bounding box less `cut` (the lab block), an L.
  hall: { min: [-10, -3, -20], max: [10, 10, 12], cut: { min: [-10, -3, -4], max: [-2, 10, 12] } },
  spaces: [
    { id: 'hall', min: [-10, -3, -20], max: [10, 10, -4], hull: true },
    { id: 'hall.leg', min: [-2, -3, -4], max: [10, 10, 12], hull: true },
    { id: 'corridor', min: [-2, 0, 12], max: [2, 3.8, 24], guide: 0.5 },
    { id: 'lab.w', min: [-8.4, 0, 12.5], max: [-2, 3.4, 24], sealed: true },
    { id: 'lab.e', min: [2, 0, 12.5], max: [8.4, 3.4, 24], sealed: true },
    { id: 'lab.hydro', min: [-7.7, 0, -3.3], max: [-2, 3.2, 12], sealed: true },
    { id: 'ctrl', min: [2.5, 5.6, -20], max: [10, 10, -14.9], hull: true, sealed: true },
  ],
  // Furnished labs (labKit furnish): kind picks the fittings, front = the glass side.
  // moss creeping out of HYDROPONICS through its cracked glass onto the hall deck (floor only, well
  // off the hosts); rendered by the lab kit
  moss: [
    { at: [-1.35, 0, 0.6], r: [0.45, 1.2], seed: 21, lift: 0.012 },
    { at: [-1.55, 0, -1.3], r: [0.28, 0.6], seed: 22, lift: 0.012 },
    { at: [-0.55, 0, 1.9], r: [0.25, 0.38], seed: 23, lift: 0.012 },
  ],
  rooms: [
    { id: 'lab.w', kind: 'optics', min: [-8.4, 0, 12.5], max: [-2.2, 3.4, 24], front: [1, 0, 0], sign: 'OPTICS 2-04', seed: 11 },
    { id: 'lab.e', kind: 'coatings', min: [2.2, 0, 12.5], max: [8.4, 3.4, 24], front: [-1, 0, 0], sign: 'COATINGS 2-05', seed: 12 },
    { id: 'lab.hydro', kind: 'hydro', min: [-7.7, 0, -3.3], max: [-2.1, 3.2, 12], front: [1, 0, 0], sign: 'HYDROPONICS 2-02', seed: 13 },
  ],
  hosts: [
    // the beam crosses the start deck at shin height (y 0.45: jump it, or block it with the cell)
    // into A; B, high on the far wall of the north leg (in view once you reach the pit edge), sends
    // it across to the receiver
    { id: 'A', solid: 'panel.A', center: [9.8, 1.4, 4], right: [0, 0, 1], up: [0, 1, 0], normal: [-1, 0, 0], width: 2.4, height: 2.8 },
    // B: one hinged slab high in the corner of the west wall and the block, white on both faces.
    // Bn: at rest it lies on the block, facing north over the pit (paint out of it lands on the
    // landing). B: with the cell on the pad it swings onto the west wall, facing the receiver.
    { id: 'Bn', solid: 'panel.Bn', center: [-8.64, 5.6, -4.16], right: [-1, 0, 0], up: [0, 1, 0], normal: [0, 0, -1], width: 2.4, height: 2.8 },
    { id: 'B', solid: 'panel.B', center: [-9.84, 5.6, -5.36], right: [0, 0, -1], up: [0, 1, 0], normal: [1, 0, 0], width: 2.4, height: 2.8 },
    // faces the runway: paint leaving it lands 1.5 to 3.3 m short of the pit edge
    { id: 'W', solid: 'panel.W', center: [3.6, 1.4, 2.5], right: [-1, 0, 0], up: [0, 1, 0], normal: [0, 0, -1], width: 2.4, height: 2.8 },
    // floor panel under the grate, straight below the orange tube
    { id: 'C', solid: 'sump.C', center: [6, -0.5, 8], right: [1, 0, 0], up: [0, 0, -1], normal: [0, 1, 0], width: 3, height: 3 },
    // floor panel in the ledge sump, under the grate, straight below the blue tube
    { id: 'L', solid: 'sump.L', center: [-6, 1.8, -16.6], right: [1, 0, 0], up: [0, 0, -1], normal: [0, 1, 0], width: 3, height: 3 },
  ],
  triggers: [
    { id: 'exit', kind: 'exit', min: [-1, 2.2, -24], max: [1, 4.2, -22.5] },
  ],
  emitters: [{ id: 'emitter', position: [-1.95, 0.45, 4], direction: [1, 0, 0] }],
  receivers: [{ id: 'receiver', position: [9.95, 4.65, -5.36], normal: [-1, 0, 0], radius: 0.6 }], // level with B
  // Render-only: where the blast tore the hull open (all solids above stay as collision).
  // The bomb went off under the floor; damage radiates from `blast`.
  blast: { position: [1.5, -2.5, -7], radius: 14 },
  breaches: [
    { id: 'floor', kind: 'floor', min: [-10, -3, -10], max: [10, 0, -4] },
    { id: 'window', kind: 'window', solid: 'glass.breach', min: [10, 1, -13.6], max: [10.5, 7, -10.4] },
    { id: 'roof.pit', kind: 'ceiling', min: [-6, 10, -9.5], max: [-0.5, 10.5, -4.5] },
    // the north-east top corner blown out behind TEST CONTROL: east wall, north wall and ceiling
    // torn away together (a ragged quarter-ellipse on each face from the corner, down to the
    // control room's floor; collision stays, nothing reaches it)
    { id: 'corner', kind: 'corner', min: [2.4, 3.4, -20.5], max: [10.5, 10.5, -14.8] },
  ],
  // emergency lamps (amber, on battery after the impact): wall fittings drawn by blockout.js; the
  // corridor's point light sits between them
  emergency: [{ position: [-2, 3.3, 18.5], normal: [1, 0, 0] }, { position: [2, 3.3, 18.5], normal: [-1, 0, 0] }],
  // rate = blobs per second; speed = outlet speed (m/s) along direction; spread = outlet width (m)
  pourers: [
    { id: 'tube.speed', kind: 'speed', position: [6, 4, 8], direction: [0, -1, 0], speed: 1, rate: 40, spread: 0.05 },
    { id: 'tube.bounce', kind: 'bounce', position: [-6, 4.1, -16.6], direction: [0, -1, 0], speed: 1, rate: 30, spread: 0.05 }, // over L: the drop gives paint out of Bn the speed to clear the pit
  ],
  // The cab floors above are static when running without the lift sequence.
  lifts: {
    arrival: { id: 'lift.arrival', floor: [0, 0, 21.8], size: [2, 2], door: -1, solid: 'lift.arrival.floor', throat: 0.6 },
    exit: { id: 'lift.exit', floor: [0, 2.2, -22.75], size: [2, 2.5], rearClearance: 0.5, door: 1, solid: 'lift.exit.floor', throat: 0.6, well: 0.4 },
  },
  // in the corridor, facing the mouth: the torn corner is in view past its right edge
  spawn: { id: 'spawn', position: [-0.6, 0, 21.8], yaw: -0.1 },
  cell: { id: 'cell', position: [-1.2, 0.3, 6.2], size: 0.6 },
  // Ceiling tube delivering the cell. position = hatch bottom centre; the reset cell rests below it.
  dispenser: { id: 'dispenser', position: [-1.2, 3, 6.2], radius: 0.45, top: 10 },
  // Pedestal push button. position = top centre of the cap; pressed with E within reach and clear sight.
  button: { id: 'button', position: [-1.4, 1.0, 9.2], radius: 0.16, reach: 1.8 },
  // Cell pad across the pit, on the landing: carry the cell over on the speed strip. A cell resting
  // on it swings B round to face the receiver (and the exit door wants it too: power needs every
  // source); lift it off and B swings back.
  pad: { id: 'pad', position: [-4.5, 0, -12.3], radius: 0.6 },
  // swing: B's hinge (x, z: the centre of the corner square of side t, the slab's thickness), its
  // poses (hosts: at rest, swung), their solids (in level.solids, swing: true) and the wall that
  // fills each pose's split while B is not in it (swingFill: true; drawn always); time = seconds.
  // hiddenFrom: walls hide the pad, its dots and the slab from the arrival corridor (eye in this
  // box), so they are not drawn there (spawn is the chamber's busiest view).
  // trail = the dots from the pad to the hinge: runs of [x, y, z] waypoints on a surface (n).
  swing: { id: 'swing.B', hinge: [-9.92, -4.08], t: 0.16, y: [4.2, 7], time: 1.4, hosts: ['Bn', 'B'], solids: ['panel.Bn', 'panel.B'], fills: ['block.n.Bn', 'wall.west.B'],
    hiddenFrom: { min: [-2.5, -3, 14], max: [2.5, 10, 25] }, trail: [
      { n: [0, 1, 0], path: [[-5.45, 0, -12.3], [-5.45, 0, -13.5], [-9.55, 0, -13.5]] },
      { n: [1, 0, 0], path: [[-10, 0.45, -13.5], [-10, 3.85, -13.5], [-10, 3.85, -6.9]] }, // straight runs only: up, then across
    ] },
  // Launch pad on the landing (one way: there is none on the deck). Stepping on it throws the
  // player (and a held cell) on a fixed arc back over the pit: position = pad centre on the floor,
  // target = where the feet come down, time = seconds in the air (1.1 s keeps the head under the
  // B-to-receiver beam). Render: src/chamber/launchPad.js.
  launchers: [{ id: 'launch.back', position: [6.2, 0, -12.65], radius: 0.75, target: [6.2, 0, -0.6], time: 1.1 }],
  door: { id: 'door', position: [0, 2.2, -20.25], width: 2, height: 3, depth: 0.5, leafDepth: 0.12, normal: [0, 0, 1] },
};
