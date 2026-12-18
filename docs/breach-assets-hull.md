# Breach hull: asset credits

Files in `game/assets/relay/breach/hull/`, used by `src/chamber/hull.js`. All CC0 1.0, fetched with `pch assets add`.

Credit lines, verbatim from `pch assets view`:

- "Metal Plates 001" by ambientCG (ambientCG, https://ambientcg.com/a/MetalPlates001), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K JPEG maps selected from the zip, credit added to each file.
- "Metal Plates 013" by ambientCG (ambientCG, https://ambientcg.com/a/MetalPlates013), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K JPEG maps selected from the zip, credit added to each file.
- "Foil 002" by ambientCG (ambientCG, https://ambientcg.com/a/Foil002), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K JPEG maps selected from the zip, credit added to each file.
- "Painted Metal 016" by ambientCG (ambientCG, https://ambientcg.com/a/PaintedMetal016), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: 1K JPEG maps selected from the zip, credit added to each file.

Further change for Relay: the maps marked 512 below were downscaled from 1K with `sips`.

| File | Use | Size |
| --- | --- | --- |
| metalplates001_baseColor.jpg (1K) | riveted hull plating, panels, petals, debris plates | 537 KB |
| metalplates001_normal.jpg (1K) | | 995 KB |
| metalplates001_roughness.jpg (1K) | | 475 KB |
| metalplates001_metalness.jpg (1K) | | 442 KB |
| metalplates013_baseColor.jpg (512) | heat staining and soot streaks (shader) | 99 KB |
| foil002_baseColor.jpg (512) | gold multi-layer insulation in the hull cavity | 15 KB |
| foil002_normal.jpg (512) | | 179 KB |
| foil002_roughness.jpg (512) | | 36 KB |
| paintedmetal016_baseColor.jpg (512) | hazard edging at the pit rims | 161 KB |
| paintedmetal016_normal.jpg (512) | | 130 KB |
| paintedmetal016_roughness.jpg (512) | | 149 KB |
| **Total** | | **3.2 MB** |

The frame and deck finishes reuse the chamber's existing Metal Plates 004 and Diamond Plate 008 A maps (see docs/asset-ledger.md), so they download nothing new.
