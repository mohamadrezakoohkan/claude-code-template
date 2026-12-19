import type { Title } from '../catalog/types';
import type { Language } from '../intent/types';

export const VOLUME_STEP = 10;
export const EPISODES_PER_SEASON = 8;

/**
 * The fake player. Time is not stored every second: `position` was true at `since`,
 * and while playing the current position is computed from the clock. This keeps the
 * reducer pure and lets undo restore an exact position.
 */
export interface PlayerState {
  season: number;
  episode: number;
  /** Seconds into the title (or episode) at time `since`. */
  position: number;
  /** Clock time in ms when `position` was true. */
  since: number;
  playing: boolean;
  /** 0–100. */
  volume: number;
  muted: boolean;
  subtitles: Language | null;
  /** What "subtitles on" turns on. */
  lastSubtitles: Language;
}

export const initialPlayer: PlayerState = {
  season: 1,
  episode: 1,
  position: 0,
  since: 0,
  playing: false,
  volume: 50,
  muted: false,
  subtitles: null,
  lastSubtitles: 'english',
};

export const durationSec = (t: Title): number => t.durationMin * 60;

export const clamp = (n: number, min: number, max: number): number =>
  Math.min(Math.max(n, min), max);

/** The position at clock time `now`. It stops at the end; the next episode never starts by itself. */
export function positionAt(p: PlayerState, t: Title, now: number): number {
  const pos = p.playing ? p.position + Math.max(0, now - p.since) / 1000 : p.position;
  return clamp(pos, 0, durationSec(t));
}

/** The same player with `position` measured at `now`. */
export function freeze(p: PlayerState, t: Title, now: number): PlayerState {
  return { ...p, position: positionAt(p, t, now), since: now };
}

export function seasonCount(t: Title): number {
  return Math.ceil((t.episodes ?? 0) / EPISODES_PER_SEASON);
}

export function episodesInSeason(t: Title, season: number): number {
  return clamp((t.episodes ?? 0) - (season - 1) * EPISODES_PER_SEASON, 0, EPISODES_PER_SEASON);
}

/** The episode after the current one, or null for a movie or the last episode. */
export function nextEpisode(p: PlayerState, t: Title): { season: number; episode: number } | null {
  if (t.kind !== 'series') return null;
  if (p.episode < episodesInSeason(t, p.season))
    return { season: p.season, episode: p.episode + 1 };
  if (p.season < seasonCount(t)) return { season: p.season + 1, episode: 1 };
  return null;
}

/** 754 → "12:34", 3754 → "1:02:34". */
export function formatTime(sec: number): string {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
