import type { Catalog } from '../catalog/types';
import { FULL } from '../intent/parse';
import { PLAYER_CONTROLS, type Intent } from '../intent/types';
import { clamp, freeze, nextEpisode, durationSec, VOLUME_STEP } from './player';
import { initialState, selectResults, type AppState, type Snapshot } from './state';

/** Intents below this confidence are ignored. */
export const MIN_CONFIDENCE = 0.5;

export type ApplyMode = 'preview' | 'commit';

export interface ApplyResult {
  snapshot: Snapshot;
  /** Intents that changed something. */
  applied: Intent[];
  /** Unsafe intents held back in preview mode; they run on commit. */
  pending: Intent[];
  /** Intents that were too unsure or had nothing to act on. */
  ignored: Intent[];
}

export const GO: Intent = { kind: 'go', confidence: FULL, safety: 'unsafe' };
export const UNDO: Intent = { kind: 'correct', action: 'undo', confidence: FULL, safety: 'safe' };

/**
 * Whether an intent may only run on commit.
 *
 * Go, navigate, stop and next episode are always unsafe. Reject and undo are always
 * safe: they return to a state the user has already seen. Player controls (volume,
 * seek, pause, subtitles) are safe. Anything else is unsafe on the player screen,
 * because it would leave the player.
 */
export function isUnsafe(intent: Intent, state: AppState): boolean {
  if (intent.safety === 'unsafe') return true;
  if (PLAYER_CONTROLS.has(intent.kind)) return false;
  if (intent.kind === 'correct' && (intent.action === 'reject' || intent.action === 'undo'))
    return false;
  return state.screen === 'player';
}

/**
 * Applies intents to a snapshot. Pure: the input snapshot is not changed.
 *
 * Undo rules:
 * - The state before the first change of an utterance is pushed, so one "no"
 *   undoes one utterance.
 * - The state before each `go` is pushed too, so "no" after "play X" returns to
 *   the results with X focused.
 * - "no" that leaves the player, followed by a new choice ("no, the other one"),
 *   plays the new choice: it replaces the rejected one.
 * - States on the undo stack keep the player position measured at the time they
 *   were pushed. Undo resumes from that position.
 *
 * `now` is the clock time (ms) the player uses for positions.
 */
export function applyIntents(
  base: Snapshot,
  intents: Intent[],
  catalog: Catalog,
  mode: ApplyMode,
  now: number = Date.now(),
): ApplyResult {
  let state = base.state;
  const undo = [...base.undo];
  const applied: Intent[] = [];
  const pending: Intent[] = [];
  const ignored: Intent[] = [];
  let pushedBase = false;
  let replayGo = false;
  let choiceAfterReject = false;

  const push = (s: AppState) => {
    if (undo[undo.length - 1] !== s) undo.push(s);
  };

  const run = (intent: Intent): void => {
    if (intent.confidence < MIN_CONFIDENCE) {
      ignored.push(intent);
      return;
    }
    if (mode === 'preview' && isUnsafe(intent, state)) {
      pending.push(intent);
      return;
    }

    if (intent.kind === 'correct' && (intent.action === 'reject' || intent.action === 'undo')) {
      const previous = undo.pop();
      if (!previous) {
        ignored.push(intent);
        return;
      }
      if (intent.action === 'reject' && state.screen === 'player') replayGo = true;
      // Resume from the position that was measured when the state was pushed.
      state = { ...previous, player: { ...previous.player, since: now } };
      pushedBase = false;
      applied.push(intent);
      return;
    }

    const before = state;
    let next = reduceIntent(state, intent, catalog, now);
    if (next && next.help && intent.kind !== 'help') next = { ...next, help: false };
    if (next === null) {
      ignored.push(intent);
      return;
    }
    const frozen = freezeState(before, catalog, now);
    if (!pushedBase) {
      push(frozen);
      pushedBase = true;
    }
    if (intent.kind === 'go' || intent.kind === 'episode') push(frozen);
    state = next;
    applied.push(intent);
    if (replayGo && intent.kind !== 'go' && intent.kind !== 'navigate') choiceAfterReject = true;
  };

  for (const intent of intents) run(intent);
  if (replayGo && choiceAfterReject && state.screen === 'browse') run(GO);

  return { snapshot: { state, undo }, applied, pending, ignored };
}

