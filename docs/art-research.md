# Chamber art and motion research

## What the sources establish

- **Surface legibility.** In [Bronwen Grimes’s GDC presentation, slides 68–69](https://cdn.cloudflare.steamstatic.com/apps/valve/2011/gdc_2011_grimes_nonstandard_textures.pdf#page=68), Valve describes a failed paint treatment. Even where physics still allowed a shot, hiding the underlying material left players unable to identify legal targets. The visual distinction must survive additional effects.
- **Lighting.** In [Valve’s Steam gallery](https://store.steampowered.com/app/620/Portal_2/), the blue gel sequence shows a bright floor crossed by shadows, a dark wall with fine seams, and a distant blue-lit service area. These are visual references for contrast. The gallery mixes environments and does not establish exact exposure, light intensity, shader settings, or dimensions.
- **Animation as feedback.** In [Valve’s commentary, Fizzler Intro](https://theportalwiki.com/wiki/Portal_2_developer_commentary), Bronwen Grimes explains that players missed a barrier’s function. The team used a flash on blocked shots and stronger motion as objects approached. Tejeev Kohli describes how an opening at eye level made the intended shot easier to discover.
- **Motion and collision.** In the same commentary, John Guthrie describes separate debugging paths for the player and physical objects in Trust Fling. A box could clear a ledge that a player hit. In [Chapter 4, Chamber 19](https://theportalwiki.com/wiki/Portal_2_Chapter_4_Test_Chamber_19), the walkthrough describes redirecting a cube already in flight. This is a useful stress case for moving a portal. The room is partly damaged, so use it for mechanics only.
- **Video references.** Valve’s [official media catalog](https://www.thinkwithportals.com/media_08.php) lists Panels, Aerial Faith Plate, and Thermal Discouragement Beam. The first is a [promotional short](https://www.thinkwithportals.com/blog.php?id=5163&p=1). The listing establishes topics only. No frame timings or motion curves were measured here.

## Proposed art checks for Relay

These are original review criteria. They do not describe measured Valve settings.

1. Use a clean, operating facility. Give playable panels broad, diffuse illumination. Put service mechanisms in recesses with enough edge light to see their depth. Reserve the strongest color for active gameplay. Avoid vegetation and ruin dressing.
2. Inspect the sourced concrete, tile and plate maps under the same neutral light first. Reject any with misleading seams or wear at player height. Search Patch for a closer material before making any texture. Never infer portal eligibility from sampled color. Drive it from the same panel data as placement.
3. Capture spawn, low grazing angle, portal close-up, through-portal view, and the exit with the door both open and closed. Repeat at low quality with bloom off. In grayscale, ask a fresh player to identify a legal and an illegal shot before firing. If they cannot, adjust value contrast and framing first.
4. Give a rejected shot a short local reaction while keeping the previous link intact. For a valid shot, align the rim, view, and collision opening. Move the door and its collider from one progress value. Stop or reverse safely on obstruction. Synchronize the latch sound to the mechanical stop.
5. Record a cube crossing a portal and a player crossing the same pair. Step through the last frame before each crossing and the first frame after. Check for double images, light leaks, missing silhouettes, an incorrect exit direction, and jumps in camera exposure. Verify landing clearance separately for both shapes.
