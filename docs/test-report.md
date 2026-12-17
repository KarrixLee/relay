# Spillway · First playable build

Run `npm ci`, `npm test`, `npm run build`, then `~/.pch/bin/pch check game --serve`. Use the local address printed by Patch. The bundle is generated locally and ignored by Git.

## Checks performed

- Node tests cover shell geometry, material assignments, pipe mounts, portal math, eligible surfaces and blockers, both color orders, floor traversal, pad stability, door clearance and recovery.
- In Chrome on the Patch preview, a Playwright run drove inputs on a controlled frame clock. It entered the room, placed two links, grabbed the cell, crossed with it, powered the pad, reached the completion screen, then reset. This used drag look and the Q/F keyboard fallback.
- A separate real-time Chrome check captured the pointer, received rejection feedback on a dark wall, placed both links with left and right clicks, and paused with Escape.
- Reviewed a six-camera chamber study, the pipe support close-up, a 4:3 view, a low-quality ultrawide view, and the integrated HUD and paired-link views. The two camera settings were separate checks, not a performance benchmark.

## Limits

The chamber is a desktop prototype. The simulation sweeps an axis-aligned player box, approximates rim fit, and holds the cell at a constrained target. Player-to-cell pushing, a split mesh across the seam, smooth reorientation after a vertical link, nested portal views and a full rigid-body solver are outstanding. Only three marked white surfaces accept shots. Ceiling shots are disabled. Water is static. Audio, player preference controls, a first-time player test, and hardware comparisons remain open. No publication or paid render was requested.
