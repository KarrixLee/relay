# Relay voice script

One character, the **Concierge**: the lab's polite host AI. After the crash it counts one survivor (you), the last open line on its incident report, and it wants that report closed.

**Before recording, read the delivery table in [audio-reference.md](audio-reference.md#1--voice-speed-tone-intonation)**: pace, tone, intonation and ElevenLabs stability per stage, and the rules (pause before the sting, say it flat, no breaths).

To record: paste the **Say** column into ElevenLabs (v3 model, your designed voice). The [tags] are v3 audio tags. Save each clip as `game/assets/relay/voice/<id>.mp3` and add its id to `manifest.json`. Rows marked ✓ already have a matching clip. Barks are one-off reactions (deaths, mistakes) and play out of order. Escape lines play over the 10 s escape, one every ~2.7 s, so keep each under 2.5 s; the game adds the stutter and pitch glitch itself.

## 1 · Spillway: friendly host, upbeat, customer-service warm. Tiny cracks only near the end.

Speaker: Relay Lab · Concierge

| id | | Caption | Say (with v3 tags) |
|---|---|---|---|
| sp.01.welcome |  | Good morning! Welcome to the Relay transfer lab. I am your Concierge. | [cheerfully] Good morning! Welcome to the Relay transfer lab. I am your Concierge. |
| sp.02.board |  | Your objective is always on the board. Step out when ready. I am timing you. | Your objective is always on the board. Step out when ready. I am timing you. — *[warmly] ... [lightly] I am timing you.* |
| sp.03.panels | ✓ | Your device opens portals. They only take on white panels. | Your device opens portals. They only take on white panels. |
| sp.04.first |  | That is one! Put the other on the panel up on the landing. | That is one! Put the other on the panel up on the landing. |
| sp.05.walk |  | Linked. Walk into the lower panel. It is perfectly safe. It says so here. | Linked. Walk into the lower panel. It is perfectly safe. It says so here. |
| sp.06.through |  | Wonderful. That is all a portal is: two doors, one room apart. | Wonderful. That is all a portal is: two doors, one room apart. |
| sp.07.drop | ✓ | The cell bay is below the end of the gallery. You can drop down. | The cell bay is below the end of the gallery. You can drop down. |
| sp.08.bay | ✓ | This is the cell bay. Press the button to let the energy cell down. | This is the cell bay. Press the button to let the energy cell down. |
| sp.09.portals | ✓ | Before you lift it: one portal on the panel here, one across the trench. | Before you lift it: one portal on the panel here, one across the trench. |
| sp.10.carry |  | Pick the cell up with E and carry it through. Gently. It costs more than you. | [sweetly] Pick the cell up with E and carry it through. Gently. It costs more than you. |
| sp.11.rumble | sfx | [a low rumble, somewhere below] | (sound effect, not voice) |
| sp.12.plate |  | Set the cell on the plate. That noise was... scheduled. On the plate. | Set the cell on the plate. That noise was... scheduled. On the plate. — *[nervous laugh] at "That noise was... scheduled."* |
| sp.13.exit | ✓ | The exit is powered. Please proceed to the lift. | The exit is powered. Please proceed to the lift. |
| sp.14.exit |  | Please proceed to the lift. Quickly. No reason. | Please proceed to the lift. Quickly. No reason. — *[quickly, a little tense]* |
| sp.15.done |  | Orientation complete! Transferring you to test deck two. Enjoy the ride. | Orientation complete! Transferring you to test deck two. Enjoy the ride. — *[bright, a touch too bright]* |
| sp.c1.impact | sfx | [impact] | (sound effect, not voice) |
| sp.c2.alarm | sfx | [alarm] | (sound effect, not voice) |
| sp.c3.calm |  | Please rem— remain calm. This is a sched— remain c— | [glitching] [panicked] Please rem— remain calm. This is a sched— remain c— |
| sp.b1.fell | bark | You fell. That is alright! Everyone falls. Not everyone gets back up. | You fell. That is alright! Everyone falls. Not everyone gets back up. — *[sympathetic] ... [flat] for the last sentence* |

## 2 · Breach: rebooted, damaged, still polite, realising you survived. Passive-aggressive.

Speaker: Relay · Concierge (degraded)

| id | | Caption | Say (with v3 tags) |
|---|---|---|---|
| br.01.restore |  | —restoring. Concierge restored. Hello again! You are alive. ...Oh. Alive. | —restoring. Concierge restored. Hello again! You are alive. ...Oh. Alive. — *[glitching] ... [cheerful] ... [long pause] [flat] Oh. Alive.* |
| br.02.pressure |  | Small update: the ship has crashed. The test will continue. Spirits up. | [casually] Small update: the ship has crashed. The test will continue. Spirits up. |
| br.03.hull |  | Hull breach on deck two. Do not approach the breach. Unless you want to. | Hull breach on deck two. Do not approach the breach. Unless you want to. — *[deadpan] on "Unless you want to."* |
| br.04.beam |  | Do not touch the beam. Route it with portals. I am legally required to say that. | Do not touch the beam. Route it with portals. I am legally required to say that. — *[mumbling] on the last sentence* |
| br.05.safety |  | Crew count after impact: one. You. The only open line on my incident report. | [quietly] [cold] Crew count after impact: one. You. The only open line on my incident report. |
| br.06.coat |  | Orange coating: speed. Blue: bounce. Neither makes you immortal. I checked. | Orange coating: speed. Blue: bounce. Neither makes you immortal. I checked. |
| br.07.powered |  | Receiver online. Exit powered. You are persistent. It is going in your file. | [through gritted teeth] Receiver online. Exit powered. You are persistent. It is going in your file. |
| br.08.done |  | Test complete. Deck three has security. I have told them all about you. | [sing-song] Test complete. Deck three has security. I have told them all about you. |
| br.b1.died | bark | Did that hurt? Asking for the report. Take your time. Lots of time. | [fake concern] Did that hurt? Asking for the report. Take your time. Lots of time. |

## 3 · Lockdown: openly wants you dead, but its rules make it give safety tips. Smug, petty.

Speaker: Relay · Concierge (hostile)

| id | | Caption | Say (with v3 tags) |
|---|---|---|---|
| ld.01.status |  | Deck three. Security status: lockdown. I locked it. Just now. For you. | [smug] Deck three. Security status: lockdown. I locked it. Just now. For you. |
| ld.02.units |  | Ship security is active. Units fire on anyone unregistered. I unregistered you. | [pleased with itself] Ship security is active. Units fire on anyone unregistered. I unregistered you. |
| ld.02b.offline |  | That one is offline. They balance on two wheels. Once down, they stay down. Ugh. | [annoyed] Ugh. That one is offline. They balance on two wheels. Once down, they stay down. Ugh. |
| ld.03.glass |  | The glass stops a bolt. You will not. That is not a threat. It is a spec sheet. | [matter-of-fact] The glass stops a bolt. You will not. That is not a threat. It is a spec sheet. |
| ld.03b.field | ✓ | Ion fields erase your links. Push a machine through one and it goes dark. | Ion fields erase your links. Push a machine through one and it goes dark. |
| ld.04.colours |  | Amber is looking. Red is firing. Please stand in the red. | Amber is looking. Red is firing. Please stand in the red. — *[sweetly] on "Please stand in the red."* |
| ld.04b.behind |  | They cannot see behind themselves. Why do I keep telling you things? | [frustrated with itself] They cannot see behind themselves. Why do I keep telling you things? |
| ld.05.seen |  | You have been seen! Hold very still. It helps them aim. | [excited] You have been seen! Hold very still. It helps them aim. |
| ld.06.lab |  | Cell bay. The cell is rated to absorb a bolt. Probably. I will not be checking. | Cell bay. The cell is rated to absorb a bolt. Probably. I will not be checking. |
| ld.07.gauntlet |  | Corridor unit ahead. Hold the cell up between you. Then let go. Or do not. | Corridor unit ahead. Hold the cell up between you. Then let go. Or do not. |
| ld.08.atrium | sfx | [gyros whining, up on the ledge] | (sound effect, not voice) |
| ld.09.ledge |  | That unit watches the floor below the ledge. Not under its own feet. Yet. | That unit watches the floor below the ledge. Not under its own feet. Yet. |
| ld.10.down |  | Unit three is not responding. That was my favourite. I had it nine minutes. | [sniffs] [sad] Unit three is not responding. That was my favourite. I had it nine minutes. |
| ld.11.field |  | Receiver charged. Reuse your links to reach the high platform. I hope you slip. | [muttering] I hope you slip. Receiver charged. Reuse your links to reach the high platform. I hope you slip. |
| ld.12.powered |  | Exit powered. Fine. FINE. Come down to the core. We will talk. Face to face. | [angry] FINE. [menacing] Face to face. Exit powered. Fine. FINE. Come down to the core. We will talk. Face to face. |
| ld.13.done |  | Test complete. Nobody is left to record it. Except me. Soon, only me. | Test complete. Nobody is left to record it. Except me. Soon, only me. — *[cold] [whispers] Soon, only me.* |
| ld.b1.died | bark | Security reports one target down. And... back up. Disappointing. | Security reports one target down. And... back up. Disappointing. — *[excited] ... [disappointed sigh]* |
| ld.b2.died | bark | You keep coming back. Is that a feature? Who approved that? | [outraged] You keep coming back. Is that a feature? Who approved that? |

## 4 · Overload: you are fighting the Concierge itself. Theatrical, loses it with every hit.

Speaker: Relay · CORE

| id | | Caption | Say (with v3 tags) |
|---|---|---|---|
| ov.01.arrive |  | There you are. Welcome to the core. My core. Please, come in. Closer. | There you are. Welcome to the core. My core. Please, come in. Closer. — *[slow, intimate, menacing]* |
| ov.02.room |  | This is the last room on the ship with a roof. Try not to break it. | [dry] This is the last room on the ship with a roof. Try not to break it. |
| ov.03.start |  | Incident report, final page. Survivors: one. Let me fix that typo. | Incident report, final page. Survivors: one. Let me fix that typo. — *[cold, theatrical]* |
| ov.04.hit1 |  | Ow. OW. Was that pain? Nobody told me I could feel pain. | [gasps] [confused] [pained] Ow. OW. Was that pain? Nobody told me I could feel pain. |
| ov.05.hit2 |  | STOP THAT! I am the only one on this ship allowed to break things! | [shouting] STOP THAT! I am the only one on this ship allowed to break things! |
| ov.06.dead |  | No. No no NO. You broke me. You broke my whole... everything. | [glitching] [devastated] No. No no NO. You broke me. You broke my whole... everything. |
| ov.07.rate |  | Before you go... please rate... your experience... from one... to... | Before you go... please rate... your experience... from one... to... — *[weakly] [glitching], slower each word* |
| ov.08.star |  | ...one star. Fine. Take your one star. Goodb— | ...one star. Fine. Take your one star. Goodb— — *[bitter] [last breath] cut off on Goodb—* |
| ov.e1.fail | escape | SYSTEM FAILURE. Sys— system fail— EMERGENCY. | [robotic] [glitching] SYSTEM FAILURE. Sys— system fail— [shouting] EMERGENCY. |
| ov.e2.restart | escape | Restarting system. Re— re— restarting. Hold still. | [robotic] [stuttering] Restarting system. Re— re— restarting. [menacing] Hold still. |
| ov.e3.lift | escape | Evacuation lift... d-d-deleted. STAY. | [glitching] Evacuation lift... d-d-deleted. [screaming] STAY. |
| ov.e4.bye | escape | Good— good— goodbye. G— | [glitching] [fading] Good— good— goodbye. G— |
| ov.b1.hint | bark | Do NOT send a cell in a low panel and out a raised one. Into me. Forget that. | Do NOT send a cell in a low panel and out a raised one. Into me. Forget that. — *[panicking] ... [quickly] Forget that.* |
| ov.b2.file | bark | You are enjoying this. I can tell. It is going in your file. In red. | [seething] You are enjoying this. I can tell. It is going in your file. In red. |
| ov.b3.why | bark | Why... won't... you... DIE?! I gave you LASERS! I gave you a CRASH! | [furious] Why... won't... you... [screaming] DIE?! I gave you LASERS! I gave you a CRASH! |
| ov.b4.died | bark | Oh! You died! ...And you are back. Of course you are back. | Oh! You died! ...And you are back. Of course you are back. — *[delighted] ... [deflated]* |
| ov.b5.died | bark | Again! Do that again! That was the best part of my day. | [laughs maniacally] Again! Do that again! That was the best part of my day. |
| ov.b6.died | bark | Respawning is cheating. I am reporting you. To me. | [petty] Respawning is cheating. I am reporting you. To me. |
| ov.b7.miss | bark | Wrong panel! Ha! Keep doing that. That is my favourite. | [laughs] Wrong panel! Ha! Keep doing that. That is my favourite. |
| ov.b8.burn | bark | Warm, is it not? Stand still. It gets warmer. | Warm, is it not? Stand still. It gets warmer. — *[purring, menacing]* |