/** The state with the player position measured at `now`, so it can wait on the undo stack. */
function freezeState(state: AppState, catalog: Catalog, now: number): AppState {
  const title = state.playingId ? catalog.byId.get(state.playingId) : undefined;
  if (!title || !state.player.playing) return state;
  return { ...state, player: freeze(state.player, title, now) };
}

/** One intent's effect on the state, or null when it has nothing to act on. */
export function reduceIntent(
  state: AppState,
  intent: Intent,
  catalog: Catalog,
  now: number,
): AppState | null {
  const title =
    state.screen === 'player' && state.playingId ? catalog.byId.get(state.playingId) : undefined;
  const p = state.player;
  switch (intent.kind) {
    case 'find': {
      const filter = intent.replace ? { ...intent.filter } : { ...state.filter, ...intent.filter };
      return { ...state, screen: 'browse', filter, focus: 0, playingId: null };
    }
    case 'pick': {
      const count = selectResults(catalog, state.filter).length;
      const index =
        intent.target === 'focused'
          ? state.focus
          : intent.target === 'last'
            ? count - 1
            : intent.target - 1;
      if (index < 0 || index >= count) return null;
      return { ...state, screen: 'browse', focus: index, playingId: null };
    }
    case 'correct': {
      const count = selectResults(catalog, state.filter).length;
      const step = intent.action === 'next' ? 1 : -1;
      const index = Math.min(Math.max(state.focus + step, 0), count - 1);
      if (count === 0 || (index === state.focus && state.screen === 'browse')) return null;
      return { ...state, screen: 'browse', focus: index, playingId: null };
    }
    case 'go': {
      const item = selectResults(catalog, state.filter)[state.focus];
      if (!item) return null;
      // "play" on the title that is already on screen resumes it.
      if (title && item.id === title.id) {
        return p.playing ? null : { ...state, player: { ...p, since: now, playing: true } };
      }
      return {
        ...state,
        screen: 'player',
        playingId: item.id,
        player: { ...p, season: 1, episode: 1, position: 0, since: now, playing: true },
      };
    }
    case 'navigate':
      return initialState;
    case 'stop':
      if (state.screen !== 'player') return null;
      return { ...state, screen: 'browse', playingId: null };
    case 'help':
      return state.help ? null : { ...state, help: true };
    case 'volume': {
      if (!title) return null;
      const volume = clamp(p.volume + intent.steps * VOLUME_STEP, 0, 100);
      // "louder" while muted turns the sound back on.
      const muted = p.muted && intent.steps <= 0;
      if (volume === p.volume && muted === p.muted) return null;
      return { ...state, player: { ...p, volume, muted } };
    }
    case 'mute':
      if (!title || p.muted === intent.muted) return null;
      return { ...state, player: { ...p, muted: intent.muted } };
    case 'playback':
      if (!title || p.playing === intent.playing) return null;
      return { ...state, player: { ...freeze(p, title, now), playing: intent.playing } };
    case 'seek': {
      if (!title) return null;
      const f = freeze(p, title, now);
      const position = clamp(f.position + intent.seconds, 0, durationSec(title));
      if (position === f.position) return null;
      return { ...state, player: { ...f, position } };
    }
    case 'episode': {
      if (!title) return null;
      const next = nextEpisode(p, title);
      if (!next) return null;
      return { ...state, player: { ...p, ...next, position: 0, since: now, playing: true } };
    }
    case 'subtitles': {
      if (!title) return null;
      const c = intent.choice;
      if (typeof c === 'object') return null;
      if (c === 'off') return p.subtitles ? { ...state, player: { ...p, subtitles: null } } : null;
      const language = c === 'on' ? p.lastSubtitles : c;
      if (p.subtitles === language) return null;
      return { ...state, player: { ...p, subtitles: language, lastSubtitles: language } };
    }
  }
}
