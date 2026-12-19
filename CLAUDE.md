# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

voiceOS: a prototype of a voice-first TV interface. The screen reacts while the user is still speaking, and every guess is cheap to undo. It is a web app (Vite + React + TypeScript) shown full screen on a TV, with the keyboard as the remote. The plan, phases and pass/fail numbers are in `docs/prototype-plan.md`; Phases 0–2 (setup, core loop, player control) are built.

## Commands

- Dev server: `npm run dev` (http://localhost:5173). Add `?speech=scripted` to use recorded speech (press D for the demo), or `?demo` to start the demo at once. Without Web Speech support (any browser but Chrome) recorded speech is used automatically.
- Dev log: in development every speech event and phase change goes to the browser console (filter `[voiceOS]`) and to `dev.log` in the project root (git-ignored), through a small middleware in `vite.config.ts`. Read `dev.log` after someone tests with a real microphone. Every final transcript in it is a test case for the parser.
- Try a phrase without a mic: with `?speech=scripted`, run `voiceos.say('play night harbor')` in the browser console.
- Build (type-check + bundle): `npm run build`
- Lint: `npm run lint`. Format: `npm run format` (check only: `npm run format:check`)
- All tests: `npm test`
- One file: `npx vitest run src/intent/parse.test.ts`. One test by name: `npx vitest run -t "no, the other one"`

## Architecture

Data flows one way:

```
SpeechSource ─events─▶ Engine ─parse()─▶ Intent[] ─applyIntents()─▶ Snapshot ─▶ React UI
keyboard (RemoteKey) ─▶ Engine ─applyKey()───────────────────────▶ Snapshot
```

- `src/speech/`: `SpeechSource` is the only interface to a speech engine (`WebSpeechSource` for Chrome, `ScriptedSpeechSource` for tests and the demo). After `stop()` a source must emit exactly one `final`, then `end`.
- `src/intent/parse.ts`: a pure parser. It is re-run on the **whole** transcript for every partial result, not fed word by word. While speaking (`final: false`) the last word may be cut off, so it matches as a prefix with lower confidence. Find words merge into one `find`; a go verb ("play") is emitted at the end of its clause, so "play the second one" gives `[pick 2, go]`.
- `src/engine/apply.ts`: a pure reducer from `(Snapshot, Intent[])` to a new `Snapshot` (state + undo stack). In `preview` mode, unsafe intents (go, navigate, and anything that would leave the player) are held back in `pending`; they run only in `commit` mode. The undo rules ("no" undoes one utterance; "no, the other one" after play replaces the played title) live here and are covered by `apply.test.ts`.
- `src/engine/engine.ts`: the only stateful part. On button down it saves the committed snapshot as `base`; every partial recomputes the preview from `base` (it never builds on the last preview). On release it waits for the final transcript (or a timeout) and commits from `base`. The UI reads it through `useSyncExternalStore` (`subscribe` / `getView`).
- `src/engine/player.ts`: the fake player. It stores `position` and the clock time `since` it was true, never a ticking timer, so the reducer stays pure; `positionAt(player, title, now)` gives the current time. Volume, seek, pause and subtitles are safe (live preview); next episode is unsafe. On the player, remote keys act like a real remote (Back leaves; voice "no" undoes). The decisions behind this are in `docs/prototype-plan.md` under Phase 2.
- `src/catalog/`: an invented catalog, generated from a fixed seed, so tests can rely on titles such as "Night Harbor" and person "Ana Ruiz". Do not add real titles or people.
- `src/ui/`: a fixed 1920×1080 stage scaled to the window. Cards use `motion` layout animations keyed by title id; `SPRING` in `ui/motion.ts` is the single movement setting.

## Claude Code setup in this repo

- `.claude/settings.json` – shared permissions, hooks, env. Personal overrides go in `.claude/settings.local.json` (git-ignored).
- `.claude/rules/` – topic rules, imported below.
- `.claude/commands/` – slash commands (`/review-changes`, `/plan-feature`).
- `.claude/skills/` – skills Claude loads when relevant.
- `.claude/agents/` – subagents (`code-reviewer`, `test-runner`).
- `.claude/hooks/` – scripts called by hooks in `settings.json`.
- `.claude/output-styles/` – custom output styles.
- `.mcp.json` – project MCP servers (none yet).
- `CLAUDE.local.md` – personal notes, git-ignored.

## Rules

@.claude/rules/workflow.md
