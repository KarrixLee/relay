// Stand-in level until the lead freezes src/level.js. Mirrors PLAN.md §1 coordinates.
// Schema assumptions (to confirm with the lead) are listed in docs/asset-ledger.md.
// Solids are axis-aligned boxes {id, min, max, surface}; surface picks the visual family.
// Hosts reference a solid face: {id, solid, center, right, up, normal, width, height}.

const box = (id, surface, min, max) => ({ id, surface, min, max });

export const fixtureLevel = {
  id: 'relay-spillway-fixture',
  solids: [
    // decks are solid down to the trench floor so their trench faces are real collision
    box('deck.south', 'deck', [-8, -3, 2], [8, 0, 11]),
    box('deck.north', 'deck', [-8, -3, -10], [8, 2, -4]),
    box('trench.floor', 'trench', [-8, -3.5, -4], [8, -3, 2]),
    box('wall.west', 'wall', [-8.5, -3.5, -10.5], [-8, 9, 11.5]),
    box('wall.east', 'wall', [8, -3.5, -10.5], [8.5, 9, 11.5]),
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
    box('vestibule.floor', 'deck', [-6, 1.5, -13], [-4, 2, -10.5]),
    box('vestibule.west', 'wall', [-6.5, 1.5, -13.5], [-6, 5.5, -10.5]),
    box('vestibule.east', 'wall', [-4, 1.5, -13.5], [-3.5, 5.5, -10.5]),
    box('vestibule.back', 'wall', [-6, 1.5, -13.5], [-4, 5.5, -13]),
    box('vestibule.roof', 'ceiling', [-6, 5, -13], [-4, 5.5, -10.5]),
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
  spawn: { id: 'spawn', position: [0, 0, 9], yaw: 0 },
  cell: { id: 'cell', position: [-1, 0.3, 4.5], size: 0.6 },
  // position = plate top centre at rest; plate top sits at position.y - padDepth
  pad: { id: 'pad', position: [-2, 2, -6.5], radius: 0.6 },
  // position = bottom centre of the opening, mid-thickness of the wall
  door: { id: 'door', position: [-5, 2, -10.25], width: 2, height: 3, depth: 0.5, normal: [0, 0, 1] },
};
