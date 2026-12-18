# Lockdown (chamber 3): asset credits

One sourced model, in `game/assets/relay/lockdown/`, used by `src/chamber/sentry.js` for the
security units' camera housing. CC0 1.0, fetched with `pch assets add` (Poly Haven via Patch).

Credit line, verbatim from `pch`:

- "Security Camera 01" by Alexander Otterbeck and Yann Kervran (Poly Haven, https://polyhaven.com/a/security_camera_01), licensed CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/). Changed by Patch: packed the 1K glTF into one GLB, pivot moved to the bottom centre, credit added to the file, alpha maps restored, simplified LODs added.

Further change for Relay (at load, the file is untouched): the triangles of the original wall
bracket (centred below y 0.105 in the file) are dropped, the housing is centred on the gimbal
pivot, turned to face -z and scaled 2.4x. The gimbal (mount plate, arm or ceiling stem, yaw drum,
pitch yoke), the coil emitter prongs, the amber/red scanner slit, the sight cone, the sight line
and the bolt are original geometry and shaders, not from any asset.

| File | Use | Size |
| --- | --- | --- |
| security_camera_01.glb | security unit housing (3 units; a plain block past 16 m) | 2.9 MB |

Everything else in chamber 3 (the torn ceiling, fallen slab, crates, collapsed balcony floor,
girder, cables, soot, plaques, ion field) is generated geometry on the existing material maps
(`docs/asset-ledger.md`) and the lab kit (`docs/breach-assets-lab.md`).
