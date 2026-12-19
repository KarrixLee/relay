# Relay audio reference: what Portal 2 does, and what we take

We study Portal 2 for **craft only**: how its voice is performed and staged, how its music reacts
to play, how its sound is layered. Nothing is copied: no clips, no melodies, no lines, no
sound-alike voices. The Concierge is our own character and must not imitate any Portal voice.

Sources are listed at the end. Where a point is our own reading of the game rather than
something the sources state, it says so.

---

## 1 · Voice: speed, tone, intonation

### What Portal 2 does

- **A person playing a machine.** The AI voice started as plain text-to-speech. Every line
  was first run through a TTS program, and the actor was cued with that computer file and
  asked to imitate it. Then it was processed further. The machine feel comes from the
  *performance* (even, unemotional, regional accent removed), not only from effects.
  (Wikipedia, PC Gamer, Vice)
- **The arc lives in the delivery.** The same actor moves from a blank, robotic welcome to
  a snarky, more human malice once the character turns. The voice processing changes with it,
  less robotic as she becomes more human. (Vice, Wikipedia)
- **Comedy is timing.** The writer says timing matters most in comedy. The lines were played
  out in context early, so they landed as meant. (Den of Geek, Destructoid)
- **Written lines performed as off-the-cuff.** The nervous sidekick's lines were scripted, but
  the actor reworked them so they sounded improvised: restarts, run-ons, filler. It was
  exhausting, high-energy recording, around 16 hours in the booth. (Combine OverWiki, PC Gamer)
- **Singing machines were resampled.** Machine singing was a real voice, cut up and resampled
  until it sounded synthetic. (Wikipedia)

Our reading of the game's delivery (from listening, not from a source):

| | Polite host (before the turn) | Hostile (after) |
|---|---|---|
| Pace | slow and even, every word the same length | slower still: words left hanging |
| Pitch | stepped: syllables jump between fixed notes, little glide | same steps, but stress lands on the wrong word on purpose |
| Sentence ends | do not fall like a person's; they stop flat | flat, then silence |
| Punchline | no comic lift; said exactly like the line before it | a beat of silence first, then said flat |
| Breath | none audible | none: a machine does not breathe |
| Emotion | announced ("I am delighted") rather than heard | leaks out in tiny cracks, then is hidden again |

### What we take for the Concierge (original)

The Concierge is a **hotel-host** AI: hospitality and customer-service phrasing, not a scientist.
Its arc across the four stages is a **warm → brittle → petty → broken** slide:

| Stage | Pace | Tone | Intonation | ElevenLabs v3 |
|---|---|---|---|---|
| 1 Spillway | moderate, bright (≈150 wpm) | airline-cabin-crew warm | lively but *too* regular: every sentence the same rise | Stability high (≈0.7): it should sound rehearsed |
| 2 Breach | a touch slower (≈135 wpm) | same warmth, now brittle | sentences restart; the warm pitch drops flat on the dig | Stability ≈0.55; use […] and [long pause] before stings |
| 3 Lockdown | slow, savouring (≈120 wpm) | smug, petty, pleased with itself | stress on the wrong word; the punchline flat, never lifted | Stability ≈0.45; [smug], [deadpan], [sweetly] on threats |
| 4 Overload | erratic: drawls, then bursts | rage under a crumbling customer-service script | pitch swings, words stretched, then cut off | Stability ≈0.3; [shouting] sparingly; glitch added in-game |

Rules for every take:
- **The joke is in the gap.** Leave a pause *before* the sting, say the sting flat. Never lift
  the pitch at the end of a joke.
- **No breathing.** If a take breathes, regenerate or cut the breath.
- **One emotion per line.** Mixed instructions make v3 hedge; pick the one that matters.
- **Short during action.** Anything heard while dodging (Overload hits, escape) stays under
  2.5 s; long lines go where the player is safe (arrival, lifts, after solving).
- **The processing follows the arc.** Our voice chain (src/audio/voice.js presets) already goes
  from clean (Spillway) to band-limited and driven (Overload), with dropouts and stutters added
  by the game. Record clean; let the game degrade it.

---

## 2 · Script and staging

### What Portal 2 does

- **Story never gets in the way of play.** The team wanted the story never to interrupt or
  contradict play, and cut hard: "ruthless about trimming the fat". A complex chase finale was
  dropped because it slowed players and broke the pacing. (Engadget, GDC 2008 postmortem)
- **Sparse lines build mood.** Talking too often kills the atmosphere; the voice carries the
  exposition, wrapped in character, instead of cutscenes. (blog analyses; GamesBeat)
- **Funny is funny once.** A joke heard twice dies, so a line should never repeat. (Shacknews,
  GDC 2008)
- **Written in volume, kept in small amounts.** Writers worked to about 100 lines an afternoon,
  embedded with the level teams and rewriting as levels changed. (PC Gamer, AWN)
- **New ideas arrive at the right speed.** The sequel kept the original's pacing: each new
  element taught before the next arrives. (project manager Erik Johnson, interview coverage)

### How our script already follows this, and what to check

- One-shot barks (deaths, misses) never repeat: already the rule in src/story.js.
- A short queue (2 lines max) keeps voice from piling up behind play: already in place.
- Teach, then mock: each mechanic is explained once, plainly, then joked about later.
  ✓ Spillway, Breach.
