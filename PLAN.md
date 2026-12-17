# Relay / Spillway — single-chamber production plan

**Current status** · First playable local build. See [integration checks and limitations](docs/test-report.md). The milestones below describe the full target.

**Player goal** · Carry a power cell across a flooded service trench, set it on a pressure plate, and walk through the unlocked door. One continuous first-person room, desktop mouse and keyboard, roughly two to five minutes for a new player. The room, tools, visual identity and markings are original. The chosen reference is an operational testing facility with clean, luminous surfaces and deep machinery recesses.

## Evidence and decisions

Read the [footage log](docs/footage.md), [art research](docs/art-research.md), [gameplay research](docs/gameplay-research.md) and [source index](RESEARCH.md). Reference material informs interaction and lighting choices. It stays outside the shipping game. All dimensions, tuning values, budgets, timing and mechanics below are design proposals. The recordings do not establish engine constants or prove an exact physical match.

| Evidence | Requirement | Verification |
|---|---|---|
| Retail footage around 29:23 | Cell, switch, path and exit report one state change | Watch activation and removal with sound muted and in grayscale |
| Retail footage around 34:47 | A carried object survives rapid changes of orientation | Record a floor-to-wall test at low and high speeds and inspect the crossing frame by frame |
| Retail footage around 41:21 | Tool pose communicates whether an object is held | Check pickup, release, loss of grip and reset from first person |
| Valve material presentation and gallery | Players can recognize usable panels across the room | Check under shadow, bloom, and through both openings |
| Developer playtests on aiming and blocked shots | The first target is visible near eye level and rejected shots explain failure | Observe a first-time playthrough without spoken hints |

## 1 · Room and player flow

Use meters with Y up. Start looking down −Z. Coordinates are initial blockout targets. The lead owns revisions and exports one level definition for graphics, collision and tests.

~~~text
                     north  −Z
   ┌─────────────────────────────────────┐
   │ exit       pressure pad    far wall │  z −10
   │   ←────── indicator path     B      │  deck y +2
   ├─────────────────────────────────────┤  z −4
   │      flooded service trench         │
   │      inset pipes and supports       │
   ├─────────────────────────────────────┤  z +2
   │  A       cell           floor C     │  deck y 0
   │                                     │
   │               spawn                 │  z +9
   └─────────────────────────────────────┘
                     south  +Z
~~~

- Interior x −8…8, z −10…11, ceiling y 9. Player soles (0,0,9). Cell center (−1,0.30,4.5). Keep the view from spawn to B clear, including during door motion.
- A is a freestanding panel centered at x −4, front z 3. B is recessed at x 4, front z −9. Both face +Z, width 4, usable height 2.8 above local floor. Floor C is 4 × 4 centered at (4,0,5). A and B support a straight walk with zero step. C offers an alternate feet-first approach. All three use the same material family. No other surface accepts shots. Use contrasting trim on every non-host edge.
- Start with empty slots. Fire either color at A and the other at B, in either order. Confirm visible parallax before picking up the cell. Carry it through A, turn toward the pad at (−2,2,−6.5), release it and proceed to the door at x −5, z −10. Exit trigger lies behind the door in a short vestibule. Require a clear threshold crossing to finish. Offer immediate replay.
- The six-meter trench and two-meter rise prevent a normal jump shortcut. Water surface y −1.5 triggers recovery. On a lost cell, respawn it on its original deck and retain usable links. On a fall, restore the player safely on the start deck, return any held cell, and preserve a valid pad state. Provide full reset everywhere. Check that a stranded player can always recover.
- Validate C with a fall, a jump and a released cube. A floor-to-wall exit can leave the player airborne. Reserve a clear landing strip on the far deck. Keep a separate non-shipping fixture for ceiling exits, back-to-back portals, a four-meter fall and an oblique wall. No forced launch puzzle, extra chambers, enemies, co-op or story in this pass. Beams and coatings come after it, in section 6.

## 2 · Input, interaction and camera

Click to capture the mouse. WASD moves relative to horizontal heading. Space jumps. Left and right mouse choose the two link slots. E grabs or drops. R resets. Escape releases capture and pauses. Support click-and-drag look if the host denies capture. Disable the context menu on the canvas. Input edges must not repeat on focus regain. Block shots while carrying and signal why. Offer invert Y, sensitivity, reduced motion and mute.

Use a small central aiming mark with independent shape and color indicators for each slot. Distinguish empty, unpaired, paired, invalid and held states. Show one contextual hint after inactivity. Hide idle instructions after the first success. No persistent full-screen menu over the scene. The tool occupies the lower corner and never obscures a panel center. Keep camera bob subtle, disable it for reduced motion and leave the physical aim ray unchanged.

## 3 · Physics and rendering

The [physics contract](docs/physics.md) defines units, sweeps, portal frames, fit, gravity, held-object constraints and regression fixtures. The renderer and physics must import the same portal mapping. Do not independently approximate the transform. Preserve speed at the seam. Account for gravity, contact, and remaining tick time separately.

