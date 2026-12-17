# Relay physics and portal acceptance contract

These numbers are proposed demo tuning. They have not been measured in another game. Validate against the final level before locking them. Units are metres, seconds and radians. Use a right-handed world, +Y up, and Three.js cameras looking down local −Z.

## Simulation

- Integrate at 120 Hz from a real-time accumulator. Sample input at tick boundaries, queue each button edge once, and interpolate only for display. Process at most 12 ticks per frame. Discard excess stall time, clear input on blur, and restart the clock on resume. Keep the previous pose in the same portal space as the current pose before interpolation.
- Player collider is a vertical capsule with total height 1.80 and radius 0.30. The endpoints lie 0.60 above and below its center. Eyes are 1.62 above the soles. Ground speed 5 m/s, ground acceleration 32 m/s², world gravity (0, −15, 0) m/s² shared by the player and the cube, jump speed 5.4 m/s. That gives a 0.972 m apex (v²/2g) and 0.72 s airtime (2v/g): a weighty hop that cannot reach the 2 m north deck, and a running jump covers about 3.6 m, well short of the 6 m trench. Allow jumps only on grounded press. Air control is Quake-style at 4 m/s²: it only adds speed along the wish direction up to 5 m/s, so it never clamps launch or portal velocity. When the player lands with downward speed above 2 m/s the simulation emits `land`. A support normal needs dot(up) ≥ 0.70. Remove inward velocity on contact and slide along the tangent. Clear stale ground contacts on transfer. Air steering cannot erase or clamp launch velocity.
- Use swept collision against authoritative solids, including moving doors. For each free-flight interval use p(t) = p₀ + v₀t + ½gt² and v(t) = v₀ + gt. Resolve the earliest event and continue with the unused tick time. Sweep conservatively with gravity, refine roots for planes, and include frame edges. Keep a 1 mm collision tolerance. On an iteration limit, stop at the last safe pose and log a diagnostic. A trigger or render mesh must never accidentally act as a solid.
- Treat chamber walls, ceiling, platforms, rails and closed doors as solid. Use explicit out-of-bounds and hazard triggers even below gaps. Respawn a lost cube at a clear checkpoint. Reset restores both portal slots, player, cube, switch and door, including velocities, held state, camera and pending events.

## Opening and placement

A portal has a stable slot, host ID, revision and orthonormal frame (right, up, normal, center). Local +Z points into the playable space. For walls use world +Y for up. On floors and ceilings use the shooter's projected heading as up, with the panel's marked axis as fallback for a vertical shot. Right = up × normal. Support vertical walls and horizontal floors or ceilings. Enable placement only where the level explicitly allows it.

1. Raycast from the actual eye through the reticle. The first opaque blocker wins. An existing opening targets its host for replacement in this demo. Reject back faces, unsupported materials and moving hosts.
2. Fit an ellipse with local semiaxes (1.00, 1.40). Use the convex usable panel boundary. For each normalized inward 2D edge normal (u,v), the center must be at least √((1.00u)² + (1.40v)²) from that edge. Allow tangency to the floor at a wall center height of 1.40. Snap to the nearest feasible center only within 0.20 m on horizontal panels or 0.24 m on walls (allows a level eye shot). Keep the whole opening clear of cutouts and other portals, including perpendicular corners. Adjacent tiles may share a host only when explicitly grouped.
3. Validate both the front clearance and a safe exit volume. Reject a change that would strand a player or cube straddling either affected plane. Commit changes atomically on a tick boundary. Invalid shots briefly flash at impact and preserve the prior pair. An unpaired opening is solid.
4. Test actual body fit against the ellipse and rim throughout approach and departure. Project the swept capsule or oriented cube into the portal plane. For the cube check all eight vertices. For the capsule, both projected segment endpoints must lie inside the ellipse eroded by the radius, using closest distance to the ellipse boundary. Allow exact tangency within tolerance. Use the same test for the exit after reorientation. A centered player can walk through a floor-tangent wall opening. If playtests reveal snagging, adjust the marked approach or opening dimensions and rerun tests.

## Seam and camera

Let A and B map portal-local coordinates to the world. For entry A and exit B, use **M = B · Ry(π) · inverse(A)**. Its rotation Q is proper, with determinant +1. In local space the half turn sends (x,y,z) to (−x,y,−z).

