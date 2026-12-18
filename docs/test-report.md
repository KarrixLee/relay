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

### Handoff review after the lift pass

- 159 tests passed on the reviewed build. Two new regression cases cover a dropped cell straddling either wall portal. It previously hovered about 67 mm above the deck and could block replacement shots. The cell now slides clear and settles.
- Chrome scripted controls completed the arrival, linked the two wall panels, retrieved the cell, crossed, activated the pad, took the exit lift and reset. A real-time Playwright run verified pointer capture, invalid-shot feedback, both mouse buttons, jump input and Escape. Physical mouse feel remains untested.
- Compared lift tint and a close water impact with matched camera positions. The objective board now has a short large label at distance. A jammed service hatch animates above the trench using existing materials. Tests check both link endpoints and clearance.
- A pre-fix Patch run recorded a 3.6 s startup stall and a repeat measured 371 ms. The revised startup sequences the two shader variants and limits the warm-up draw. Final Patch check on Chrome 159, Apple M3 Max recorded a 332 ms longest hold, 60 fps over 7.1 s and no console or request errors. This short run does not establish a cold-cache guarantee or worst-case Retina performance. The display budget caps the main canvas at 3.2 million pixels (1.4 million on low).

### Local model integration

- 162 automated tests passed. The transit tests load the shipped skeletons and verify both leaf assignments, opposite rotor travel and independent cabs.
- Scripted Chrome completed the arrival, rejected an invalid shot, placed both links, carried the cell across, powered the exit, rode the lift and reset. A separate Chrome run acquired pointer lock, fired both mouse buttons, jumped and paused.
- Patch checked the build in Chrome on an Apple M3 Max at 60 fps over a short local sample with no missing files or console errors. The first visit requests about 39 MB. This was a muted test. The feel of the new recoil and movement still needs hands-on review.
- The round cab keeps the existing rectangular simulation footprint. The gun uses an illuminated insert for the core. The barrel partially obscures the far claw from the default camera.
- Completed both the 1280 × 720 standard and 960 × 720 low-quality routes with a quarter-second between shots. One earlier low-quality run missed a link with shots issued on consecutive simulation ticks.

### Stage 4 portal and arena performance

Chrome ran the local Patch game with scripted controls. The close-up comparison used a 2160 × 1350 drawing buffer, both links active and the same fixed simulation ticks. Each median covers 24 samples after three warm-up frames. A one-pixel readback forced the GPU to finish, so these times include synchronization overhead.

| View | Before (ms) | After (ms) | Draw calls before → after |
| --- | ---: | ---: | ---: |
| West grate, linked | 11.51 | 11.71 | 447 → 422 |
| West grate, laser | 15.47 | 14.61 | 466 → 441 |
| East grate, linked | 11.14 | 11.59 | 464 → 439 |
| East grate, laser | 13.31 | 12.91 | 493 → 468 |

The two laser views submitted about 26% fewer triangles. Small timing differences varied across runs. The upright opening used a 688 × 816 texture on both sides, with the same pixel density and a full-size fallback for crossings. Keeping both sizes allocated costs about 19% extra portal target memory at this resolution. The floor opening still used the full-size target in both close-ups.

A separate real-time 1440 × 900 replay completed the boss fight and exit lift. Average combat rate went from 57.2 to 60.0 fps and peak combat draws fell from 599 to 558. Startup still took up to 66.7 ms per frame. All 367 tests passed.
