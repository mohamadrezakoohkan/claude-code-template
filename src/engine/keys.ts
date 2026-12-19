import type { Catalog } from '../catalog/types';
import type { Intent } from '../intent/types';
import { applyIntents, GO, reduceIntent, UNDO } from './apply';
import { GRID_COLUMNS, selectResults, type Snapshot } from './state';

export type RemoteKey = 'left' | 'right' | 'up' | 'down' | 'ok' | 'back';

const SEEK_KEY_SECONDS = 10;

/**
 * Remote keys act at once; there is no preview, and they are not put on the undo
 * stack (one "no" should not just undo one arrow press).
 *
 * Browse: arrows move the focus, OK plays, Back undoes.
 * Player: like a real remote. Left/Right seek 10 s, Up/Down change the volume,
 * OK pauses or resumes, Back leaves the player. Voice "no" is the undo there.
 */
export function applyKey(
  snap: Snapshot,
  key: RemoteKey,
  catalog: Catalog,
  now: number = Date.now(),
): Snapshot {
  const { state } = snap;
  // Any key closes the help panel and does nothing else.
  if (state.help) return { ...snap, state: { ...state, help: false } };

  if (state.screen === 'player') {
    if (key === 'back') return { ...snap, state: { ...state, screen: 'browse', playingId: null } };
    const base = { confidence: 1, safety: 'safe' } as const;
    const intents: Record<Exclude<RemoteKey, 'back'>, Intent> = {
      left: { ...base, kind: 'seek', seconds: -SEEK_KEY_SECONDS },
      right: { ...base, kind: 'seek', seconds: SEEK_KEY_SECONDS },
      up: { ...base, kind: 'volume', steps: 1 },
      down: { ...base, kind: 'volume', steps: -1 },
      ok: { ...base, kind: 'playback', playing: !state.player.playing },
    };
    const intent = intents[key];
    const next = reduceIntent(state, intent, catalog, now);
    return next ? { ...snap, state: next } : snap;
  }

  switch (key) {
    case 'ok':
      return applyIntents(snap, [GO], catalog, 'commit', now).snapshot;
    case 'back':
      if (snap.undo.length > 0) return applyIntents(snap, [UNDO], catalog, 'commit', now).snapshot;
      return snap;
    default: {
      const count = selectResults(catalog, state.filter).length;
      if (count === 0) return snap;
      const column = state.focus % GRID_COLUMNS;
      if ((key === 'left' && column === 0) || (key === 'right' && column === GRID_COLUMNS - 1))
        return snap;
      const delta = { left: -1, right: 1, up: -GRID_COLUMNS, down: GRID_COLUMNS }[key];
      const focus = state.focus + delta;
      if (focus < 0 || focus >= count) return snap;
      return { ...snap, state: { ...state, focus } };
    }
  }
}
