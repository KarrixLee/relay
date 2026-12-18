# Lockdown (chamber 3): asset credits

No sourced model of its own. The security robots (`src/chamber/sentry.js`) are original procedural
geometry: a gyro-balanced two-wheeled unit (tyres with lugs, dished rims, gyro drum, fork plates),
a plated hull with a hazard-striped skirt, side bumpers, a vent grille and a battery pack, and a
turning head with a visor band, a slit scanner and copper coil emitters. Their hull uses the
existing metal plate maps (`docs/asset-ledger.md`); every other robot material is a plain PBR
colour. The sight cone, sight line and bolt are original shaders and geometry.

The earlier wall/ceiling security cameras (Poly Haven "Security Camera 01", CC0) are gone, along
with their GLB and credit line.

Everything else in chamber 3 (the torn ceiling, fallen slab, crates, collapsed balcony floor,
girder, cables, soot, plaques, the ion fields and their curtain shader) is generated geometry
and shaders on the existing material maps (`docs/asset-ledger.md`) and the lab kit
(`docs/breach-assets-lab.md`).
