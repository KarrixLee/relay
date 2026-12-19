![Relay: a portal gun aimed at a glowing teal portal, with the reactor core staring out of it](docs/cover.jpg)

# Relay

A first-person portal puzzle game that runs in your browser. Link two walls, walk through, and work your way down a space lab whose AI would rather you didn't.

Relay is an unofficial fan project, made with love for Valve's Portal and Portal 2.

## The chambers

1. **Spillway.** Learn the portals, fetch the energy cell and power the exit.
2. **Breach.** The hull is torn open. Bend a beam through portals and paint a way across the gap.
3. **Lockdown.** Security robots, ion fields that wipe your portals, and one way to the lift.
4. **Overload.** The reactor core has had enough of you. Throw cells through portals to bring it down.

## Controls

| | Keyboard and mouse | Controller |
|---|---|---|
| Teal portal | Left click | Right trigger |
| Amber portal | Right click | Left trigger |
| Move and look | WASD and mouse | Left and right stick |
| Jump | Space | Bottom button |
| Grab or drop | E | Left button |
| Close portals | C | Right button |
| Pause | Esc | Start |
| Restart the chamber | R | Pause, then Restart |

Controllers rumble, with a different side for each portal colour. Look speed, vibration and graphics are in Settings.

## Run it yourself

You need [Node.js](https://nodejs.org) and Python 3 (any simple web server works in its place).

```sh
npm install
npm run build
python3 -m http.server 8000 --directory game
```

Then open http://localhost:8000. Run the tests with `npm test`.

## How it's made

- Drawn with [three.js](https://threejs.org) and bundled with esbuild. There is no game engine.
- `src/sim/` holds the rules and physics, with no drawing in it, so the tests can play the game without a screen.
- `src/views/` draws the portals, `src/chamber/` builds the rooms and `src/fx/` adds the effects. `src/audio/` plays the voice, music and sound.
- `relay.js` ties them together, and `game/` is the folder that ships.
- `docs/` has the research and production notes.

## Credits

**Valve.** Relay stands on Valve's ideas: linked portals, test chambers, the portal gun, the cube and its button, gels, lifts and launch plates. What we know about making a game like this came from studying Portal 2, its developer commentary and Valve's public Source SDK 2013. Portal, Portal 2 and Aperture Science belong to Valve Corporation, which did not make, sponsor or endorse Relay.

**Models after Portal 2**, shared on Sketchfab:

| Model | By | Licence |
|---|---|---|
| [HD Portal Gun](https://sketchfab.com/3d-models/hd-portal-gun-0dca649f7ffc4e4f9cd1d9d239e7c42d) | [Sam54123](https://sketchfab.com/Sam54123) | CC BY 4.0 |
| [Weighted Storage Cube](https://sketchfab.com/3d-models/weighted-storage-cube-portal-2-52414e8b5c854076a305f52173372c0e) | [Kostr](https://sketchfab.com/Biciboy2014) | CC BY 4.0 |
| [Door](https://sketchfab.com/3d-models/door-from-portal-2-original-e0fa18a874dc4a5bbc391f9bf876d2f5) | [7093](https://sketchfab.com/DavidAnd3D) | Sketchfab Standard |
| [Elevator](https://sketchfab.com/3d-models/elevator-from-portal-2-original-322c3ba1df8c4ce0b4e89482ca91fae6) | [David & 3D](https://sketchfab.com/DavidAnd3D) | CC BY-NC 4.0 |
| [Arm Interior 192](https://sketchfab.com/3d-models/arm-interior-192-from-portal-2-original-7a60dcf3b6e247349a18a42899c06a3e) | [David & 3D](https://sketchfab.com/DavidAnd3D) | CC BY-NC 4.0 |
| [Panel](https://sketchfab.com/3d-models/panel-from-portal-2-original-6d55a26cbfd7438a8fa2f2dae62cd857) | [David & 3D](https://sketchfab.com/DavidAnd3D) | CC BY-NC 4.0 |

**Voice, music and sound effects** are AI-generated with [ElevenLabs](https://elevenlabs.io).

**Textures, sky and other sources** are from ambientCG, Poly Haven, OpenGameArt, NASA and Kenney. Each one is listed in [game/CREDITS.md](game/CREDITS.md), which you can also read inside the game.

## Licence

Relay's own code is under the [MIT licence](LICENSE). That covers the code only. The models, textures, pictures and audio keep their own licences, listed in [game/CREDITS.md](game/CREDITS.md), and nothing here gives you rights to Valve's designs or names.
