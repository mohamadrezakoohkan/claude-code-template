# Hold-to-talk prototype plan

Status: Phases 0–2 built, 2026-12-19. Branch: `voiceOS`.

## Goal

Test one idea quickly and cheaply: **the screen reacts while you are still speaking, and every guess is cheap to undo.**

The prototype answers one question:

> When the first visual reaction is fast and undo costs one word, do people choose voice over the remote for common TV tasks?

**Not in this prototype:** a real OS, a wake word or always-on listening, real streaming apps, spoken replies, languages other than English, and understanding by a language model. Each of these waits until the core loop has proved itself.

## Platform

**Recommended: a web app** (Vite + TypeScript + React) running full screen in Chrome, on a TV connected to a laptop. The keyboard acts as the remote.

| Option                                  | Good                                                                                                                                                        | Bad                                                                                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Web app in Chrome** (recommended)     | Fastest to build and change. Chrome's Web Speech API gives live partial text (`interimResults`) for free. Voice and keyboard input are logged in one place. | Chrome only. Audio goes to Google's servers. We do not control speech latency.                                       |
| Android TV app (Kotlin, Compose for TV) | Real device and real remote. Can be tested at home.                                                                                                         | Slower to build. Not sure a third-party app can use the remote's microphone.                                         |
| tvOS app                                | Clean platform.                                                                                                                                             | As far as I know, third-party apps cannot use the Siri Remote microphone. Check this before planning a tvOS version. |

To limit the web app's downsides, the speech engine sits behind an adapter (`SpeechSource`). Another engine, cloud or on-device, can replace it without touching the rest of the app.

Port to Android TV only if the Phase 5 gate passes.

## The core loop

```
 hold Space        partial text arrives         release Space
     │                    │                          │
  idle ──▶ listening ──▶ previewing ──(more partials)──▶ committed ──▶ idle
             │              screen moves live            unsafe actions run
     indicator ≤ 100 ms     safe actions only            undo stays available
```

Rules:

1. **Button down** shows a listening indicator within 100 ms. This is local and needs no network.
2. **Each partial transcript** is parsed again from the start. _Safe_ actions run at once as **previews**, and the screen moves.
3. **Unsafe actions** wait for the button release, or for the words "go" or "play".
4. **Previews that the final text does not confirm are reverted.**
5. **Every committed action goes on an undo stack.** To correct, hold the button and say "no", "next", "the other one" or "back", or press the Back key.

### Safe and unsafe actions

| Safe: run on partial text, as a preview                               | Unsafe: run only on commit                                    |
| --------------------------------------------------------------------- | ------------------------------------------------------------- |
| Move focus                                                            | Start playing a new title                                     |
| Filter or reorder the grid                                            | Leave the current screen or app                               |
| Show a results row or a details card                                  | Save a setting permanently                                    |
| Change volume by one step                                             | Anything that loses the user's place without an easy way back |
| Seek within the current title (the undo stack keeps the old position) |                                                               |
| Preview subtitles                                                     |                                                               |

## Vocabulary for Phase 1

This is a short, "director-style" set of words. A partial word is matched by its start, so "com…" already previews comedies.

| Group    | Examples                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------ |
| Find     | "show comedies", "find Night Harbor", "films with Ana Ruiz", "from the nineties"                                         |
| Pick     | "the second one", "that one", a title name                                                                               |
| Go       | "play", "go", "open"                                                                                                     |
| Control  | "pause", "resume", "louder", "quieter", "mute", "skip 30 seconds", "back a bit", "next episode", "subtitles on, Spanish" |
| Correct  | "no", "not that", "next", "the other one", "back", "undo"                                                                |
| Navigate | "home"                                                                                                                   |

The catalog is made up: about 150 invented titles, people and genres, with generated placeholder art (a gradient and the title text). There are no real posters or titles.

## Architecture

```
SpeechSource ──events──▶ IntentParser ──intents──▶ Engine ──state──▶ UI (React)
     (web / scripted)       (pure functions)       (state machine,        (grid, results,
                                                     previews, undo)        player, indicator)
                    └────────────── all events ──────────────▶ Metrics
Keyboard (remote keys) ──────────────────────────▶ Engine
```

```
src/
  speech/    SpeechSource interface, WebSpeechSource, ScriptedSpeechSource
  intent/    incremental parser: text → Intent[] (unit tested)
  engine/    state machine, preview/commit/revert, undo stack
  input/     key map (hold Space = talk, arrows = D-pad, Enter = OK, Esc = Back), modes
  ui/        Home, Results, Player, ListeningIndicator, LiveTranscript
  catalog/   invented catalog data and placeholder art
  metrics/   event log, derived numbers, session export
```