- **To check while recording:** Overload lines heard mid-fight must be short. The escape lines
  are already capped at 2.5 s. Review ov.03 to ov.05 once they are recorded.
- **Silence is a line.** Do not fill every room; the lift rides and the arrival are where the
  Concierge talks, the puzzles are where it waits.

---

## 3 · Music

### What Portal 2 does

- **Music built from the puzzle.** A system made music in real time from the player's actions.
  Puzzle objects added layers as they were used, and the piece built up as more of each puzzle
  was solved. Progress was the reward, not a fixed timeline. It grew from the dynamic
  "incidental music" approach of an earlier Valve game. (Wikipedia)
- **Music that sounds machine-made.** The brief was an old future seen through a new lens:
  minimalist electric piano, mangled chiptune, stiff arpeggios, odd rhythms, whole-tone scales.
  Almost everything was synthesized or sampled. (Wikipedia)
- **Variations for recurring spaces.** Several versions of the same ambient cue for the same
  kind of room, so repeats do not feel looped. (Wikipedia, soundtrack listing)
- **The ending song was written last,** once the finale was set, to fit that exact beat.
  (Wikipedia)

### What we take for Relay (original)

- **Stems, not tracks.** Each stage's music is 3 or 4 stems on one tempo and key. The game fades
  stems in as the puzzle progresses: portals linked, cell placed, receiver lit, exit open.
  Prompt Suno for stems or instrumental layers, and keep each stage in one key and tempo.
- **Our own palette:** cold FM bells, a soft analogue pad and a pulsing low synth, with a
  degraded tape texture that worsens stage by stage (the ship is failing). No electric piano
  or chiptune lead, so it is not theirs.
- **Lift rides:** 2 or 3 short variations of one "lift music" cue (hotel-lobby muzak played
  wrong suits the Concierge).
- **Overload:** a fight loop that adds a layer per core hit; the escape is a separate 10 s
  sting; the ending piece is chosen last, as they did.

---

## 4 · Sound effects

### What Portal 2 does

- **Effects as musical events.** Test-element sounds were designed and programmed to be part
  of the soundtrack of progress, not just noise. (Game Developer analysis)
- **Rooms built from layered loops.** Hundreds of "soundscapes", with small utility loops
  combined into full rooms. (Valve Developer Community)
- **Recorded, not only library.** The lead sound designer field-recorded dynamic effects with a
  portable recorder. (TV Technology)

### What we take for Relay (original)

- **Each mechanic has a pitch.** Portal open, cell placed, receiver lit and exit open get
  tones in the stage's music key, so solving a puzzle also completes a musical phrase.
- **Rooms = 2 or 3 layered loops** (machine hum, air, distant creaks), plus random one-shots.
  Spillway clean, Breach hissing vacuum, Lockdown humming security, Overload groaning
  structure.
- **Splice for raw material, then make it ours:** layer two or three samples, pitch, and
  process them, so no sound in the game is a bare library sample.
- **Duck under the voice:** music and ambience dip about 6 dB while the Concierge speaks.

---

## Sources

- [Music of Portal 2 (Wikipedia)](https://en.wikipedia.org/wiki/Music_of_Portal_2)
- [GLaDOS (Wikipedia)](https://en.wikipedia.org/wiki/GLaDOS)
- [GLaDOS and the Sniper: a voice acting love story (Vice)](https://www.vice.com/en/article/glados-and-the-sniper/)
- [The voice of GLaDOS (PC Gamer)](https://pcgamer.com/the-voice-of-glados-says-she-dreams-about-murdering-people)
- [Portal 2 interview and hands-on preview (Den of Geek)](https://www.denofgeek.com/games/portal-2-interview-and-hands-on-preview)
- [Recap: Erik Wolpaw speaks at NYU Game Center (Destructoid)](https://www.destructoid.com/recap-valves-erik-wolpaw-speaks-at-nyu-game-center/)
- [GDC 08: Portal creators on writing (Shacknews)](https://www.shacknews.com/article/51474/gdc-08-portal-creators-on)
- [GDC08: Live from the Portal postmortem (Engadget)](https://www.engadget.com/2008-02-22-gdc08-live-from-the-portal-post-mortem.html)
- [Anatomy of a narrative: five story lessons from Portal (GamesBeat)](https://gamesbeat.com/anatomy-of-a-narrative-story-lessons-from-portal/)
- [Talking Portal 2 with Erik Wolpaw (AWN)](https://www.awn.com/print/blog/talking-portal-2-valve-software-s-erik-wolpaw)
- [Portal 2 Wheatley recordings were "exhausting" (PC Gamer)](https://www.pcgamer.com/portal-2-wheatley-recordings-were-exhausting-says-merchant)
- [Stephen Merchant (Combine OverWiki)](https://www.combineoverwiki.net/wiki/Stephen_Merchant)
- [Soundscapes: the role of music and how Portal 2 failed (Game Developer)](https://www.gamedeveloper.com/audio/soundscapes-the-role-of-music-and-how-portal-2-failed)
- [List of Portal 2 soundscapes (Valve Developer Community)](https://developer.valvesoftware.com/wiki/List_of_Portal_2_Soundscapes)
- [Sound Devices 788T records dynamic effects for Portal 2 (TV Technology)](https://www.tvtechnology.com/be-blogs/2640)
