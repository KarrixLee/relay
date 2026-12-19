# Relay sound list (ElevenLabs SFX)

Every sound is generated with ElevenLabs `eleven_text_to_sound_v3` on the "Relay voice" flow, 4 variations each. One-shots use the model's default length. Loops are `loop: true`, 10 s. The game layers and re-pitches these, so a few sounds cover several events (noted under "also"). Event hooks are in the sound inventory (`src/sim/index.js` `event(kind)` via `frame.events`).

Palette: a clean, warm sci-fi lab that decays stage by stage. Mechanism stingers are tonal, in D, so solving a puzzle also completes a phrase (see audio-reference.md §4).

## Player
| id | type | prompt | also |
|---|---|---|---|
| step | one | Single soft rubber boot step on a metal lab floor, close, dry | all footsteps (randomised pitch) |
| jump | one | Quick light push-off, boot scuff on metal floor, short cloth swish | coat jumps |
| land | one | Boot landing on a metal floor, solid low thud with a faint metal ring | heavy landings louder |
| heartbeat | loop | Slow deep heartbeat, muffled, close, steady | rate follows danger |
| death_burn | one | Electrical burn-out, crackle rising to a harsh buzz then a sudden old-television power-off whine | beam death |
| death_shot | one | Heavy electric zap impact followed by a body dropping onto a metal floor | robot and boss kills |
| death_water | one | Big splash into water, then muffled underwater bubbles fading | pit death |
| death_crushed | one | Massive concrete slab slamming down, deep crunch and debris | escape timeout |
| respawn | one | Digital reboot, soft rising synth sweep with a short scanline buzz, clean | |
| gel_splat | one | Wet thick gel splat on glass, close | drenched |

## Portal device
| id | type | prompt | also |
|---|---|---|---|
| portal_fire | one | Sci-fi energy projectile fired from a handheld device, bright soft zap with a short airy tail | |
| portal_open | one | Portal opening on a wall, soft electric whoosh blooming into a warm resonant tone in D | replace (pitched) |
| portal_link | one | Two gentle glassy chime tones rising a fifth, in D, clean sci-fi | |
| portal_hum | loop | Calm open energy portal hum, warm low drone with a faint airy shimmer, seamless | |
| portal_fail | one | Dull electric fizzle on a concrete wall, short and deflated | ion field fail |
| portal_blocked | one | Dry mechanical stutter click from a sci-fi device, refuses to fire | close refused |
| portal_close | one | Portal collapsing, quick reversed whoosh imploding to silence | |
| portal_through | one | Short airy whoosh with a soft pressure pop, passing through a doorway of energy | objects too |
| device_idle | loop | Small handheld sci-fi device idle, very soft whirring rings and faint electric hum, seamless | spin follows holding |

## Energy cell and dispenser
| id | type | prompt | also |
|---|---|---|---|
| cell_grab | one | Energy tether snapping onto a metal object, electric snap with a ring of static | robot pickup |
| cell_carry | loop | Crackling energy tether holding an object, gentle electric arcs and hum, seamless | |
| cell_drop | one | Energy field releasing an object, soft electric pop and fade | |
| cell_throw | one | Energy tether flinging an object, fast electric whoosh | |
| cell_impact | one | Heavy metal canister hitting a metal floor, solid clank with a small electric spark | robot impact |
| cell_dissolve | one | Object disintegrating into energy, crackling burn rising then a soft flash pop | |
| cell_short | one | Electric short circuit in water, crackling zap and hissing steam | |
| button_press | one | Chunky pedestal button pushed in, satisfying mechanical click-clunk | |
| button_reject | one | Short low error buzz, two quick pulses | |
| dispenser_load | one | Mechanical latches closing and a magazine loading inside a machine, clunks and whir | |
| dispenser_slide | one | Metal canister sliding down a glass tube, smooth rolling glassy rumble | |
| dispenser_release | one | Pneumatic hatch pop releasing an object, short hiss and sparks | |
| shutter | one | Metal roll shutter running quickly, rattling slats | |
| plate_press | one | Heavy floor plate sinking under weight, deep hydraulic clunk | plate release (reversed) |
| powered | one | Power-up stinger, rising electrical hum resolving into a warm major chord in D | exit powered |
| exit_door | one | Heavy sci-fi door mechanism, rotating lock clunk then doors sliding open with a hiss | |
| swing_arm | one | Large hydraulic arm swinging a heavy panel, smooth servo whine and hydraulic push | |
| launch_pad | one | Pneumatic launch pad firing, deep thump and a rising air whoosh | |
| launch_idle | loop | Low humming electromagnetic coil, soft pulsing, seamless | |
| won | one | Gentle completion chime, three ascending soft bell tones in D | |

