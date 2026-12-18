# Breach lab kit: asset credits

Files in `game/assets/relay/breach/lab/`, used by `src/chamber/labKit.js` (the hydroponics lab's
ferns and the moss creeping out of it). All CC0 1.0, fetched with `pch assets add`.

Credit lines, verbatim from `pch assets view`:

- "Fern 02" by Rob Tuytel and Rico Cilliers (Poly Haven, https://polyhaven.com/a/fern_02), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: packed the 1K glTF into one GLB, pivot moved to the bottom centre, credit added to the file, alpha maps restored, simplified LODs added.
- "Moss 002" by ambientCG (ambientCG, https://ambientcg.com/a/Moss002), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K JPEG maps selected from the zip, credit added to each file.

Further change for Relay: moss002_baseColor.jpg was re-encoded at JPEG quality 62 with `sips`.
Only the two lighter fern clumps of the four in the GLB are drawn (instanced).

| File | Use | Size |
| --- | --- | --- |
| fern_02.glb | ferns on the grow racks and one spilled tray (2 instanced clumps) | 1.9 MB |
| moss002_baseColor.jpg (1K) | moss in the trays and on the hall deck by the cracked glass | 512 KB |
| moss002_normal.jpg (1K) | | 930 KB |
| **Total** | | **3.3 MB** |

Everything else in the kit (panels, plates, coffers, glass walls, furniture, the sealed door) is
generated geometry on the chamber's existing material maps; no collision boxes are added: the
kit is render-only over the level's own solids in `src/level2.js`.
