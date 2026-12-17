# Asset ledger · Assignment C (chamber, materials, motion)

Owner: environment art. Reviewer: Codex (lead). Status: M0/M2 groundwork, not yet integrated.

Relay is an original game. The room, props, tool, markings and palette are our own designs. No Valve or Portal assets, logos, signage or recognisable props (no companion-style cube, no branded emitter) are used or imitated. "Realistic" here means physically plausible PBR materials, panel thickness, seams, bevels and lighting.

## Sourced assets

<!-- SOURCED-TABLE -->

## Existing game/ materials: verdicts

Reviewed in the six-view light study (`src/chamber/review.js`, neutral light, AgX review tone mapping).

<!-- EXISTING-VERDICTS -->

## Rejected candidates

<!-- REJECTED -->

## Gaps (no suitable Patch asset)

<!-- GAPS -->

## Implementation decisions

- **Visuals never exceed collision.** `createChamber` reads `level.solids` and tiles each exposed face with beveled panels whose front faces sit exactly on the solid's face. Joints are 14 mm wide recesses, 50 mm deep, over a dark backing box (the solid shrunk by the panel depth). A test asserts every shell instance stays inside a solid, within 1 mm.
- **Hosts come from data, not colour.** Host rectangles from `level.hosts` get the `host` material. A 0.10 m flush `trim` band borders every host edge. Nothing else uses `host`. A test checks there are no stray host surfaces.
- **Cutouts.** The pad gets a 1.5 m square socket in the deck panels, and each door jamb gets a 0.16 m pocket slot. Both are flush, so the collision plane is unchanged.
- **Decor** (ceiling ribs, light panels, trench pipes and brackets) is flagged `userData.decor`. A test asserts it stays out of walkable air (deck top + 3.2 m). Ceiling ribs hang 0.6 m below a 9 m ceiling with no collider. Pipes sit inside the water hazard volume.
- **World-scale UVs.** UVs are baked in metres divided by each role's tile size (`boxUV`), so textures carry no `repeat` and are shared across roles (one GPU upload per file).
- **Detail normal.** 1K maps look soft on 2 m panels. A second, finer normal (`4normal.jpg`, ambientCG Surface Imperfections 001) is layered in via `onBeforeCompile`, with a per-material strength knob (`material.userData.detailStrength.value`). This is not a generated texture.
- **Instancing.** Panels are grouped by role and size into `InstancedMesh`es: about 117 draw calls for the whole room before props. Bevels use one segment (108 tris per panel).
- **Moving props are procedural and original.** They have named pivots: `cell`, `pad.plate`, `door.leafL`, `door.leafR`, `indicator.lock`, `indicator.strip*`. `update(snapshot)` only copies simulation state (`cell` pose, `padDepth`, `doorFraction`, `powered`) and never computes physics.
- **Water** (`trench.water`) is a separate transparent mesh with `renderOrder = 1` and `userData.pass = 'water'`, so views can composite it separately. No reflection pass.
- **Environment.** If `opts.renderer` is passed, a PMREM `RoomEnvironment` is set on `scene.environment` (intensity 0.6) and restored on `dispose()`. No HDRI download is needed for this.

## Assumptions to confirm with the lead (schema)

`src/level.js` does not exist yet. `src/chamber/fixture-level.js` mirrors PLAN.md §1 and is what the tests use. Replace it when the lead freezes the level.

1. `solids[]`: axis-aligned boxes `{id, surface, min:[x,y,z], max:[x,y,z]}`. `surface` ∈ `deck | wall | ceiling | trench | trim` selects the visual family. Rotated solids are not supported.
2. `hosts[]`: `{id, solid, center, right, up, normal, width, height}`. `solid` names the box whose face carries the host. Frame axes are axis-aligned.
3. `pad.position` is the plate's top centre at rest, and the plate top renders at `y − padDepth` (metres). The fixture places it flush with the north deck (y 2).
4. `door.position` is the bottom centre of the opening at mid-wall thickness. The leaves slide ±right by `width/2 × doorFraction` into wall pockets.
5. `cell.position` is the body centre, and `size` is the edge length (0.6).
6. Trench trench depth (−3) and wall thickness (0.5) are my choices. PLAN.md gives only the water level (y −1.5).
7. Panel B is modelled as a 1 m block (front z −9) inside a protruding trim frame, to read as recessed.

## Camera bookmarks

`chamber.bookmarks` → `{spawn, grazingPanel, pairOverTrench, carriedCell, seamCrossing, poweredExit}`, each `{position, target}`, derived from level data.

## Outstanding issues

<!-- OUTSTANDING -->
