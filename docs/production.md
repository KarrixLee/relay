# Art, asset and animation requirements

## Material inventory

Start with the files in game/. The filenames below share a numeric prefix. Base color is sRGB. Treat normal and roughness maps as non-color data. Confirm normal handedness under a movable test light. Set world-scale UVs and mipmaps. Test at arm’s length and across the room before accepting a material. File checksums were checked on download. Visual suitability still needs testing.

| Patch source | Files | Intended use and review |
|---|---|---|
| Poly Haven Concrete Floor Painted | 0baseColor.jpg, 0normal.jpg, 0roughness.jpg | Service ledges and floor. Reject if marks imply a damaged room |
| Poly Haven Metal Plate 02 | 2baseColor.jpg, 2normal.jpg, 2roughness.jpg | Inset machinery and steel ribs. Keep dark material detail visible |
| Poly Haven Interior Tiles | 3baseColor.jpg, 3normal.jpg, 3roughness.jpg | Candidate pale panel finish. Check scale and gloss. Replace through Patch if it reads as bathroom tile |
| ambientCG Surface Imperfections 001 | 4normal.jpg | Optional subtle scuff layer on coated metal. Never use as a water normal without a visual test |
| Kenney Digital Audio | 1audio.ogg | Audition as a firing cue. Suitability unverified |

[Credits](../game/credits.txt) include the CC0 sources and Three.js license. Keep attribution with the shipping files. Do not paint or generate replacement textures while a suitable existing texture is available. Search Patch first for each gap. Inspect thumbnails, material maps, file size and license. Record rejected options and why before proposing custom texture work. Use licensed sources for additional content and retain provenance. The five user-supplied models have different embedded license statements. Keep the build local until redistribution rights are confirmed.

## Outstanding asset list

| Priority | Need | Search and acceptance |
|---|---|---|
| Essential | Large matte pale composite panels, dark modular grilles, anti-slip flooring | Search ceramic, painted metal, perforated metal, rubber. A valid shot surface must read consistently even in shade |
| Essential | Beveled carry cell, recessed pad, sliding door, guide rails | Search battery, industrial switch, bulkhead, piston. Separate moving parts, correct scale, pivots and simplified collision hulls |
| Essential | First-person emitter with visible slot state | Search industrial handheld tools and sci-fi instruments. Original silhouette, movable mechanism, unobstructed center, no logos |
| Essential | Portal rim, impact cue, crossing effect and held-object connection | Previous portal effect search returned no direct match. Review ring, energy, spark and beam assets before implementing effects. The portal interior is a live view |
| Essential | Clean water normal and dark trench lining | Search ripple and water in Patch. Limit distortion, preserve hazard edge and avoid recursive reflection passes |
| Essential | Fire A/B, rejected shot, open/close, transit, pickup/drop, pad, door motor, step and room tone | Search Patch audio by individual nouns. Audition before binding. Keep an event log and audio credits |
| Secondary | Cable trays, braces, ventilation, maintenance lights, inset fasteners | Use licensed modular pieces and instancing. Keep silhouettes away from the panel face and drop nonessential details first |

If no suitable model exists, separate that decision from texture sourcing. Use simple collision proxies in internal tests only. Report missing hero assets before visual approval. Do not start paid Blender work as part of asset search.

## Lighting review

Use a broad luminous overhead bay broken by ribs to cast directional shadows. Add soft bounced light to the decks, a cooler service recess, and local highlights at the pad and door. Keep contact shadows beneath the cell and around frames. Use bevels to catch highlights, small geometric gaps for panel joints, and believable thickness at exposed edges. Keep the room clean. No vines, collapsed ceiling, heavy rust or drifting rubble.

Lock exposure across normal and portal views. Prioritize readable highlights and distinct dark planes over bloom. Use restrained glow only around bright fixtures, portal rims and powered indicators. Check tone mapping under direct light and shade. Render the same scene lighting on both sides of the seam. Keep transparent water and portal compositing in separate passes. If a planar reflection is too expensive, use a localized environment reflection and state the compromise.

Capture six matching views at 16:9 and check framing at 4:3 and ultrawide. Review spawn, close grazing panel, active pair over trench, carried cell in shade and light, the seam mid-crossing, and the powered exit. Include a low-quality comparison. Confirm that lowering settings preserves shot eligibility, edge depth and switch feedback.

## Animation and sound event sheet

Proposed durations are tuning ranges for Relay. Confirm using in-engine recordings. All physical poses come from the simulation. Cosmetic motion uses elapsed time and may never delay collision or change the hit ray.

| Event | Motion and light | Sound and edge case |
|---|---|---|
| Aim and walk | Mild spring lag on the implement only. Foot motion follows distance traveled | Surface steps only when grounded. Silence on pause |
| Valid shot | Immediate muzzle cue, 80–140 ms recoil and recovery, slot-specific rim brightening over 150–250 ms. Full usable mask appears on link activation | Distinct pitched cues. Rapid replacement cancels stale effects |
| Invalid shot | Tiny impact and short broken-reticle pulse, no change to existing slots | Dry click once per shot. No full-screen flash |
| Passage | Continuous mapped view with a restrained edge pulse. Stabilize roll after a vertical transfer, respecting reduced motion | One spatial transit cue per body crossing. No oscillating trigger |
| Pick up and release | Lower tool over 100–180 ms. Align a flexible connection with the physical cell. End it on release | Grip and release cues distinct from landing. Drop inherits velocity |
| Cell landing | Contact shadow moves with the cell. Bound bounce and wait for stable support | Volume follows impact speed. Suppress repeated resting ticks |
| Plate | Depress about 4 cm in 120 ms. After stable contact, change cell, path and lock symbol together | Mechanical click and relay response. Reverse on removal |
| Exit | Interlock retracts, then two leaves slide into pockets in about 0.8 s with eased stops. Collider follows actual travel | Motor loop follows motion and stops on obstruction. Reopen safely |
| Reset and completion | Clear all prior loops, transient effects and held state. Completion reveals replay control | One confirmation cue. No lingering source after replay |

Audio starts only on user gesture. Provide mute and master volume. Use positional sound for the chamber and centered cues for the implement. The reference review was muted. Audition and mix separately before describing the audio as complete.