Key types:

```ts
type SpeechEvent =
  | { type: 'speech-start'; t: number } // voice detected, not just mic open
  | { type: 'partial'; text: string; t: number }
  | { type: 'final'; text: string; t: number }
  | { type: 'end'; t: number };

interface SpeechSource {
  start(): void; // button down
  stop(): void; // button up
  onEvent(cb: (e: SpeechEvent) => void): () => void;
}

// The full union is in src/intent/types.ts.
type Intent =
  | { kind: 'find'; filter: FindFilter; replace: boolean; confidence: number; safety: Safety }
  | { kind: 'pick'; target: number | 'focused' | 'last'; confidence: number; safety: Safety }
  | { kind: 'go' | 'navigate' | 'correct'; /* ... */ confidence: number; safety: Safety };
```

`ScriptedSpeechSource` replays recorded partial-text sequences with their real timings. Tests and demos can then run without a microphone, and the UI latency can be measured apart from the speech engine.

Movement uses layout animations: cards slide to their new place and do not jump. There is a reduce-motion setting, and animations are capped at about 250 ms so the screen does not feel busy to other viewers.

## Metrics

Each event is logged with `performance.now()`:

- `key_down`
- `speech_start`
- `first_partial`
- `first_preview_paint` (measured on the next animation frame)
- `release`
- `final`
- `commit`
- `undo`
- `task_start` and `task_end`
- `input_source` (`voice` or `remote`)

Numbers derived from the log:

