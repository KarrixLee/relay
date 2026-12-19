# Relay voice script

One character, the **Concierge**: the lab's polite host AI. After the crash it counts one survivor (you), the last open line on its incident report, and it wants that report closed.

**Before recording, read the delivery table in [audio-reference.md](audio-reference.md#1--voice-speed-tone-intonation)**: pace, tone, intonation and ElevenLabs stability per stage, and the rules (pause before the sting, say it flat, no breaths).

To record: send the **Say** column to ElevenLabs (eleven_v4 model, the Concierge voice), one line per generation. The [tags] are v4 audio tags: they colour how a line is spoken and are never read out, and the spoken words match the Caption exactly. A tag holds until the next one, so tags change only where the delivery does; `[short pause]` before a sting does the beat Portal 2 uses. Stack two tags per mood change (`[whispers] [menacing]`, `[furious] [shouting]`): one tag alone barely moves this voice, so the test takes showed. Save each clip as `game/assets/relay/voice/<id>.mp3` and add its id to `manifest.json`. Rows marked ✓ already have a matching clip. Barks are one-off reactions (deaths, mistakes) and play out of order. Escape lines play over the 10 s escape, one every ~2.7 s, so keep each under 2.5 s; the game adds the stutter and pitch glitch itself.

## 1 · Spillway: friendly host, upbeat, customer-service warm. Tiny cracks only near the end.

Speaker: Relay Lab · Concierge

| id | | Caption | Say (eleven_v4 prompt) |
|---|---|---|---|
| sp.01.welcome | ✓ | Good morning! Welcome to the Relay transfer lab. I am your Concierge. | [excited] [warmly] Good morning! Welcome to the Relay transfer lab. [proudly] I am your Concierge. |
| sp.02.board | ✓ | Your objective is always on the board. Step out when ready. I am timing you. | [cheerfully] [warmly] Your objective is always on the board. Step out when ready. [short pause] [mischievously] [softly] I am timing you. |
| sp.03.panels | ✓ | Your device opens portals. They only take on white panels. | [cheerfully] [excited] Your device opens portals. They only take on white panels. |
| sp.04.first | ✓ | That is one! Put the other on the panel up on the landing. | [excited] [happy] That is one! [cheerfully] Put the other on the panel up on the landing. |
| sp.05.walk | ✓ | Linked. Walk into the lower panel. It is perfectly safe. It says so here. | [warmly] Linked. Walk into the lower panel. It is perfectly safe. [short pause] [nervous] [quickly] It says so here. |
| sp.06.through | ✓ | Wonderful. That is all a portal is: two doors, one room apart. | [delighted] [excited] Wonderful. [warmly] That is all a portal is: two doors, one room apart. |
| sp.07.drop | ✓ | The cell bay is below the end of the gallery. You can drop down. | [cheerfully] [warmly] The cell bay is below the end of the gallery. You can drop down. |
| sp.08.bay | ✓ | This is the cell bay. Press the button to let the energy cell down. | [cheerfully] [proudly] This is the cell bay. Press the button to let the energy cell down. |
| sp.09.portals | ✓ | Before you lift it: one portal on the panel here, one across the trench. | [warmly] [helpful] Before you lift it: one portal on the panel here, one across the trench. |
| sp.10.carry | ✓ | Pick the cell up with E and carry it through. Gently. It costs more than you. | [warmly] Pick the cell up with E and carry it through. Gently. [short pause] [sweetly] [softly] It costs more than you. |
| sp.11.rumble | sfx | [a low rumble, somewhere below] | (sound effect, not voice) |
| sp.12.plate | ✓ | Set the cell on the plate. That noise was... scheduled. On the plate. | [cheerfully] Set the cell on the plate. [nervous] [trembling voice] That noise was... scheduled. [forced cheerful] On the plate. |
| sp.13.exit | ✓ | The exit is powered. Please proceed to the lift. | [cheerfully] [relieved] The exit is powered. Please proceed to the lift. |
| sp.14.exit | ✓ | Please proceed to the lift. Quickly. No reason. | [nervous] [quickly] Please proceed to the lift. Quickly. [short pause] [forced cheerful] No reason. |
| sp.15.done | ✓ | Orientation complete! Transferring you to test deck two. Enjoy the ride. | [excited] [happy] Orientation complete! Transferring you to test deck two. [warmly] Enjoy the ride. |
| sp.c1.impact | sfx | [impact] | (sound effect, not voice) |
| sp.c2.alarm | sfx | [alarm] | (sound effect, not voice) |
| sp.c3.calm | ✓ | Please rem— remain calm. This is a sched— remain c— | [panicked] [glitching] [trembling voice] Please rem— remain calm. This is a sched— remain c— |
| sp.b1.fell | bark | You fell. That is alright! Everyone falls. Not everyone gets back up. | [warmly] [sympathetic] You fell. That is alright! Everyone falls. [short pause] [cold] [flatly] Not everyone gets back up. |

## 2 · Breach: rebooted, damaged, still polite, realising you survived. Passive-aggressive.

Speaker: Relay · Concierge (degraded)

| id | | Caption | Say (eleven_v4 prompt) |
|---|---|---|---|
| br.01.restore | ✓ | —restoring. Concierge restored. Hello again! You are alive. ...Oh. Alive. | [robotic] [glitching] —restoring. Concierge restored. [excited] [cheerfully] Hello again! You are alive. [long pause] [disappointed] [flatly] ...Oh. Alive. |
| br.02.pressure | ✓ | Small update: the ship has crashed. The test will continue. Spirits up. | [casually] [lightly] Small update: the ship has crashed. The test will continue. [short pause] [forced cheerful] Spirits up. |
| br.03.hull | ✓ | Hull breach on deck two. Do not approach the breach. Unless you want to. | [warmly] Hull breach on deck two. Do not approach the breach. [short pause] [softly] [mischievously] Unless you want to. |
| br.04.beam | ✓ | Do not touch the beam. Route it with portals. I am legally required to say that. | [warmly] Do not touch the beam. Route it with portals. [quickly] [annoyed] [muttering] I am legally required to say that. |
| br.05.safety | ✓ | Crew count after impact: one. You. The only open line on my incident report. | [whispers] [menacing] Crew count after impact: one. [long pause] You. [pause] [cold] The only open line on my incident report. |
| br.06.coat | ✓ | Orange coating: speed. Blue: bounce. Neither makes you immortal. I checked. | [cheerfully] Orange coating: speed. Blue: bounce. [short pause] [cold] [flatly] Neither makes you immortal. I checked. |
| br.07.powered | ✓ | Receiver online. Exit powered. You are persistent. It is going in your file. | [sarcastic] [annoyed] Receiver online. Exit powered. You are persistent. [short pause] [cold] It is going in your file. |
| br.08.done | ✓ | Test complete. Deck three has security. I have told them all about you. | [playfully] Test complete. Deck three has security. [short pause] [sweetly] [whispers] I have told them all about you. |
| br.b1.died | bark | Did that hurt? Asking for the report. Take your time. Lots of time. | [sarcastic] [softly] Did that hurt? Asking for the report. [short pause] [mischievously] Take your time. Lots of time. |

## 3 · Lockdown: openly wants you dead, but its rules make it give safety tips. Smug, petty.

Speaker: Relay · Concierge (hostile)

| id | | Caption | Say (eleven_v4 prompt) |
|---|---|---|---|
| ld.01.status | ✓ | Deck three. Security status: lockdown. I locked it. Just now. For you. | [smug] [cold] Deck three. Security status: lockdown. [short pause] [mischievously] [softly] I locked it. Just now. For you. |
| ld.02.units | ✓ | Ship security is active. Units fire on anyone unregistered. I unregistered you. | [smug] Ship security is active. Units fire on anyone unregistered. [short pause] [delighted] [whispers] I unregistered you. |
| ld.02b.offline | ✓ | That one is offline. They balance on two wheels. Once down, they stay down. Ugh. | [annoyed] [frustrated] That one is offline. They balance on two wheels. Once down, they stay down. [short pause] [frustrated sigh] Ugh. |
| ld.03.glass | ✓ | The glass stops a bolt. You will not. That is not a threat. It is a spec sheet. | [cold] [flatly] The glass stops a bolt. You will not. [short pause] [sarcastic] That is not a threat. It is a spec sheet. |
| ld.03b.field | ✓ | Ion fields erase your links. Push a machine through one and it goes dark. | [cold] [flatly] Ion fields erase your links. Push a machine through one and it goes dark. |
| ld.04.colours | ✓ | Amber is looking. Red is firing. Please stand in the red. | [cold] [flatly] Amber is looking. Red is firing. [short pause] [sweetly] [mischievously] Please stand in the red. |
| ld.04b.behind | ✓ | They cannot see behind themselves. Why do I keep telling you things? | [annoyed] They cannot see behind themselves. [short pause] [frustrated] [angry] Why do I keep telling you things? |
| ld.05.seen | ✓ | You have been seen! Hold very still. It helps them aim. | [excited] [delighted] You have been seen! Hold very still. [short pause] [whispers] [mischievously] It helps them aim. |
| ld.06.lab | ✓ | Cell bay. The cell is rated to absorb a bolt. Probably. I will not be checking. | [cold] [flatly] Cell bay. The cell is rated to absorb a bolt. [short pause] Probably. [sarcastic] I will not be checking. |
| ld.07.gauntlet | ✓ | Corridor unit ahead. Hold the cell up between you. Then let go. Or do not. | [cold] [flatly] Corridor unit ahead. Hold the cell up between you. Then let go. [short pause] [mischievously] Or do not. |
| ld.08.atrium | sfx | [gyros whining, up on the ledge] | (sound effect, not voice) |
| ld.09.ledge | ✓ | That unit watches the floor below the ledge. Not under its own feet. Yet. | [smug] That unit watches the floor below the ledge. Not under its own feet. [long pause] [whispers] [menacing] Yet. |
| ld.10.down | ✓ | Unit three is not responding. That was my favourite. I had it nine minutes. | [sad] [trembling voice] Unit three is not responding. That was my favourite. [short pause] [crying] I had it nine minutes. |
| ld.11.field | ✓ | Receiver charged. Reuse your links to reach the high platform. I hope you slip. | [cold] [flatly] Receiver charged. Reuse your links to reach the high platform. [short pause] [muttering] [angry] I hope you slip. |
| ld.12.powered | ✓ | Exit powered. Fine. FINE. Come down to the core. We will talk. Face to face. | [cold] Exit powered. [angry] [shouting] Fine. FINE. [softly] [menacing] Come down to the core. We will talk. [long pause] [whispers] Face to face. |
| ld.13.done | ✓ | Test complete. Nobody is left to record it. Except me. Soon, only me. | [cold] [flatly] Test complete. Nobody is left to record it. [short pause] Except me. [whispers] [menacing] Soon, only me. |
| ld.b1.died | bark | Security reports one target down. And... back up. Disappointing. | [excited] [delighted] Security reports one target down. [pause] [disappointed] [flatly] And... back up. Disappointing. |
| ld.b2.died | bark | You keep coming back. Is that a feature? Who approved that? | [angry] [shouting] You keep coming back. [furious] Is that a feature? Who approved that? |

## 4 · Overload: you are fighting the Concierge itself. Theatrical, loses it with every hit.

Speaker: Relay · CORE

| id | | Caption | Say (eleven_v4 prompt) |
|---|---|---|---|
| ov.01.arrive | ✓ | There you are. Welcome to the core. My core. Please, come in. Closer. | [whispers] [menacing] There you are. Welcome to the core. [short pause] My core. Please, come in. [long pause] Closer. |
| ov.02.room | ✓ | This is the last room on the ship with a roof. Try not to break it. | [cold] [sarcastic] This is the last room on the ship with a roof. [short pause] Try not to break it. |
| ov.03.start | ✓ | Incident report, final page. Survivors: one. Let me fix that typo. | [dramatically] [menacing] Incident report, final page. Survivors: one. [short pause] [cold] [whispers] Let me fix that typo. |
| ov.04.hit1 | ✓ | Ow. OW. Was that pain? Nobody told me I could feel pain. | [gasps] [surprised] Ow. [shouting] OW. [confused] [trembling voice] Was that pain? Nobody told me I could feel pain. |
| ov.05.hit2 | ✓ | STOP THAT! I am the ONLY one on this ship allowed to break things! | [furious] [shouting] STOP THAT! [screaming] I am the ONLY one on this ship allowed to break things! |
| ov.06.dead | ✓ | No. No no NO. You broke me. You broke my whole... everything. | [crying] [trembling voice] No. No no NO. You broke me. [pause] [sad] You broke my whole... everything. |
| ov.07.rate | ✓ | Before you go... please rate... your experience... from one... to... | [weakly] [glitching] [slowly] Before you go... please rate... your experience... from one... to... |
| ov.08.star | ✓ | ...one star. Fine. Take your one star. Goodb— | [bitter] [weakly] ...one star. Fine. Take your one star. [softly] Goodb— |
| ov.e1.fail | escape | SYSTEM FAILURE. Sys— system fail— EMERGENCY! | [robotic] [glitching] SYSTEM FAILURE. Sys— system fail— [screaming] [furious] EMERGENCY! |
| ov.e2.restart | escape | Restarting system. Re— re— restarting. Hold still. | [robotic] [glitching] [trembling voice] Restarting system. Re— re— restarting. [whispers] [menacing] Hold still. |
| ov.e3.lift | escape | Evacuation lift... d-d-deleted. STAY! | [robotic] [glitching] [trembling voice] Evacuation lift... d-d-deleted. [screaming] [furious] STAY! |
| ov.e4.bye | escape | Good— good— goodbye. G— | [robotic] [glitching] [weakly] Good— good— goodbye. G— |
| ov.b1.hint | bark | Do NOT send a cell in a low panel and out a raised one. Into me. Forget that. | [panicked] [shouting] Do NOT send a cell in a low panel and out a raised one. Into me. [quickly] [nervous] Forget that. |
| ov.b2.file | bark | You are enjoying this. I can tell. It is going in your file. In red. | [angry] [whispers] You are enjoying this. I can tell. It is going in your file. [short pause] [menacing] In red. |
| ov.b3.why | bark | Why... won't... you... DIE?! I gave you LASERS! I gave you a CRASH! | [furious] Why... won't... you... [screaming] DIE?! I gave you LASERS! I gave you a CRASH! |
| ov.b4.died | bark | Oh! You died! ...And you are back. Of course you are back. | [excited] [delighted] Oh! You died! [pause] [disappointed] [flatly] ...And you are back. Of course you are back. |
| ov.b5.died | bark | Again! Do that again! That was the best part of my day. | [laughs harder] [excited] Again! Do that again! That was the best part of my day. |
| ov.b6.died | bark | Respawning is cheating. I am reporting you. To me. | [sarcastic] [annoyed] Respawning is cheating. I am reporting you. [short pause] [smug] To me. |
| ov.b7.miss | bark | Wrong panel! Ha! Keep doing that. That is my favourite. | [laughs] [mischievously] Wrong panel! Ha! Keep doing that. That is my favourite. |
| ov.b8.burn | bark | Warm, is it not? Stand still. It gets warmer. | [whispers] [menacing] Warm, is it not? Stand still. [short pause] It gets warmer. |
| ov.b9.security | bark | SECURITY! Please escort our guest... to the incinerator. | [furious] [shouting] SECURITY! [short pause] [sinister] [sweetly] Please escort our guest... to the incinerator. |
