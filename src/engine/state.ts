import type { Catalog, Title } from '../catalog/types';
import { titleMatchesQuery, tokenize } from '../intent/parse';
import type { FindFilter } from '../intent/types';
import { initialPlayer, type PlayerState } from './player';

export const GRID_COLUMNS = 6;

export interface AppState {
  screen: 'browse' | 'player';
  filter: FindFilter;
  /** Index into the current results. */
  focus: number;
  playingId: string | null;
  /** The help panel is open. Any other action closes it. */
  help: boolean;
  /** Playback, volume and subtitles. Volume and subtitles carry over to the next title. */
  player: PlayerState;
}

/** The committed (or previewed) state plus the undo stack. States are never mutated. */
export interface Snapshot {
  state: AppState;
  undo: readonly AppState[];
}

export const initialState: AppState = {
  screen: 'browse',
  filter: {},
  focus: 0,
  playingId: null,
  help: false,
  player: initialPlayer,
};

export const initialSnapshot: Snapshot = { state: initialState, undo: [] };

const resultsCache = new WeakMap<Catalog, Map<string, Title[]>>();

/** Titles that match the filter, in display order. Cached per filter. */
export function selectResults(catalog: Catalog, filter: FindFilter): Title[] {
  let byKey = resultsCache.get(catalog);
  if (!byKey) {
    byKey = new Map();
    resultsCache.set(catalog, byKey);
  }
  const key = JSON.stringify([
    filter.genres,
    filter.decade,
    filter.kind,
    filter.person,
    filter.titleQuery,
  ]);
  const cached = byKey.get(key);
  if (cached) return cached;

  const query = filter.titleQuery ? tokenize(filter.titleQuery) : null;
  const results = catalog.titles
    .filter(
      (t) =>
        (!filter.genres?.length || filter.genres.some((g) => t.genres.includes(g))) &&
        (filter.decade === undefined || (t.year >= filter.decade && t.year < filter.decade + 10)) &&
        (!filter.kind || t.kind === filter.kind) &&
        (!filter.person || t.people.includes(filter.person)) &&
        (!query || titleMatchesQuery(t.words, query)),
    )
    .sort((a, b) => {
      if (query) {
        // An exact title match comes first, then alphabetical.
        const q = query.join(' ');
        const ax = a.words.join(' ') === q ? 0 : 1;
        const bx = b.words.join(' ') === q ? 0 : 1;
        return ax - bx || a.name.localeCompare(b.name);
      }
      return b.year - a.year || a.name.localeCompare(b.name);
    });

  byKey.set(key, results);
  return results;
}

export function isFilterEmpty(filter: FindFilter): boolean {
  return (
    !filter.genres?.length &&
    filter.decade === undefined &&
    !filter.kind &&
    !filter.person &&
    !filter.titleQuery
  );
}