| Number                | From → to                                        | Phase 1 target (proposal)                              |
| --------------------- | ------------------------------------------------ | ------------------------------------------------------ |
| Feedback latency      | `key_down` → indicator visible                   | ≤ 100 ms                                               |
| UI latency            | `partial` → preview painted                      | ≤ 50 ms                                                |
| Semantic latency      | `speech_start` → first preview painted           | ≤ 700 ms (the speech engine's share is reported apart) |
| Task time             | `task_start` → `task_end`, voice and remote      | —                                                      |
| Voice share           | voice actions ÷ all actions, in free-choice mode | —                                                      |
| Wrong unsafe actions  | unsafe commits that were undone                  | —                                                      |
| One-word undo success | undo attempts that worked first time             | —                                                      |

Every session can be exported as a JSON file. All transcripts are kept so that the vocabulary can grow from what people really say.

## Phases

The day counts are estimates.

| Phase                          | Work                                                                                                                                                                                                      | Done when                                                                                                                           |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **0. Setup** (½ day)           | Vite + TS + React, Vitest, lint and format. Fill in the commands in `CLAUDE.md`. Turn on the formatter in the edit hook.                                                                                  | `build`, `lint` and `test` all run.                                                                                                 |
| **1. Core loop** (3–4 days)    | Web and scripted speech sources. Parser for Find, Pick, Go and Correct. Engine with preview, commit, revert and undo. Home grid and results row with animations. Listening indicator and live transcript. | The scripted demo "show comedies… from the nineties… the second one" moves the grid live and commits on release. Parser tests pass. |
| **2. Player control** (2 days) | Fake player: volume, seek, pause, next episode, subtitles.                                                                                                                                                | "louder… louder… ok" raises the volume step by step _during_ speech.                                                                |
| **3. Measurement** (2 days)    | Metrics log, remote-only mode, free-choice mode, a task runner for the 10 tasks, session export.                                                                                                          | A full session exports with all the derived numbers.                                                                                |
| **4a. Small test** (2 days)    | Self-test, then 2 friends. Fix the worst problems.                                                                                                                                                        | No blocking bugs remain.                                                                                                            |
| **4b. User test** (1 week)     | 5–10 people, 30–45 min each, on a real TV. Half start with the remote and half with voice. Each person runs once with the TV sound off and once with background sound.                                    | All sessions are exported.                                                                                                          |
| **5. Decision gate**           | Compare the results with the pass/fail numbers.                                                                                                                                                           | Go or no-go is decided.                                                                                                             |

**If the gate passes:** build an Android TV version and test it at home for 2 weeks, to see what happens after the novelty wears off.
**If it fails:** use the transcripts and comments to decide why. Do people not want voice? Was the technology too slow? Or was the design wrong?

## Test tasks

1. Play a title by name: "play Night Harbor".
2. Find by genre and time: "comedies from the nineties".
3. Choose from results: "the second one", or "that one" with the arrow keys.
4. Change the volume continuously: "louder… louder… ok".
5. Seek: "skip 30 seconds", then "back a bit".
6. Pause and resume.
7. Next episode.
8. Correct a wrong guess: "no, the other one".
9. Subtitles: "subtitles on, Spanish".
10. Go home.

## Pass/fail numbers

These are proposals. Fix them **before** Phase 4b and do not change them after.

- Median semantic latency ≤ 700 ms.
- Voice is as fast as the remote or faster on at least 6 of the 10 tasks (median task time).
- In free-choice mode, people choose voice for at least 40% of actions.
- Wrong unsafe actions ≤ 2% of unsafe commits.
- One-word undo works first time in at least 95% of attempts.

## Risks

| Risk                                                                                  | Effect                                       | What we do                                                                              |
| ------------------------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------- |
| Web Speech partial text is slow or uneven                                             | Semantic latency misses the target           | Measure the speech engine's share alone. Swap engines through the adapter.              |
| TV sound and room noise                                                               | Wrong text                                   | Test with sound off and with sound on. Do not solve this in Phase 1.                    |
| People say things the parser does not know                                            | "Not understood"                             | Log every transcript. Grow the vocabulary between 4a and 4b.                            |
| Too much movement                                                                     | Stress for the speaker and for other viewers | Cap animation speed. Add reduce-motion. Ask about it in the test.                       |
| Novelty effect                                                                        | Voice looks better than it is                | Treat 4b as an early signal only. A home test decides.                                  |
| Chrome-only, cloud speech                                                             | Not like a real TV                           | Accepted for the prototype. Recheck at the port.                                        |
| Web Speech stops by itself after silence, and holding Space sends repeated key events | Listening ends early, or starts twice        | Restart recognition while the key is held. Ignore repeated key events (`event.repeat`). |

## Phase 2 decisions (2026-12-19, decided by the cloud-judger session)

- Playback time is stored as a position plus the clock time it was true. A live seek preview is measured from the time the talk button went down. Seeks clamp to the title; reaching the end does not start the next episode.
- Every "louder"/"quieter" in the utterance is one 10% step, counted again from the base on every partial, so repeated partials never add twice. "much louder" is 3 steps. Volume clamps to 0–100%.
- "mute" and "unmute" set the state; they never toggle. "louder" while muted turns the sound on.
- Seek with no amount is 10 s. Amounts: digits, number words up to sixty, "a minute", "half a minute", "a bit".
- "next episode" is unsafe (runs on release). After the last episode of a season comes episode 1 of the next season (8 episodes a season). On a movie the bar says "This is a movie"; after the last episode, "No more episodes". "no" restores the episode, the position and paused/playing.
- Subtitles: English, Spanish, French, German. "subtitles on" turns on the last language used (English at first). Another language changes nothing and the bar lists the available ones.
- Remote keys on the player: Left/Right seek 10 s, Up/Down volume, Enter pause/resume, Back leaves the player. Keys never go on the undo stack; on the player, voice "no" is the undo.

## Findings from the first mic test (2026-12-19)

One person, Chrome, Web Speech API, about 30 utterances. The log was `dev.log`.

- **Speech latency is the main limit.** From Chrome's "speech started" event to the first partial text took about 0.7–0.9 s, and the first partial often came 1.6–2.9 s after the button went down. This misses the 700 ms semantic-latency target before the app does any work. The app's own reaction (partial → screen) was fast. Next: try a faster speech engine through `SpeechSource`.
- **People release early.** The last words often arrived after release. Chrome still delivered them before the final result, so waiting for the final text (not the last partial) is required.
- **Missing words people actually used:** "stop playing", "stop", "go to home", "go back to main", "help". All are added now.
- **Chrome mishears some words:** "comedies" came back as "companies" and "common"; "Tomas Castell" as "Thomas Castle". Added: a sound-alike for "companies", and fuzzy matching of names and titles (one edit per four letters).
- **Bug fixed:** Chrome splits long speech into several results that do not always start with a space ("Show moviesShow series"). Results are now joined with a space.
- **Unsafe guess fixed:** "Go Category" played a random title, because "go" fired even though the rest was not understood. Now an unknown word after "play"/"go" cancels the play.
- **Silence was confusing.** When nothing was understood, nothing happened. Now the bar says "Didn't understand …", or names the words it ignored.

## Open questions

- Is a web prototype first OK, or should we start on Android TV?
- English only for now?
- Who are the test users: family, colleagues, older people, people who need accessibility features?
- Are the pass/fail numbers above OK?
- Can a third-party Android TV app use the remote's microphone? Check before Phase 5.
