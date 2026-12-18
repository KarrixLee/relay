# Asset ledger · Assignment C (chamber, materials, motion)

Owner: environment art. Reviewer: Codex (lead). Status: Integrated in the first playable build.

Relay retains its original puzzle, chamber layout, UI and markings. The local build now integrates six user-supplied Sketchfab GLBs. See [model sources](model-sources.json) for original filenames, SHA-256 checksums, embedded credits and byte counts. [Game credits](../game/credits.txt) include both the supplied Animase collection attribution and each file's own metadata. The gun lists Sam54123 and the weighted cube lists Kostr under CC BY, the door lists 7093 under Sketchfab Standard, and the other three list David & 3D under CC BY-NC. Keep this build local pending rights review.

The six imports in `game/assets/relay/imports/` total 8.72 MB. The gun and door use embedded WebP textures capped at 2048 and 1536 pixels respectively. Geometry and skinning were retained. No source included animation clips. Runtime code drives the moving parts. The cracked concrete around the service bay and trench comes from [Poly Haven](https://polyhaven.com/a/cracked_concrete_wall) through Patch.

## Sourced assets from Patch

All found through `pch assets search` and added with `pch assets add` into a scratch folder. Only the maps we use were copied into `game/assets/relay/`. Every file is CC0-1.0. Credit lines are verbatim from `pch assets view`. These credit lines are included in `game/credits.txt`.

### Materials · `game/assets/relay/materials/` (15 MB, 1K JPEG, OpenGL normals)

| Role (`MATERIAL_SPECS`) | Patch id | Files | Tile | Why |
|---|---|---|---|---|
| `host` (shootable panels) | `ambientcg:Concrete034` | baseColor, normal, roughness (1024×512) | 2 m | Pale (sRGB mean about 184), matte, no cracks or baked grid. Panel joints come from geometry |
| `wall` | `ambientcg:Concrete016` | baseColor, normal, roughness | 3 m, 1 m panel grid | Light cool-grey mottled concrete, tint 0xe6eaf0, scuff layer kept. Hosts stay 2.2–4× brighter in linear luminance, smoother, on a 2 m grid with dark trim |
| (retired) | `polyhaven:painted_concrete_02` | baseColor, normal, roughness | — | Was the dark `wall`. No longer referenced by code; files and credit removed after verifying no runtime references |
| `trim`, `machine` | `ambientcg:MetalPlates004` | baseColor, normal, roughness, metalness | 2 m | Clean dark steel plates with seams and fasteners, no rust |
| `deck` | `ambientcg:DiamondPlate008A` | baseColor, normal, roughness, metalness, ao | 0.5 m | Clean mid-grey anti-slip tread |
| `trench` | `ambientcg:Concrete033` | baseColor, normal, roughness, ao | 3 m | Dark cool concrete. Wet look from roughness 0.42 and colour ×0.7 |
| `ceiling` | `ambientcg:MetalWalkway013` | baseColor, normal, roughness, metalness | 1 m | Slotted coated plate between the light bays |
| ceiling tiles | `ambientcg:OfficeCeiling001` | baseColor, normal, roughness | 0.6 m, one random cell of its 6×6 sheet per tile | Acoustic tiles in each bay; two staggered rows per bay are recessed light panels |
| stickers, signage | procedural (`src/chamber/decals.js`, `src/chamber/signage.js`) | — | — | Original artwork drawn in code. Patch's ambientCG Sign001–026 were skipped: they reproduce standard warning-sign artwork |
| detail normal (all coated roles) | `ambientcg:SurfaceImperfections001` (existing `game/4normal.jpg`) | normal | 2 per base tile | Scuff layer at strength 0.15 |

- "Concrete 034" by ambientCG (ambientCG, https://ambientcg.com/a/Concrete034), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K JPEG maps selected from the zip, credit added to each file.
- "Metal Plates 004" by ambientCG (ambientCG, https://ambientcg.com/a/MetalPlates004), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K JPEG maps selected from the zip, credit added to each file.
- "Diamond Plate 008 A" by ambientCG (ambientCG, https://ambientcg.com/a/DiamondPlate008A), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K JPEG maps selected from the zip, credit added to each file.
- "Concrete 033" by ambientCG (ambientCG, https://ambientcg.com/a/Concrete033), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K JPEG maps selected from the zip, credit added to each file.
- "Metal Walkway 013" by ambientCG (ambientCG, https://ambientcg.com/a/MetalWalkway013), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K JPEG maps selected from the zip, credit added to each file.

Runners-up, not shipped:
- `ambientcg:Plastic013A` for `host`. Very bright, multiply its colour by 0.8.
- `ambientcg:SheetMetal004` for `wall`.
- `polyhaven:rubber_tiles` for `deck`.
- `ambientcg:Concrete032` for `trench`.
- `ambientcg:SheetMetal002` for grating.

### Models · `game/assets/relay/models/` (9.9 MB, GLB, no Draco/meshopt/KTX2)

Placement is plain data in `src/chamber/dressing.js`. Each kit node is cloned at its origin and instanced.

| Use | Patch id | Nodes used | Tris per piece | Notes |
|---|---|---|---|---|
| Trench pipes and clamps | `polyhaven:modular_pipes` | `pipe_200cm_metal`, `pipe_support_metal` | 288 / 278 | Clean pale metal. Skip the valve and chamber pieces, which are rusty. 106 nodes available |
| Trench service battens, vestibule light | `polyhaven:mounted_fluorescent_lights` | `mounted_fluorescent_lights_a`, `_b` | 1496 / 2920 | Tube glass has an emissive map |
| Overhead duct runs (north and south walls, y 7.5) | `polyhaven:modular_airduct_rectangular_01` | `..._tripple_01`, `..._brace_01` | 3176 / 92 | 1.8 m straights; vents and bends available |

- "Modular Pipes" by Kuutti Siitonen (Poly Haven, https://polyhaven.com/a/modular_pipes), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: packed the 1K glTF into one GLB, pivot moved to the bottom centre, credit added to the file, simplified LODs added.
- "Mounted Fluorescent Lights" by Ulan Cabanilla (Poly Haven, https://polyhaven.com/a/mounted_fluorescent_lights), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: packed the 1K glTF into one GLB, pivot moved to the bottom centre, credit added to the file, simplified LODs added.
- "Modular Airduct Rectangular 01" by James Ray Cock (Poly Haven, https://polyhaven.com/a/modular_airduct_rectangular_01), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: packed the 1K glTF into one GLB, pivot moved to the bottom centre, credit added to the file, simplified LODs added.

Checked and suitable, not shipped (to save size):
- `polyhaven:modular_electric_cables` (6 MB, 49 conduit, junction box and switch pieces). Use it for cable trays.
- `polyhaven:modular_airduct_circular_01` (2 MB). Its fans could spin.

### Environment · `game/assets/relay/hdri/`

- `white_studio_06_1k.hdr` (1.3 MB) is the PMREM environment at intensity 0.5. It is a neutral studio with a broad overhead diffuser. Runner-up: `polyhaven:autoshop_01`.
- "White Studio 06" by Grzegorz Wronkowski (Poly Haven, https://polyhaven.com/a/white_studio_06), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K HDR selected, tonemapped JPEG background added, credit added to each file.

## Existing game/ materials: verdicts

Reviewed in the six-view light study (`src/chamber/review.js`, neutral light, AgX review tone mapping).

| Files | Verdict |
|---|---|
| `0*` Concrete Floor Painted | **Rejected** for floor, ledges and trench. Blotchy peeled paint reads as a damaged room (confirmed in the first light study) |
| `2*` Metal Plate 02 | **Rejected** for visible trim. Patch describes it as worn, corroded and rusty, and it has a brown grime cast. It could still serve in deep shade |
| `3*` Interior Tiles | **Rejected** for every role. 45° beige tiles with grout read as a bathroom (as production.md feared), and the baked grout fights the geometric joints |
| `4normal` Surface Imperfections 001 | **Kept** as the detail scuff normal at strength 0.15 or less. **Rejected** as a water normal: grit and droplet rings, with no swell |
| `1audio.ogg` | Not reviewed: audio is outside this pass |

The chamber no longer references `game/0*`, `2*` or `3*`. The rejected sets and their credits were removed.

## Rejected candidates

Reasons are condensed from the agents' scratch reports, based on about 600 material thumbnails, 60 close comparisons, and every model and effect hit.

- **Panel:**
  - Concrete010: mid-grey, baked grid, streaks.
  - Concrete006/007/009: pitted or tie-holes, reads as brutalist.
  - PaintedPlaster017: cracks.
  - plastered_wall_02/04 and painted_plaster_wall: seams, mid-grey or pink cast.
  - Tiles002/038/040: grout, reads as a bathroom.
  - concrete_wall_004: formwork bands.
  - Plastic018A: mid-grey.
  - white_stucco: exterior render.
  - PaintedPlaster001–016 and PaintedMetal001–018: peeling paint, rust or decals.
- **Wall:**
  - Paint005: near-black with drips.
  - Metal046A, Metal030 and Metal033: glossy or blotchy.
  - blue_metal_plate: saturated colour.
  - SheetMetal001: chips, and needs opacity.
- **Machinery:**
  - MetalPlates005/007: mirror-like.
  - MetalPlates010–014: rust.
  - MetalPlates015–017: busy tiling.
  - metal_plate and Metal036: brown.
- **Floor:**
  - DiamondPlate005D/007D: worn.
  - DiamondPlate005A–007A: painted colours.
  - Rubber001/004: speckle or too dark.
  - hangar/smooth_concrete_floor: stains.
  - anti_slip_concrete: outdoor brown.
- **Trench:**
  - Concrete030: pale.
  - Asphalt025B: reads as a road.
  - Concrete041–043: rebar and damage.
- **Grating:**
  - MetalWalkway001–012 and 014: rust or scratches.
  - SheetMetal003: yellow.
  - Grate001/002: drain decals.
  - rusty grids: rust.
- **Models:**
  - Kenney, KayKit and Polyfork kits: low-poly flat style.
  - Simready crates, batteries and pistons: 10–60 MB, labelled or the wrong object.
  - AI-generated blasters, ray guns, "sci-fi lens device" and the circular hatch: single fused meshes, wrong scale, up to 232k tris. The lens device was also too close to the reference game's look.
  - Poly Haven lamps, boxes, crane and industrial pipes 01: rusty or worn.
  - Fire alarm and manhole cover: branded text.
  - Roller shutter: graffiti, and not a two-leaf door.
  - Real firearms: wrong tone.

## Gaps (no suitable Patch asset)

| Need | Finding | Decision |
|---|---|---|
| Carry cell and pressure pad | User-supplied weighted cube | `weightedCube.js` fits the cube to the collider. The pad is built in `props.js`. |
| First-person emitter tool | User-supplied GLB | Runtime articulation in `src/gun.js` and `src/tool.js` |
| Portal rim, impact, crossing, held-object link effects | Effect catalog is empty. Kenney `light-masks` ring sprites (CC0) are possible impact or rim masks | Shader or procedural work, owned by views (B). Sprites not shipped yet |
| Clean water normal | None on Patch (searched water, ripple, puddle, wave, liquid, ocean, caustic, droplets) | Water is currently flat with low roughness. Proposed: a procedural two-octave scrolling normal in the shader. This is justified custom work and needs the lead's OK |
| See-through grating | Patch's 1K selection drops ambientCG opacity maps | MetalWalkway013 is used as solid slotted plate. True grating would need geometry |
| Wet concrete | None | Material parameters instead |
| Real-world size for ambientCG maps | Not provided | Tile sizes are estimates, checked by eye in the light study |

## Implementation decisions

- **Visuals never exceed collision.** `createChamber` reads `level.solids` and tiles each exposed face with beveled panels whose front faces sit exactly on the solid's face. Joints are 14 mm wide recesses, 50 mm deep, over a dark backing box (the solid shrunk by the panel depth). A test asserts every shell instance stays inside a solid, within 1 mm.
- **Hosts come from data, not colour.** Host rectangles from `level.hosts` get the `host` material. A 0.10 m flush `trim` band borders every host edge. Nothing else uses `host`. A test checks there are no stray host surfaces.
- **Cutouts.** The pad gets a 1.5 m square socket in the deck panels, and each door jamb gets a 0.16 m pocket slot. Both are flush, so the collision plane is unchanged.
- **Decor** (ceiling ribs, light panels, trench pipes and brackets) is flagged `userData.decor`. A test asserts it stays out of walkable air (deck top + 3.2 m). Ceiling ribs hang 0.6 m below a 9 m ceiling with no collider. Pipes sit inside the water hazard volume.
- **World-scale UVs.** UVs are baked in metres divided by each role's tile size (`boxUV`), so textures carry no `repeat` and are shared across roles (one GPU upload per file).
- **Detail normal.** 1K maps look soft on 2 m panels. A second, finer normal (`4normal.jpg`, ambientCG Surface Imperfections 001) is layered in via `onBeforeCompile`, with a per-material strength knob (`material.userData.detailStrength.value`). This is not a generated texture.
- **Merged per role.** Panels are merged into one mesh per role (8 draw calls for the shell, plus one backing box per solid). UVs are baked from world position, so the texture flows across panels instead of repeating on each one. Bevels use one segment (108 tris per panel). The sourced kits are instanced per node.
- The door and elevator rigs use the simulation snapshots in `transit.js`. The service arms and panel hinges run in `service.js` outside player space.
- **Water** (`trench.water`) is a separate transparent mesh with `renderOrder = 1` and `userData.pass = 'water'`, so views can composite it separately. No reflection pass.
- **Environment.** If `opts.renderer` is passed, the sourced HDRI is converted by PMREM into `scene.environment` (intensity 0.5) and restored on `dispose()`. The dark metals need it.
- **Async.** `createChamber` returns synchronously and the room is usable at once. `chamber.ready` resolves when the GLB kits and the HDRI have loaded. Tests pass `loadModel: null`.

## Accepted shared schema

The simulation, renderer and tests use `src/level.js`. The vestibule floor extends under the threshold to z −10. The wall is 0.5 m thick and the door leaves are 0.12 m thick.

1. `solids[]`: axis-aligned boxes `{id, surface, min:[x,y,z], max:[x,y,z]}`. `surface` ∈ `deck | wall | ceiling | trench | trim` selects the visual family. Rotated solids are not supported.
2. `hosts[]`: `{id, solid, center, right, up, normal, width, height}`. `solid` names the box whose face carries the host. Frame axes are axis-aligned.
3. `pad.position` is the plate's top centre at rest, and the plate top renders at `y − padDepth` (metres). The fixture places it flush with the north deck (y 2).
4. `door.position` is the bottom centre of the opening at mid-wall thickness. The leaves slide ±right by `width/2 × doorFraction` into wall pockets.
5. `cell.position` is the body centre, and `size` is the edge length (0.6).
6. Trench depth (−3) and wall thickness (0.5) are my choices. PLAN.md gives only the water level (y −1.5).
7. Panel B is modelled as a 1 m block (front z −9) inside a protruding trim frame, to read as recessed.

## Camera bookmarks

`chamber.bookmarks` → `{spawn, grazingPanel, pairOverTrench, carriedCell, seamCrossing, poweredExit}`, each `{position, target}`, derived from level data.

## Integration decisions

- The lead owns AgX exposure 1 and the final render. Portal views use the shared camera transfer. The overhead panel gradients and rib shadows were reviewed at normal quality and with shadows disabled.
- The original kit had 106 nodes. glTF Transform pruned the pipe file to the two used parts, from 5,761,532 to 2,242,280 bytes. The four pipe runs each have eight brackets with the mounting foot against the wall. See tests/chamber/pipes.test.js.
- Keep the water flat for this first pass. A subtle analytic ripple shader is acceptable in a later visual pass given the unsuccessful library searches. No replacement normal map is needed.
- Ceiling ribs are decorative for this layout. Before adding a ceiling host or higher launch, give them collision volumes.
- Player testing is still needed to judge first-time readability and input feel.
- Earlier asset sizes and sourcing decisions above describe the incoming handoff. See docs/test-report.md for the integrated build.
