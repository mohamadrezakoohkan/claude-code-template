import type { Title } from '../catalog/types';
import type { EngineView } from '../engine/engine';
import { formatTime, nextEpisode, positionAt } from '../engine/player';
import { LANGUAGES, type FindFilter, type Intent } from '../intent/types';

export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface Chip {
  key: string;
  label: string;
}

export function filterChips(filter: FindFilter): Chip[] {
  const chips: Chip[] = [];
  for (const g of filter.genres ?? []) chips.push({ key: `genre-${g}`, label: capitalize(g) });
  if (filter.decade !== undefined) chips.push({ key: 'decade', label: `${filter.decade}s` });
  if (filter.kind)
    chips.push({ key: 'kind', label: filter.kind === 'movie' ? 'Movies' : 'Series' });
  if (filter.person) chips.push({ key: 'person', label: `with ${filter.person}` });
  if (filter.titleQuery) chips.push({ key: 'title', label: `“${filter.titleQuery}…”` });
  return chips;
}

export function titleMeta(t: Title): string {
  const length =
    t.kind === 'movie'
      ? `${Math.floor(t.durationMin / 60)} h ${t.durationMin % 60} min`
      : `${t.episodes} episodes`;
  return `${t.year} · ${t.kind === 'movie' ? 'Movie' : 'Series'} · ${length}`;
}

/** What will happen on release, e.g. `Release to play “Night Harbor”`. */
export function describePending(view: EngineView): string | null {
  const first = view.pending[0];
  if (!first) return null;
  switch (first.kind) {
    case 'go':
      return view.focused ? `Release to play “${view.focused.name}”` : null;
    case 'navigate':
      return 'Release to go home';
    case 'find':
      return 'Release to search';
    case 'stop':
      return 'Release to stop playing';
    case 'episode': {
      const next = view.playing && nextEpisode(view.state.player, view.playing);
      return next ? `Release to play episode ${next.episode}` : null;
    }
    default:
      return 'Release to confirm';
  }
}

/** Words that were heard but matched nothing, quoted, e.g. `“persian”`. */
export function describeUnknown(view: EngineView): string | null {
  const unknown = view.lastCommit?.unknown ?? [];
  return unknown.length ? `“${unknown.join(' ')}”` : null;
}

/**
 * Why a player command did nothing, e.g. "This is a movie". Null when there is
 * nothing useful to say.
 */
export function describeIgnored(view: EngineView): string | null {
  const ignored = view.lastCommit?.ignored ?? [];
  for (const i of ignored) {
    if (i.kind === 'subtitles' && typeof i.choice === 'object') {
      return `No ${capitalize(i.choice.unsupported)} subtitles. Available: ${LANGUAGES.map(capitalize).join(', ')}`;
    }
    if (i.kind === 'episode') {
      if (!view.playing || view.state.screen !== 'player') return 'Nothing is playing';
      return view.playing.kind === 'movie' ? 'This is a movie' : 'No more episodes';
    }
  }
  return null;
}

/** What a player command did, e.g. "Volume 70%". */
function describePlayer(view: EngineView, last: Intent): string | null {
  const p = view.state.player;
  switch (last.kind) {
    case 'volume':
      return `Volume ${p.volume}%`;
    case 'mute':
      return p.muted ? 'Muted' : `Sound on · ${p.volume}%`;
    case 'playback':
      return p.playing ? 'Playing' : 'Paused';
    case 'seek':
      return view.playing
        ? `${last.seconds > 0 ? 'Forward' : 'Back'} to ${formatTime(positionAt(p, view.playing, Date.now()))}`
        : null;
    case 'episode':
      return `Season ${p.season} · Episode ${p.episode}`;
    case 'subtitles':
      return p.subtitles ? `Subtitles: ${capitalize(p.subtitles)}` : 'Subtitles off';
    default:
      return null;
  }
}

/** One line about what the last commit did. */
export function describeCommit(view: EngineView): string {
  const applied = view.lastCommit?.applied ?? [];
  const last = applied[applied.length - 1];
  const player = view.state.screen === 'player' && last ? describePlayer(view, last) : null;
  if (player) return player;
  if (
    applied.length > 0 &&
    applied.every((i) => i.kind === 'correct' && i.action !== 'next' && i.action !== 'prev')
  ) {
    return 'Undone';
  }
  if (applied.some((i) => i.kind === 'help')) return 'Here is what you can say';
  if (applied.some((i) => i.kind === 'stop')) return 'Stopped';
  if (view.state.screen === 'player' && view.playing) return `Playing “${view.playing.name}”`;
  if (applied.some((i) => i.kind === 'navigate')) return 'Home';
  const n = view.results.length;
  const count = `${n} ${n === 1 ? 'title' : 'titles'}`;
  return view.focused ? `${count} · “${view.focused.name}” selected` : count;
}