## Lift
| id | type | prompt | also |
|---|---|---|---|
| lift_ride | loop | Elevator cab moving smoothly on rails, low motor drone and soft rail rumble, seamless | |
| lift_stop | one | Elevator cab stopping with a heavy clunk and a small springy bounce | |
| lift_hiss | one | Pneumatic steam release, short hiss | |
| lift_chime | one | Soft two-tone elevator chime, warm and polite | |
| lift_doors | one | Glass elevator doors sliding, smooth quiet whoosh | |

## Beam, gel and fields
| id | type | prompt | also |
|---|---|---|---|
| beam | loop | Continuous high-energy laser beam, tense buzzing hum with a bright edge, seamless | |
| beam_burn | loop | Laser burning a metal surface, sizzling and crackling sparks, seamless | portal flare |
| receiver_charge | one | Energy receiver charging up, rising tone locking into a clean sustained note in D | |
| zapped | loop | Electric shock crackling over a body, harsh arcs and buzz, seamless | robot shock |
| gel_pour | loop | Thick liquid paint streaming steadily from a pipe into a shallow pool, smooth continuous soft pour, gentle low bubbling, no splats, no drips, no rhythm, seamless | |
| gel_splash | one | Small thick gel droplet splat | |
| bounce | one | Springy bouncy gel launch, rubbery boing with a wet edge | |
| slide | loop | Fast sliding on slippery gel, smooth slick friction, seamless | |
| field_hum | loop | Electric energy curtain, crackling violet hum with flowing static, seamless | |
| field_pass | one | Passing through an electric field, sharp static ripple and zap | links erased |
| water | loop | Calm water in a concrete channel, gentle lapping, seamless | |

## Security units (Lockdown)
| id | type | prompt | also |
|---|---|---|---|
| robot_gyro | loop | Small two-wheeled robot balancing, gyroscope whine and tiny motor corrections, seamless | |
| robot_scan | loop | Robot head servo sweeping slowly, soft mechanical whir, seamless | |
| robot_spotted | one | Robot alert, sharp rising two-note beep | |
| robot_lock | one | Weapon charging up, rising electric whine for one second | |
| robot_fire | one | Electric bolt shot, sharp crackling zap | |
| robot_hit | one | Electric bolt hitting a person, shock jolt with a buzz | |
| robot_down | one | Small robot toppling over onto a metal floor, clattering crash and a power-down whine | |
| robot_panic | loop | Robot wheels spinning freely in the air, high motor whine, seamless | |
| sparks | one | Short burst of electrical sparks from a broken cable | ceiling faults, wreck |

