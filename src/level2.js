// Chamber 2, Breach: beams and poured coatings. Same schema as src/level.js, plus
// emitters (beam sources), receivers (beam targets that power the door), pourers (paint tubes)
// and 'grate' solids (bodies walk on them; shots, beams and paint pass through).
//
//   north −Z    door on the ledge (y 2.2); a blown-out window in the east wall by the landing deck
//   z −14…−10   landing deck, blue tube pours here: bounce up to the ledge
//   z −10…−4    hull breach: a 6 m pit open to space (too far without speed paint); panel B high on
//               the west wall over it, the receiver opposite on the east wall
//   z −4…12     start deck: a shin-high beam crosses at z 4 into panel A; panel W faces the runway;
//               orange tube pours onto a grate over floor panel C (paint is lost there unless
//               a portal under the grate sends it out of W onto the runway)
//   south +Z    spawn
const box = (id, surface, min, max) => ({ id, surface, min, max });

export const level = {
  id: 'relay-breach',
  title: 'Breach',
  solids: [
    // start deck, cut around the 4 x 4 m sump under the grate
    box('deck.start', 'deck', [-10, -3, -4], [4, 0, 12]),
    box('deck.start.e', 'deck', [4, -3, -4], [10, 0, 6]),
    box('deck.start.se', 'deck', [8, -3, 6], [10, 0, 12]),
    box('deck.start.s', 'deck', [4, -3, 10], [8, 0, 12]),
    box('sump.C', 'deck', [4, -3, 6], [8, -0.5, 10]),
    box('grate.C', 'grate', [4, -0.06, 6], [8, 0, 10]),
    box('deck.landing', 'deck', [-10, -3, -14], [10, 0, -10]),
    box('deck.ledge', 'deck', [-10, -3, -20], [10, 2.2, -14]),
    // shell
    box('wall.south', 'wall', [-10, -3, 12], [10, 10, 12.5]),
    // Wall panels run 1 m back through the hull: a portal only lets a body through its own panel,
    // so the wall around each one is split rather than left standing behind it.
    box('wall.west.s', 'wall', [-10.5, -3, -5.8], [-10, 10, 12.5]),
    box('wall.west.n', 'wall', [-10.5, -3, -20.5], [-10, 10, -8.2]),
    box('wall.west.b.low', 'wall', [-10.5, -3, -8.2], [-10, 4.2, -5.8]),
    box('wall.west.b.high', 'wall', [-10.5, 7, -8.2], [-10, 10, -5.8]),
    // east wall: a blown-out window over the landing deck looks out to space; the glass solid
    // stays as an invisible barrier so nobody walks out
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
    box('ceiling', 'ceiling', [-10.5, 10, -20.5], [10.5, 10.5, 12.5]),
    // exit vestibule behind the door
    box('vestibule.floor', 'deck', [-1, 1.7, -24], [1, 2.2, -20]),
    box('vestibule.west', 'wall', [-1.5, 1.7, -24], [-1, 5.7, -20.5]),
    box('vestibule.east', 'wall', [1, 1.7, -24], [1.5, 5.7, -20.5]),
    box('vestibule.back', 'wall', [-1, 1.7, -24.5], [1, 5.7, -24]),
    box('vestibule.roof', 'ceiling', [-1, 5.2, -24], [1, 5.7, -20.5]),
    // collision for the beam projector drawn by src/chamber/blockout.js (the beam starts inside it)
    box('emitter.body', 'prop', [-10, 0, 3.74], [-9.46, 0.66, 4.26]),
    // host panels
    box('panel.A', 'trim', [9.8, 0, 2.8], [10.8, 2.8, 5.2]),
    // Cell dispenser tube from the ceiling and its push button, as in Spillway (render: dispenser.js)
    box('dispenser.tube', 'prop', [-6.45, 3, 8.55], [-5.55, 10, 9.45]),
    box('button.pedestal', 'prop', [-3.82, 0, 7.38], [-3.38, 0.95, 7.82]),
    // The control console from src/chamber/breachProps.js (collisionBoxes() there must match)
    box('prop.console0', 'prop', [-9.98, 0, 6.12], [-9.26, 1.8, 7.88]),
    box('panel.B', 'trim', [-10.8, 4.2, -8.2], [-9.8, 7, -5.8]),
    box('panel.W', 'trim', [-5.2, 0, 2.5], [-2.8, 2.8, 2.9]),
  ],
  hosts: [
    // the beam crosses the start deck at shin height (y 0.45: jump it, or block it with the cell)
    // into A; B, over the pit, sends it across to the receiver
    { id: 'A', solid: 'panel.A', center: [9.8, 1.4, 4], right: [0, 0, 1], up: [0, 1, 0], normal: [-1, 0, 0], width: 2.4, height: 2.8 },
    // high over the pit: anyone who walks through to B falls into the breach, so B is beam-only
    { id: 'B', solid: 'panel.B', center: [-9.8, 5.6, -7], right: [0, 0, -1], up: [0, 1, 0], normal: [1, 0, 0], width: 2.4, height: 2.8 },
    // faces the runway: paint leaving it lands 1.5 to 3.3 m short of the pit edge
    { id: 'W', solid: 'panel.W', center: [-4, 1.4, 2.5], right: [-1, 0, 0], up: [0, 1, 0], normal: [0, 0, -1], width: 2.4, height: 2.8 },
    // floor panel under the grate, straight below the orange tube
    { id: 'C', solid: 'sump.C', center: [6, -0.5, 8], right: [1, 0, 0], up: [0, 0, -1], normal: [0, 1, 0], width: 3, height: 3 },
  ],
  triggers: [
    { id: 'exit', kind: 'exit', min: [-1, 2.2, -24], max: [1, 4.2, -22] },
  ],
  emitters: [{ id: 'emitter', position: [-9.95, 0.45, 4], direction: [1, 0, 0] }],
  receivers: [{ id: 'receiver', position: [9.95, 4.65, -7], normal: [-1, 0, 0], radius: 0.6 }],
  // Render-only: where the blast tore the hull open (all solids above stay as collision).
  // The bomb went off under the floor; damage radiates from `blast`.
  blast: { position: [1.5, -2.5, -7], radius: 14 },
  breaches: [
    { id: 'floor', kind: 'floor', min: [-10, -3, -10], max: [10, 0, -4] },
    { id: 'window', kind: 'window', solid: 'glass.breach', min: [10, 1, -13.6], max: [10.5, 7, -10.4] },
    { id: 'roof.pit', kind: 'ceiling', min: [-6, 10, -9.5], max: [-0.5, 10.5, -4.5] },
    // the north-east top corner blown out: east wall, north wall and ceiling torn away together
    // (a ragged quarter-ellipse on each face from the corner: 6.2 m along the north top edge,
    // 5.2 m along the east one, 5 m down the corner edge; collision stays, nothing reaches it)
    { id: 'corner', kind: 'corner', min: [3.8, 5, -20.5], max: [10.5, 10.5, -14.8] },
  ],
  // rate = blobs per second; speed = outlet speed (m/s) along direction; spread = outlet width (m)
  pourers: [
    { id: 'tube.speed', kind: 'speed', position: [6, 4, 8], direction: [0, -1, 0], speed: 1, rate: 40, spread: 0.05 },
    { id: 'tube.bounce', kind: 'bounce', position: [0, 5.5, -12.2], direction: [0, -1, 0], speed: 1, rate: 30, spread: 0.05 },
  ],
  spawn: { id: 'spawn', position: [0, 0, 10], yaw: 0 },
  cell: { id: 'cell', position: [-6, 0.3, 9], size: 0.6 },
  // Ceiling tube delivering the cell. position = hatch bottom centre; the reset cell rests below it.
  dispenser: { id: 'dispenser', position: [-6, 3, 9], radius: 0.45, top: 10 },
  // Pedestal push button. position = top centre of the cap; pressed with E within reach and clear sight.
  button: { id: 'button', position: [-3.6, 1.0, 7.6], radius: 0.16, reach: 1.8 },
  door: { id: 'door', position: [0, 2.2, -20.25], width: 2, height: 3, depth: 0.5, leafDepth: 0.12, normal: [0, 0, 1] },
};