- Map points with M, vectors with Q, and orientation by left-multiplying by the quaternion of Q. Use a rotation matrix or quaternion for velocity. Three.js transformDirection normalizes vectors and would destroy speed. Apply the exact same transform to the virtual camera. Clip its view at the exit plane and mask at the entry rim.
- When a fitting body starts to overlap the opening, exempt only the covered patch of its host. Check both the real and transformed protruding portions against solids. Split the visual mesh at the plane and draw the other part through M. Both parts share one physical state. Block transfer at the approach side if the destination is obstructed.
- Cross once when the **center** travels from positive to nonpositive signed distance along the entry normal with inward velocity. Solve for crossing time within the tick. Map the hit point and instantaneous velocity, offset 1 mm along the exit normal, then advance the remaining time with world gravity. Use a per-body side latch until the center is clearly in front, then permit deliberate reversal. Avoid a global cooldown. A blocked aperture behaves as a solid, even at high speed.
- Keep the collision capsule upright. For vertical transitions, an eye can cross before or after the center. Track the eye's side separately and map its pose exactly once when it crosses. Preserve the rendered view across the seam, then blend residual roll and eye offset to the upright eye pose over approximately 0.2 s, sweeping against the ceiling and walls. Keep pitch and aim continuous. Use quaternion interpolation and retain the last horizontal heading when looking straight up. Mouse input must remain responsive throughout.

## Cube and switch

Implemented (src/sim/index.js):

- **Shape.** Collision uses the world AABB of the oriented cell, recomputed per step: h_i = Σ_j |R_ij|·e_j with local half extents e = (0.3066, 0.30, 0.3066). The side windows of the rendered cell stand 6.6 mm proud of the 0.6 m shell, so the lateral extent matches the rendered hull. Every solid is an axis-aligned box, so this AABB touches a face exactly at the cell's extreme vertex and never lets geometry sink. Wall-to-wall links (A↔B) rotate about Y and keep the cell upright. A floor host (C) takes its up axis from the shooter's heading, so C↔wall links can tilt a cell by any angle. A grounded free cell rotates toward its nearest face-down orientation at 8 rad/s, keeping its bottom on the support and refusing any step that would overlap a solid.
- **Free cell.** Gravity 15 m/s², Coulomb ground friction μ 0.8 (12 m/s² deceleration), restitution 0.2 above 1 m/s normal speed (none below), air drag 0.1 /s. Translation is a swept slab test each pass, so 30+ m/s impacts do not tunnel. `cellImpact` is emitted on any hit above 1 m/s.
- **Carry.** The target is eye + look·1.5 m, swept from the eye with the cell's bounding radius and pulled in ahead of obstacles. The minimum is 0.6 m, and a start already inside a solid counts as blocked. The cell follows a spring-damper a = ω²(target − x) − 2ζωv with f = 5 Hz (ω = 31.4 rad/s), ζ = 0.9 and |a| ≤ 150 m/s². It has no gravity while held and moves through the same swept collision, so it lags on acceleration, stops, jumps and landings and never penetrates. Orientation slerps toward an upright yaw (the player's yaw plus the nearest quarter turn taken at pickup) with rate 18 /s. A held cell has no reaction force on the player. It is released when line of sight from the eye to its centre breaks, when it stays more than 1 m from the target for over 0.25 s (after a 0.35 s pickup grace), or when the hand ray stops passing through the opening it is held through. Release keeps the cell's own velocity clamped to 6 m/s. Through a portal, the target is mapped through the opening the hand ray crosses. The held cell crosses on its own `transfer` event, and the player crossing flips which side it is held from, so no transfer is ever duplicated.
- **Pad.** A plate-supported cell rides at pad.y + h_y − padDepth, below the deck top. Picking it up lifts it by padDepth first, because the sweep ignores solids a body already overlaps.

Original contract:

Use a rigid 0.60 m cube. Sweep translation and bound rotation during each sweep. Rotate linear and angular velocity and orientation with Q. Gravity remains world down. Pick up only along a clear ray within 2.5 m. Hold at a swept target 1.4 m ahead with a damped constraint, limiting force so the cube cannot pull the player through geometry. Map the target through a connected opening when hand and cube occupy opposite sides. Transfer the cube on its own crossing event. Release on broken line of sight or link loss, keeping velocity. A held cube cannot activate a switch. Require stable support on the pad for 0.10 s, then emit a single state transition. Prevent a closing door from crushing a body.

## Cube dispenser

States, in order: `ready → destroying (0.55 s) → preparing (0.55 s) → dispensing (0.65 s) → releasing → cooldown (0.6 s) → ready`. These triggers start a sequence:

- the button: E within `button.reach` of the cap, a clear sight line, aimed within 0.35 m, taking priority over grab;
- the cell entering the water;
- the cell leaving the room bounds (all solids' extent) or falling below y −3.

Destroying applies only when a cell exists, and its body is removed at once. A held cell is released, and a pad loses power through the normal logic. At the end of preparing, a kinematic `phase:'tube'` cell appears in the clamp cradle at (−1, 7.91, 4.5), bottom at 7.61, with identity orientation, since the guide rails clear its faces by about 2 cm. Dispensing eases it straight down the tube axis to rest at centre y 3.35, just above the closed slats (y 3.027–3.043). It can't be grabbed or collided with in the tube. Releasing drives `hatch` from 0 to 1 over 0.15 s, holding with `blocked: true` while the player's collider is under the hatch footprint. At hatch ≥ 0.8 (a clear slat opening of about 0.72 m) the cell becomes a dynamic `phase:'free'` body falling under gravity, and the hatch keeps opening to 1. A cell inside the tube column (centre within the tube's x/z footprint, spanning its height) ignores the `dispenser.tube` solid until its top is below the tube base at y 3, so it never snags on the bottom face. Releasing ends once the cell's top clears the hatch, or 0.6 s after release. During cooldown the hatch closes. Presses outside READY are denied and never queued. A cell lost mid-sequence is removed at once, and READY then starts a new delivery. State timing counts whole ticks from entry.

Snapshot: `dispenser {state, elapsed, hatch, blocked}`. `cell` is null while no body exists, otherwise it carries `phase`. Events: `button {accepted}`, `dispenser {state}`, `dissolve {quaternion, reason: water|replace|lost}` (plus the legacy `lost` for water and lost), `release` (position = hatch centre) and `cellImpact {speed}`.

## Lifts

Opt-in: `createSimulation(level, { arrival: true })` (the game passes it; tests default off and
see `lifts.*.phase === 'idle'`). Geometry and timings live in `src/sim/lift.js` (`CAB`, `LIFT`),
cab placement in `level.lifts`.

- Arrival: the player spawns on the arrival cab floor 6 m under the deck. `arriving` lasts 4.45 s:
  a 3.2 s Hermite rise that reaches the stop at 0.35 m/s, a damped bounce, the doors start at
  3.65 s and are open after 0.8 s. Then `open`; the player is snapped onto the rest floor.
- Riding locks movement, jump, fire and use; look still works. The player is carried, not
  simulated: feet on the cab floor, velocity zero, no fall respawn.
- Exit: the exit cab waits `open` past the exit door. After the win, once the player is grounded
  and neither the player nor the cell is within 0.3 m of the doorway, it goes `closing` (0.9 s),
  holds 0.35 s, `departing` (3 s down), then `gone`; the sim freezes and the run ends. It never
  closes before the win, and never with the player in the doorway.
- A reset replays the arrival from t = 2.2 s (the last metre, the stop and the doors, about
  2.25 s), not the full ride: reset is the recovery button and a 4.45 s lock every time would punish it.
- Cab floor, walls, jambs, header, roof and door leaves are support/blocking solids that move with
  the cab. They are not portal hosts and not shot blockers: shots pass through the cab glass, so
  links open on A, B and C from inside the cab.
- Snapshot: `lifts: { arrival, exit }`, each `{ phase, t, doors, offset }` with phase one of
  `idle`, `arriving`, `open`, `closing`, `departing`, `gone`. Events: `lift` with `phase`,
  `sourceId` (lift id) and `position`, once per phase change.

## Beams, coatings and grates

Constants live in `src/sim/index.js` (`BEAM`, `PAINT`). Chamber 2 data is `src/level2.js`.

- **Beam.** Each emitter traces a ray every tick through solids (grates and glass let it pass), door leaves and a free cell. A beam that reaches a linked opening continues from the mapped point and direction, up to 5 segments. A segment ending within a receiver's radius lights it. Power needs the pad (if the room has one) and every receiver. The beam passes through the player.
- **Contact.** While a segment crosses the player's box, run speed is halved. Contact builds per tick and resets after 0.5 s clear. At 2 s the player respawns (`burned`, with the eye pose before death in `from`). A held cell is released first.
- **Paint.** Each tube emits `rate` blobs per second (at most 64 live; the oldest is reused). Blobs fall under G, cross linked openings like bodies, and pass grates. A blob that passed a grate vanishes on its next hit. Otherwise a blob landing on a floor top stamps an ellipse (0.3 m, stretched 0.06 m per m/s of horizontal speed) onto a 0.25 m grid. A cell already holding that coat is not repainted, so a stream only grows its patch. A new coat overwrites the old one. Walls, ceilings, the cell and the player are not painted.
- **Bounce coat.** Jump speed × 1.7 (apex 0.97 m → 2.8 m).
- **Speed coat.** Run cap × 2.2 (11 m/s), acceleration 40 m/s². Off the coat, speed above the cap bleeds at 12 m/s² while the player pushes along it; otherwise the normal 32 m/s² grip applies.
- **Grates.** Solid to the player and the cell; shots, portal corridors, beams and paint pass through.
- **Breach checks** (`tests/sim/breach.test.js`): the run solves start to exit; without speed paint the 6 m pit is fatal; a plain jump stays below the 2.2 m ledge; paint over the grate never sticks; no cell is painted twice; a resting cell blocks the beam; contact slows and kills at 2 s; two tubes and a beam cost under 1 ms per tick.

## Shot events

Every fire input emits exactly one `shot`: `{slot, sourceId:'player', origin, position, normal, result: placed|rejected|blocked, center?, replaced?}`. Position is the first opaque hit (`raycast` in placement.js; glass is opaque). A miss uses origin + 50·dir with normal null. A blocked shot (fired while holding) uses position = origin and normal null. The HUD events `fire` and `invalid` remain, carry `normal`, and `invalid.position` is the real hit point. A rejected shot never changes either slot. Event `sequence` numbers are unique and increasing, and each event appears in exactly one step's snapshot.

## Required regression checks

Use isolated fixtures before the decorated room. Repeat scripted input at 30, 60 and 144 render frames/s. Compare final tick positions within 2 mm and velocities within 0.002 m/s. Freeze gravity only for the transform fixtures.

| Fixture | Expected result |
| --- | --- |
| A at origin, axes +X,+Y,+Z. B at (5,2,0), axes −Z,+Y,+X. Input point (0.2,0.1,−0.3), velocity (1,2,−6) | Point (5.3,2.1,0.2), velocity (6,2,1), speed √41 before seam bias. Reverse mapping recovers both inputs within 10⁻⁶. |
| Floor entry axes +X,−Z,+Y. Wall exit axes +X,+Y,+Z. Input velocity (2,−8,−3) | Exit (−2,3,8), speed √77. A ceiling exit redirects inward normal speed downward. |
| Free fall from rest for 1 s, then independent 4 m drop into a floor opening | Fall 7.5 m, velocity −15 m/s after 1 s. The 4 m drop gives about 10.954 m/s at crossing. |
| Start 0.10 m in front at 36 m/s inward, one tick | Cross once, finish 0.201 m out including bias. A solid or unpaired face stops the body. |
| Reproducible input through a centered wall pair, then a grazing approach, edge shot, overlapping shot, and blocked destination | Clean passage only on valid fit. No clipping, duplicate crossing, lost link, or ejection through adjacent geometry. |
| Carry, release and send the cube independently. Replace a slot mid-straddle. Reset while falling. | One cube persists. No duplicated impulse, stuck constraint or stale trigger. Unsafe replacement fails. Reset returns the initial state. |
| Film a marked target through the opening at an oblique angle and cross slowly, then at speed | Target stays on the same sightline at crossing. No mirrored text, blank frame, camera jump, double flip or visible rear wall. |
