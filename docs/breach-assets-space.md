# Breach · space beyond the hull: assets

Owner: space (`src/chamber/space.js`, `tests/chamber/space.test.js`). Everything is outside the hull box x ±10.5, y −3…10.5, z −20.5…12.5 (the test checks every vertex, every wreckage piece across its tumble, and every vapour grain).

Patch (`pch assets search`) had no space skybox, nebula or planet map: its `space`, `stars`, `galaxy` and `milky way` HDRIs are all Earth night skies with a horizon. The sky and planet came from the web instead, CC0 or public domain only. The wreckage and hull reuse kits and a material that were already in the repo through Patch.

## New files · `game/assets/relay/breach/space/` (2.8 MB)

| File | Size | Use | Source |
|---|---|---|---|
| `nebula_px/nx/py/ny/pz/nz.jpg` | 0.67 MB (6 × 1024², JPEG q3) | Sky cubemap: blue nebula with a faint starfield, squared and dimmed in the sky shader | "Space Skyboxes" by StumpyStrust, `blue/bkg1_*` set (right, left, top, bot, front, back → px, nx, py, ny, pz, nz) |
| `planet_day.jpg` | 1.99 MB (4096 × 2048) | Planet surface with clouds | NASA Visible Earth "Blue Marble" (land, ocean, sea ice and clouds), via Wikimedia Commons |
| `planet_night.jpg` | 0.15 MB (2048 × 1024) | City lights on the night side (red channel as the mask) | NASA Earth Observatory "Earth at Night" (Suomi NPP, 2012), via Wikimedia Commons |

Credit lines:

- "Space Skyboxes" by StumpyStrust (OpenGameArt, https://opengameart.org/content/space-skyboxes-0), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed: the "blue" set's faces downscaled from 2048 to 1024 and saved as JPEG.
- "Land ocean ice cloud hires" (Blue Marble) by NASA Goddard Space Flight Center / NASA Visible Earth (https://commons.wikimedia.org/wiki/File:Land_ocean_ice_cloud_hires.jpg), public domain (NASA). Changed: downscaled from 8192 to 4096 wide.
- "The earth at night" by NASA Earth Observatory, Suomi NPP data, 2012 (https://commons.wikimedia.org/wiki/File:The_earth_at_night.jpg), public domain (NASA). Changed: downscaled from 13500 to 2048 wide.

NASA imagery is not under copyright in the United States (NASA media guidelines). It is not CC0 by name, so it is listed separately here for the credits merge. Neither image carries a NASA logo, insignia or endorsement.

## Reused, already in the repo (no new bytes, counted for download)

| File | Size | Use |
|---|---|---|
| `models/modularPipes/modularPipes.glb`, node `pipe_200cm_metal` | 2.1 MB | Tumbling pipe sections (Poly Haven "Modular Pipes", Kuutti Siitonen, CC0) |
| `models/modularAirductRectangular01/…glb`, nodes `single_01`, `bend_01` | 2.6 MB | Tumbling torn-out duct (Poly Haven "Modular Airduct Rectangular 01", James Ray Cock, CC0) |
| `materials/metalPlates004/` base colour, normal, roughness | 1.2 MB | Exterior hull, keel truss, station module, torn plate (ambientCG "Metal Plates 004", CC0) |

Their credit lines are already in `game/credits.txt` and `docs/asset-ledger.md`.

Download for this module: 2.8 MB of its own, plus 5.9 MB of the shared kits and plate maps (cached when another module already loaded them). 8.7 MB in all.

## Rejected

- Kenney "Skyboxes Space" (CC0): flat purple cartoon gradients.
- Westbeam "Space skyboxes 1" (CC0): very dark; the nebula barely reads through a 3 m hole.
- StumpyStrust red and light-blue sets: the red read as fire, and the light-blue as an underwater caustic.
- Polyfork satellites, wreck hulls and asteroids (CC-BY 4.0): low-poly vertex-colour toys next to the chamber's PBR kits.
- Solar System Scope Earth maps (CC-BY 4.0): the host refused downloads, and NASA's originals are public domain anyway.
- NASA Deep Star Maps: 34 MB at 4K, which is over budget.
