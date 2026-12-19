import type { Genre, TitleKind } from '../catalog/types';

export interface FindFilter {
  /** Any of these genres matches. */
  genres?: Genre[];
  decade?: number;
  kind?: TitleKind;
  person?: string;
  /** Lower-case words. Matches titles that contain these words in order; the last word may be a prefix. */
  titleQuery?: string;
}

export type Safety = 'safe' | 'unsafe';

export const LANGUAGES = ['english', 'spanish', 'french', 'german'] as const;
export type Language = (typeof LANGUAGES)[number];

/** "on" means the last language used. An unsupported language changes nothing. */
export type SubtitleChoice = Language | 'on' | 'off' | { unsupported: string };

interface Base {
  /** 0–1. Below the engine's threshold the intent is ignored. */
  confidence: number;
  /** Default safety. The engine can treat a safe intent as unsafe on some screens. */
  safety: Safety;
}

export type CorrectAction = 'reject' | 'undo' | 'next' | 'prev';

export type Intent =
  | (Base & { kind: 'find'; filter: FindFilter; replace: boolean })
  | (Base & { kind: 'pick'; target: number | 'focused' | 'last' })
  | (Base & { kind: 'go' })
  | (Base & { kind: 'correct'; action: CorrectAction })
  | (Base & { kind: 'navigate'; to: 'home' })
  /** Leave the player and return to the results. */
  | (Base & { kind: 'stop' })
  /** Show what the user can say. */
  | (Base & { kind: 'help' })
  /** Player: change the volume by this many steps (negative is quieter). */
  | (Base & { kind: 'volume'; steps: number })
  /** Player: set mute. It sets, never toggles, so repeated partials cannot flip it back. */
  | (Base & { kind: 'mute'; muted: boolean })
  /** Player: pause or resume. */
  | (Base & { kind: 'playback'; playing: boolean })
  /** Player: seek by this many seconds (negative is back). */
  | (Base & { kind: 'seek'; seconds: number })
  /** Player: the next episode of a series. Unsafe: it changes what plays. */
  | (Base & { kind: 'episode' })
  | (Base & { kind: 'subtitles'; choice: SubtitleChoice });

/** Intents that only act on the player and are safe to preview there. */
export const PLAYER_CONTROLS = new Set<Intent['kind']>([
  'volume',
  'mute',
  'playback',
  'seek',
  'subtitles',
]);
