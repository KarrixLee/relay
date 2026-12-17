# Spillway · First playable build

Run `npm ci`, `npm test`, `npm run build`, then `~/.pch/bin/pch check game --serve`. Use the local address printed by Patch. The bundle is generated locally and ignored by Git.

## Checks performed

- Node tests cover shell geometry, material assignments, pipe mounts, portal math, eligible surfaces and blockers, both color orders, floor traversal, pad stability, door clearance and recovery.
- In Chrome on the Patch preview, a Playwright run drove inputs on a controlled frame clock. It entered the room, placed two links, grabbed the cell, crossed with it, powered the pad, reached the completion screen, then reset. This used drag look and the Q/F keyboard fallback.
- A separate real-time Chrome check captured the pointer, received rejection feedback on a dark wall, placed both links with left and right clicks, and paused with Escape.
- Reviewed a six-camera chamber study, the pipe support close-up, a 4:3 view, a low-quality ultrawide view, and the integrated HUD and paired-link views. The two camera settings were separate checks, not a performance benchmark.

## Limits

The chamber is a desktop prototype. The simulation sweeps an axis-aligned player box, approximates rim fit, and holds the cell at a constrained target. Player-to-cell pushing, a split mesh across the seam, smooth reorientation after a vertical link, nested portal views and a full rigid-body solver are outstanding. Only three marked white surfaces accept shots. Ceiling shots are disabled. Water is static. Audio, player preference controls, a first-time player test, and hardware comparisons remain open. No publication or paid render was requested.

## Effects and physics polish pass (baseline eee5d03)

### Automated
- `npm test`: 100 tests pass. New suites cover cube contact (horizontal, −30/−45/−60° releases, wall, after a portal, on the plate, re-pickup), jump tuning, the shot event contract, the dispenser state machine with a 30-cycle one-cube ledger, viewmodel springs, pooled shot effects, the grab tether, cube lifecycle effects, portal timelines, glass and the dispenser rig. Worst cube penetration measured is 0.0000 mm; the old carry release sank 13.9 mm.
- `npm run build` passes. `pch check game --seconds 15`: no console errors, every request served, 60 fps over 10.4 s, no frame over 17 ms. The longest main-thread hold was 2.3 s, at load: chamber shader compilation plus the portal-pass warm-up, so the first portal pair no longer stalls.

### Scripted end-to-end runs (headless Chrome through pch check)
A harness drove the real modules and frame loop with scripted input; it is not kept in the repository. Every scene had a clean console and held 60 fps with no frame over 17 ms:
- linked pair; rejected shot (both portals kept, splash at the true hit point); carry with tether; 45° downward release (cube rests at y 0.3000); button dissolve; delivery (cube visible falling in the tube); water dissolve with splash and automatic replacement; close view through a portal.
- full solve: carry through the portal (one transfer per body), plate powered, door fully open, win, reset, replay.
- 30-cycle soak, pressing the button twice per cycle: 30 accepted, 30 refused while busy, 30 of each state change; geometries, textures, programs and scene objects identical before and after.

### Not verified
- Interactive play in a real browser with mouse and keyboard: the Chrome extension could not reach the local server in this session. Feel (jump, carry spring, weapon sway) needs a human pass.
- Retina-size performance in the real game; the views agent measured 7.8 ms average GPU at 2268×1418 in its harness only.
- Sound remains out of scope.

### Second round (signage, chamber look, richer effects, lifts)
- `npm test`: 153 pass. `npm run build` passes. `pch check game --seconds 15`: load 2.6 s, clean console, every request served, 60 fps, no frame over 17 ms; first visit fetches 29 MB.
- Merged: backlit chamber board with live objective screen, ticker and glitches, plus the door sign; light cool-grey walls, tiled ceiling, failing panel, sequenced floor dots and printed stickers (floor kept as before); denser tether and shot particles with a spark-culling fix; articulated emitter and stronger recoil; hot-energy portal ring; water short circuit; original arrival and exit lifts (opt-in in the sim, enabled by relay.js).
- Fixed: a cell resting on floor host C no longer blocks portals beside or under it (two sim tests).
- Scripted headless scenes on the merged build (pair, rejected shot, carry, plate, water) stayed at 60 fps with clean consoles.
- Measured headroom is thin at 2268×1418 in the worst frames (GPU p95 about 14 ms of 16.7 ms with the tether active and rapid fire), set by the chamber more than the effects.
- Still not verified by a person: the feel of recoil, shroud motion, carry spring and the lift ride, and the look through the cab glass during the ride.
