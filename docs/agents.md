# Parallel implementation handoff

Read [PLAN.md](../PLAN.md) first. The lead owns integration. Each assignment below can be copied to a separate coding agent. Existing research notes are shared read-only references. Work in separate branches or disjoint file sets. Stage only your own changes and report commit, tests, missing assets and assumptions. Do not publish or change paid services.

## Shared contract for M0

- JS ES modules, Three.js 0.180, esbuild and Node’s test runner. The lead owns relay.js, package files, build.sh, game/index.html, src/level.js, src/contracts.js and final browser tests. Only the lead generates game/main.js. Use npm ci from the repository root.
- Level data contains solids, hosts, triggers, spawn, cell, pad and door. Each has a stable string ID. Use meters, seconds and radians. Serialize vectors as [x,y,z] and quaternions as [x,y,z,w]. Host frame columns are right, up and outward normal. IDs A, B, C identify surfaces. Slots 0 and 1 identify the two shots independently.
- createSimulation(level) returns step(input), snapshot() and reset(). Each step advances exactly 1/120 s. Input carries moveX, moveZ, yawDelta, pitchDelta, jumpPressed, usePressed, fireSlot (null, 0 or 1), resetPressed. Positive moveZ means forward relative to the view. The lead samples and queues input events.
- Snapshot fields are tick, player, eye, cell, held, slots, padDepth, powered, doorFraction, won and events. Poses use position and quaternion. Bodies add velocity. Each slot is null or a record with hostId, revision and pose. Events have tick, sequence, kind, sourceId, position and optional slot. Present each event once even if several ticks precede one frame. Retain immutable adjacent snapshots for interpolation.
- Physics owns mapPose(entry,exit,pose), mapVector(entry,exit,vector) and placement. Renderer imports these functions. Lead supplies mock snapshots and fixtures until integration. Agree on schema changes in the lead branch first. No per-agent coordinate conversions.

## Assignment A · Simulation and physical portals

> Own src/sim/ and tests/sim/. Read docs/physics.md in full. Implement the fixed-tick controller, swept static and moving contacts, placement and shared transforms first. Then implement split-body traversal, carry constraint, pressure switch, exit and recovery. Export createSimulation from src/sim/index.js and mapping functions from src/sim/frames.js. Return passing deterministic tests for every numeric fixture and document any unsupported transition. Do not write render or DOM code.

Start with the rotation and speed fixtures without waiting for artwork. Deliver transforms first so B can integrate against real math. Check edge behavior with the lead before changing opening dimensions.

## Assignment B · Portal views and visual continuity

> Own src/views/ and tests/views/. Export createViews(renderer, scene, camera) returning render(snapshot), resize(width,height) and dispose(). Build off-axis or mapped-camera views with oblique clipping, depth masks, bounded recursion, and split-cell rendering. Share the simulation transform. Create an asymmetric calibration fixture with readable markers. Report seam captures, target sizes, draw costs and failure cases. Coordinate which pass owns tone mapping with the lead.

Use mock poses until A exports transforms. Expose a hook for C’s scene objects. B owns virtual views, masking, portal edge effects and final compositing. C owns world illumination and visible architecture. Neither creates a second animation loop.

## Assignment C · Chamber, materials and motion

> Own src/chamber/, src/audio/, game/assets/relay/, docs/asset-ledger.md and tests/chamber/. Read docs/production.md. Check Patch’s toolbox before sourcing anything. Use the existing maps first. Export createChamber(scene,level) returning update(snapshot,dt), cellMesh, doorMeshes, dispose(), and a separate createAudio() event consumer. Build the room from shared dimensions. Produce the material review, moving props, original tool, sound candidates, credits and six named camera bookmarks. Record any sourcing gaps before making textures. Never alter authoritative collision.

Start with a material swatch and static light study. Deliver movable parts with named pivots before motion. The lead merges credit additions and reviews the controls, overlay and build output.

## Merge order and final verification

1. Lead freezes M0, mock snapshot and fixture IDs. Agents A, B and C can independently prepare math tests, clipping studies and material reviews immediately.
2. Merge A’s frame utilities, then B’s calibration room. Verify mapped positions and handedness together.
3. Merge A’s full simulation. Lead completes the plain-room solve before integrating C’s dressed scene. Check every visual opening against host coordinates.
4. Add sound, quality settings and input hints. Replay all failure paths. The lead records results in docs/test-report.md with browser, hardware, commit and reproduction steps.
5. Review the preview with the user before any publishing work. Keep generated captures and internal diagnostics outside the shipping directory.
