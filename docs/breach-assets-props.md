# Breach props: sourced assets

Used by `src/chamber/breachProps.js`. All are CC0. The models are unmodified apart from Patch's packing;
the texture maps are Patch's 1K JPEGs, re-encoded at JPEG quality 3 (still 1024 x 1024) to save space.
Everything else in the module (the assembly arm, consoles, wall machinery bays, cables, beacon,
signs, screens and the power cell) is original geometry and canvas artwork made in code.

| File | Size | Use |
| --- | --- | --- |
| `game/assets/relay/breach/props/modular_industrial_pipes_01.glb` | 4.82 MB (4,817,956 B) | wall pipe runs, instanced |
| `game/assets/relay/breach/props/paintedmetal001_baseColor.jpg` | 431,247 B | arm enamel (tinted orange), chips and scratches |
| `game/assets/relay/breach/props/paintedmetal001_normal.jpg` | 280,907 B | arm enamel |
| `game/assets/relay/breach/props/paintedmetal001_roughness.jpg` | 79,398 B | arm enamel |
| `game/assets/relay/breach/props/paintedmetal001_metalness.jpg` | 241,072 B | arm enamel: bare metal at the chips |
| `game/assets/relay/breach/props/metal011_baseColor.jpg` | 70,194 B | brushed steel: joints, rods, motors, dark steel |
| `game/assets/relay/breach/props/metal011_normal.jpg` | 15,867 B | brushed steel |
| `game/assets/relay/breach/props/metal011_roughness.jpg` | 65,089 B | brushed steel |

Total shipped by this module: 7.98 MB (7,978,386 B). It also reuses the existing CC0 airduct kit
(`game/assets/relay/models/modularAirductRectangular01`, already listed in `docs/asset-ledger.md`), and the
hull's `game/assets/relay/breach/hull/paintedmetal016_normal.jpg` and `_roughness.jpg` (Painted Metal 016,
credited in `docs/breach-assets-hull.md`) for the console bodies.

## Credit lines (verbatim from `pch assets view`)

- "Modular Industrial Pipes 01" by Jorge Camacho (Poly Haven, https://polyhaven.com/a/modular_industrial_pipes_01), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: packed the 1K glTF into one GLB, pivot moved to the bottom centre, credit added to the file, simplified LODs added.
- "Painted Metal 001" by ambientCG (ambientCG, https://ambientcg.com/a/PaintedMetal001), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K JPEG maps selected from the zip, credit added to each file.
- "Metal 011" by ambientCG (ambientCG, https://ambientcg.com/a/Metal011), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K JPEG maps selected from the zip, credit added to each file.

## Searched and not used

No high-fidelity industrial robot arm exists in the catalogue under CC0/CC-BY: searches for
robot arm, robotic arm, industrial robot, manipulator, arm, robot, crane, claw, welding,
articulated and hydraulic returned only Kenney's toy arms (`kenney:factory-kit/robot-arm-a/b`)
and stylised Polyfork pieces. The arm is therefore an original model.