1. Render the exit from the mapped eye using the main projection, clipped against the destination plane. Mask it to the source ellipse using stencil or an equivalent depth-correct technique. Clip the wall only inside a valid opening. Resolve effects and display conversion once. Render a split cell from a single simulation body. Exclude the first-person overlay from remote views.
2. Check camera motion within centimeters of the seam, in reverse, through both slots and at grazing angles. A labeled asymmetric target must stay upright for wall-to-wall traversal, correctly handed and continuous. No full-screen flash, exposed backing wall, mirrored text or duplicate cube. Use one nested view when visible and a stable terminal surface at the depth limit. Cull offscreen views and resize targets with the canvas.
3. Test collision and rendering independently, then together. Log tick, slot revision, entry and exit pose, speed before and after rotation, contact normals and held state. A visual pass cannot waive a failing numeric test.
4. Resolve a known risk before decorating. A mathematically tangent ellipse leaves almost no lateral walking tolerance at the feet. Test centered approaches and offsets of 0.05, 0.15 and 0.25 m. If they snag, agree on a small floor-intersecting sill cut with matching visual and collision boundaries. Never disable the entire wall collider.

## 4 · Production milestones

| Order | Deliverable | Exit check |
|---|---|---|
| M0 | Freeze schemas and level coordinates, verify asset licenses, add the entry module and minimal test world | Clean install and build run from main. Agents can use the same fixture |
| M1 | Plain geometry, controller, two views, switch, door and reset | Solve with both slot orders and a carried cell. Log a failed placement and recovery |
| M2 | Material and light pass, articulated props, effects and sound | Compare six review views in [art direction](docs/production.md). Visuals agree with collision |
| M3 | Robustness and performance | Numeric tests pass, full playthrough on Patch preview, browser logs and measured frame times recorded |
| M4 | Review | Provide playable local preview, stills, unresolved issues and a short capture. Recommend Patch publication after approval |

Use [the parallel assignment sheet](docs/agents.md) for exact module ownership. Work on assets, independent numeric tests and render fixtures can begin concurrently. Integrate movement and traversal before spending time on fine decorative work.

## 5 · Acceptance and handoff

- Run npm ci, npm run build, node --test and ~/.pch/bin/pch check game --seconds 20. Resolve console errors, broken paths and missing maps. Run ~/.pch/bin/pch check game --serve for manual or automated control. No remote asset requests in the game.
- Play from a fresh load through victory, reset and win again. Repeat with reversed colors, wrong material, lone portal, mid-carry turn, dropped cube in trench, a fall, plate removal, door obstruction, and focus loss. Verify a close or replacement while straddling fails safely.
- Record hardware, browser, resolution, device pixel ratio and quality settings. Target 60 fps at 1920 × 1080 on the agreed desktop, with a 30 fps fallback. Measure a 60-second route after warmup including both openings. Report median and p95 frame time, worst sustained dip and portal target sizes. Reduce reflections, shadow resolution and portal target scale before reducing simulation accuracy.
- Save test results, named screenshots and issue list outside game/. Mark each check passed, failed or untested. No claim of physics accuracy from a screenshot. No public push, deployment, paid Blender session or release is part of this plan.

## 6 · Next mechanics: beams and coatings

Both follow the existing pattern: plain data in `src/level.js`, rules in `src/sim/` with numeric tests, and rendering that only reads the snapshot. The look stays Relay's own: no copied emitter, receiver or paint-pipe designs.

### 6.1 Beam emitter, receiver and contact damage

- **Data.** `emitters: [{id, position, direction}]` and `receivers: [{id, position, normal, radius}]`. A lit receiver feeds `powered` the same way the pad does, so the door, path and board need no new wiring.
- **Trace (sim, every tick).** Reuse `raycast` against solids, door leaves, the cell and the player. If the beam hits a linked opening, map it through with the shared `mapPose` and `mapVector` and keep tracing, up to 4 hops. The snapshot carries the segments and the lit receivers. The cell blocks the beam; redirecting a beam with the cell comes later, if wanted.
- **Contact.** Contact time builds while the player's box touches a segment. From the first touch the player is slowed (`RUN × 0.5`, jump unchanged). After 2 s of continuous contact the player dies and respawns through the existing fall path: return a held cell, keep the pad state valid, event `burned`. Contact time resets after 0.5 s clear.
- **Effects.**
  - *Beam:* a bright core inside a softer glow shell (one instanced additive mesh, ≤ 8 segments). Noise scrolls along it toward the target with a slight flicker. Dust motes catch the light where the beam passes.
  - *Emitter:* a lens glow and a small housing pulse.
  - *Impact:* hot spot, sparks and drifting embers at the hit point, using the existing shot particle pools with their caps, plus a fading scorch mark on walls.
  - *Portals:* a flare where the beam enters an opening and where it leaves the other one.
  - *Receiver:* rings charge up over 0.3 s, then a steady lit glow. When the beam is lost they fade out.
  - *Light:* one point light always present at the main impact, moved each frame and dimmed to 0 when unused, so the light count never changes and shaders never recompile.
  - *Player contact:* sparks on the body, a red screen edge that grows with contact time, a small camera shake (off with reduced motion) and a notice.
  - *Low quality:* drops the motes, the scorch and the light.
  - Portal views show the beam for free because it is scene geometry.
