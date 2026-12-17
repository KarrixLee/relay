# Relay / Spillway — single-chamber production plan

**Current deliverable** · Research, asset intake, build configuration and a parallel implementation plan. No playable build yet. [The HUD study](docs/hud-study.html) is an early layout draft. The entry module and all runtime systems below remain to be implemented.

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
- Validate C with a fall, a jump and a released cube. A floor-to-wall exit can leave the player airborne. Reserve a clear landing strip on the far deck. Keep a separate non-shipping fixture for ceiling exits, back-to-back portals, a four-meter fall and an oblique wall. No forced launch puzzle, extra chambers, enemies, co-op, story, lasers or gels in this pass.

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
