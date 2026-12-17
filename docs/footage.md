# Visual evidence log

The sources serve different purposes. Use the retail walkthrough to check the first-person experience, the E3 material for examples of readable interactions, and the animated short for mechanical design. All media stayed outside the game. The research was visual, with sound muted. No audio timing, physics constants or texture files were inferred from it.

## Valve video gallery

I inspected frames sampled across four videos in [Valve’s Steam gallery](https://store.steampowered.com/app/620/Portal_2/). These are approximate regions in the Steam edits. Some seeks buffered, so use the action descriptions to locate the shots. These samples cannot establish frame-accurate animation curves.

| Video | What is visible | Use in this project |
|---|---|---|
| E3 Demo – Faith Plates, middle third | The first-person view looks across a dark space, up toward overhead structures, then down toward a cube and a landing target. Pale platform markings stand out. | Review a launch from the player’s view. The destination should stay discernible against the background. |
| E3 Demo – Thermal Discouragement Beams, middle and final thirds | A cube occupies the center foreground, the beam changes path near it, and a lit connection terminates in a status symbol. An active route has a different color and symbol. | Give the switch a visible mechanical state plus a distinct symbol at the door. Preserve the view around a carried object. |
| E3 Demo – Excursion Funnels, middle and final thirds | A blue field crosses dark machinery. A bright pool of daylight, raised mesh walkways, and a distant lit route remain distinct. | Check the depth of service spaces and make sure effects leave the far target readable. Exclude vegetation and ruins from the clean room. |
| Panels short, middle third | An explanatory cutaway shows actuators behind flat panels. Later shots show jointed supports under floor sections. | Give moving surfaces plausible pivots, travel clearance, and visible supports. The short is stylized. Do not derive in-game timing from it. |

## Retail walkthrough

I reviewed sampled playback from [giedmich’s single-player recording](https://www.youtube.com/watch?v=aph3szQ2bCQ). The first pass took 16 observations per interval, roughly 2.5 seconds apart. These sections include damaged spaces. Use their gameplay evidence independently of room condition.

- [29:11–29:49](https://www.youtube.com/watch?v=aph3szQ2bCQ&t=1751s) – a held cube takes up the lower center of the view. Two colored routes, a red pad, a moving platform over reflective liquid, an exit, and a lift appear in sequence. The lift’s diffused side panels contrast with exposed structural ribs. The loading transition at the end is outside our scope.
- [34:12–34:50](https://www.youtube.com/watch?v=aph3szQ2bCQ&t=2052s) – strongly directional shadows cross a walkway. An illuminated sloped face reads clearly against dark wall modules. A cube is picked up, seen close to a portal, and carried toward a pad. Look at the change in scale as it comes close to the camera.
- [40:52–41:30](https://www.youtube.com/watch?v=aph3szQ2bCQ&t=2452s) – the player carries a lens cube across a luminous platform, aligns it with a beam, then carries another cube through light and shadow. Ringed indicators and thin light strips remain readable against the darker surfaces. No need to build a laser mechanic to test carried-object visibility.

### Close inspection

I returned to three short sequences at normal playback, sampling 16 frames each at approximately 0.32-second intervals.

- [29:19–29:24](https://www.youtube.com/watch?v=aph3szQ2bCQ&t=1759s) – while the player turns toward the pad, the held cube stays ahead of the view. Its faces become much brighter under the overhead light. By approximately 29:23 the pad supports the cube and both the cube rings and the linked dots have changed color. This supports one shared activation event and world-space lighting on the carried prop.
- [34:43–34:48](https://www.youtube.com/watch?v=aph3szQ2bCQ&t=2083s) – the player looks into the shaft, turns to the cube, takes it, then descends with it. Around 34:47 the floor opening grows rapidly in view and the scenery changes orientation while the cube stays ahead. Check the carry constraint during a fast crossing. The sampling interval cannot resolve single-frame clipping.
- [41:19–41:24](https://www.youtube.com/watch?v=aph3szQ2bCQ&t=2479s) – the lens cube remains at the receiver as the view turns away. The implement lowers during the next pickup and a bright connection appears. This distinguishes release from carrying even without a text prompt.