- **Tests.** Straight hit, a hit through a portal pair, blocked by the cell, receiver powers the door, slowed on contact, respawn at 2 s and not at 1.9 s, closing a portal cuts the beam the next tick.

### 6.2 Coatings poured from tubes

- **Data.** `pourers: [{id, kind: 'bounce' | 'speed', position, direction, rate}]`: a tube outlet in a wall or ceiling. It flows while powered (always on, or fed by a pad or beam receiver like the door).
- **Stream (sim, every tick).** A fixed ring of blobs per tube (64 at most, the oldest is reused). Each blob falls under gravity and is swept against solids as a point. When it reaches a linked opening it crosses with the same `mapPose` and `mapVector` the player uses, so the player can redirect a stream by placing portals under it and on another surface. A blob that hits a surface paints it and is freed.
- **Painted surfaces.** Each solid face keeps a coverage grid of 0.25 m cells, holding the kind or nothing. A hit paints a small disc of cells; a newer kind overwrites an older one. The rules read the cell under the player's feet. Snapshot exposes changed cells only.
- **Rules.** **Bounce (blue):** jump speed × 1.6 (about 2.5× the height). **Speed (orange):** run cap × 2.2 with faster acceleration. Leaving paint keeps momentum: air control already never clamps launch speed, and ground friction returns it to `RUN`. First pass: effects on floors only, the cell unaffected, paint never makes a surface accept portals.
- **Render.** Stream: one instanced mesh per kind, blobs stretched along velocity. Paint on surfaces: one instanced splat quad per painted cell, per kind, with polygon offset and a glossy, faintly emissive finish, plus a splash at impacts, take-off and landing. Portal views show both for free because they are scene geometry.
- **Tests.** Stream lands below the tube; stream through a portal pair paints the far surface; closing a portal mid-stream leaves blobs ballistic; jump apex on bounce > 2× normal; top speed on speed ≈ 2.2 × `RUN`; speed decays after the patch; the pool never exceeds its cap.

### 6.3 Performance budget

- **Sim.** Per tick: 2 tubes × 64 blobs × ~45 boxes ≈ 6k box tests, plus at most 4 ray hops per beam. Well under 1 ms at 60 Hz; measured in a test with a time ceiling.
- **Draws.** Stream 2, splats 2, beam 1, beam motes 1, impacts and scorch 2: about 8 new draws per pass. With the main pass and both portal views, about 24 more per frame. All are instanced, so blob and splat counts do not add draws.
- **Caps.** 64 blobs per tube, 1,024 splats per kind (oldest recycled), 8 beam segments. Low quality halves blobs and drops splashes.
- **Shaders.** New materials join the loading screen's warm-up so the first pour or beam never stalls a frame.
- **Check.** Same route as §5 with both tubes running and the beam through both openings: median and p95 frame time recorded before and after. If it costs too much: fewer blobs first, then bake splats into one coverage texture per surface instead of quads.

### 6.4 Order and open questions

1. Beams first (a ray trace with portal hops, damage, render), then poured coatings (blob stream, portal crossing, coverage grid, rules), then the performance check with both running.
2. Decided (2026-12-18): they live in a new second chamber; Spillway stays the cell tutorial. Laser contact slows from the first touch and kills at 2 s continuous (timer resets after 0.5 s clear). Paint stays blue (bounce) and orange (speed); check in playtests that players don't read it as a portal colour. First pass affects the player on floors only: no walls, no cell, no portal-accepting paint.
3. **Second chamber (decided 2026-12-18).**
   - *Goal:* portal the beam onto a receiver to open the way, then use poured paint to jump a gap and make a long run-up jump to the exit.
   - *The cell:* returns and blocks the beam, as a shield or to cut it.
   - *Getting there:* players reach it by "next round" after Spillway or from a chamber select. Each chamber loads on its own behind the loading screen, and the previous chamber's geometry, textures and shaders are disposed first, so only one chamber is ever in memory.
   - *Look:* blockout first (plain geometry, basic effects) to tune feel and frame time, then the material and effects pass.
4. **Status (2026-12-18).** Built as a blockout:
   - **Built:** beams, poured coatings, grates, chamber 2 (`src/level2.js`, `src/chamber/blockout.js`), beam and paint effects (`src/fx/beam.js`, `src/fx/paint.js`), the death and respawn transition with water, pit and beam feedback (`src/fx/screen.js`), and `?chamber=` with next round.
   - **Verified:** `tests/sim/breach.test.js` solves the chamber and checks each mechanic is required. The headless check runs both chambers at about 60 fps on an M3 Max with no console errors.
   - **Not yet checked by hand:** playing it by hand, the look of the paint in motion, and frame times on a weaker GPU.