## Reactor core (Overload)
| id | type | prompt | also |
|---|---|---|---|
| core_hum | loop | Huge reactor core humming, deep throbbing drone with slow rotating machinery, seamless | |
| core_wake | one | Massive machine powering up, deep rising hum and heavy mechanical clunks | |
| laser_charge | loop | Giant energy weapon charging, rising crackling whine with spark showers, seamless | |
| laser_lock | one | Targeting lock, hard digital beep | |
| laser_fire | one | Enormous energy beam firing, deep explosive blast into a roaring beam | |
| laser_beam | loop | Massive sweeping energy beam, roaring searing hum, seamless | scorch |
| strike_warn | one | Short urgent warning tone, three fast rising beeps | |
| strike | one | Energy column slamming down from the ceiling, electric thunderclap and sizzle | |
| core_open | one | Huge metal petals opening with hydraulic groans, then a clear resonant tone | |
| shield_open | one | Heavy armored shield plates on a reactor core sliding open, mechanical clunk, hydraulic hiss, then a rising electric hum as the core is exposed | |
| shield_close | one | Heavy armored shield plates slamming shut over a reactor core, fast hydraulic whoosh, a hard metal lock clang and a falling electric hum | |
| duct_rattle | one | Sheet metal air duct violently rattling and banging from something moving inside it, hollow metallic thumps getting closer |  |
| duct_burst | one | Metal vent grate blasted off an air duct, sharp bang, the grate clattering across a metal floor, a short burst of electric sparks |  |
| robot_roll | one | Small two-wheeled security robot rolling out of a metal duct onto a metal floor, motor whir, wheels rumbling, then a servo click as it stops |  |
| boss_servo | loop | Huge industrial machine turning on its mount, heavy servo motors whirring, deep hydraulic whine and grinding gears, steady, seamless | gain follows turn speed |
| core_shield | one | Object bouncing off an energy shield, ringing deflect clang | wrong route |
| core_hit | one | Massive impact on a reactor core, explosive crack and a distorted electronic shriek | |
| gantry | loop | Large rotating magnet rings, deep whooshing rotation and electric hum, seamless | |
| turbines | loop | Twin industrial turbines spinning, powerful airy roar, seamless | |
| wall_hit | one | Laser hitting a reinforced wall, heavy impact and cracking concrete | |
| wall_break | one | Concrete wall breaking apart, heavy crumbling and falling rubble | rubble |
| pillar_down | one | Machine pillar shorting out, loud electrical discharge and failing hum | |
| core_death | one | Gigantic reactor explosion, deep blast, long rumbling roar | |
| secondary_blast | one | Medium explosion with jetting sparks | |
| dome_shatter | one | Huge glass dome shattering, cascading glass crash and falling shards | debris glass |
| escape_alarm | loop | Industrial evacuation alarm, slow two-tone siren, seamless | |
| collapse | loop | Building collapsing, deep rumble with groaning metal and falling debris, seamless | |
| debris_land | one | Heavy concrete chunk landing, thud with dust and small debris | |

## Story moments and rooms
| id | type | prompt | also |
|---|---|---|---|
| crash | one | Huge crash impact shaking a metal structure, violent jolt and groaning metal | second hit |
| crash_alarm | loop | Emergency alarm in a dark elevator, pulsing low warning tone, seamless | |
| rumble | one | Distant deep rumble far below, short | |
| amb_lab | loop | Clean sci-fi lab room tone, steady air conditioning and soft fluorescent hum, seamless | Spillway |
| amb_hull | loop | Damaged spaceship interior, metal creaks and groans, faint air leak hiss, seamless | Breach |
| amb_security | loop | Tense security facility room tone, electrical hum and distant pulsing alarm, seamless | Lockdown |
| amb_reactor | loop | Huge damaged reactor hall, deep structural groans and low machine drone, seamless | Overload |
| light_buzz | one | Fluorescent tube flickering, electrical buzz and click | |
| servo_strain | one | Stuck robotic arm servo straining then giving out with a clunk | |

## Interface
| id | type | prompt | also |
|---|---|---|---|
| ui_click | one | Soft clean interface click | settings, menu |
| ui_notice | one | Gentle interface notification blip | captions, objective |
| ui_pause | one | Soft muffled interface tone, falling | |
| ui_complete | one | Short bright success stinger, warm synth tones in D | |
| ui_failed | one | Short low failure tone, descending | |
