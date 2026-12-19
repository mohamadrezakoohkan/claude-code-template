export const GENRES = [
  'comedy',
  'drama',
  'thriller',
  'sci-fi',
  'documentary',
  'animation',
  'romance',
  'horror',
  'action',
  'family',
] as const;

export type Genre = (typeof GENRES)[number];

export const DECADES = [1970, 1980, 1990, 2000, 2010, 2020] as const;

export type TitleKind = 'movie' | 'series';

export interface Title {
  id: string;
  name: string;
  /** Lower-case words of the name, used for matching speech. */
  words: string[];
  kind: TitleKind;
  genres: Genre[];
  year: number;
  people: string[];
  /** Minutes for a movie, minutes per episode for a series. */
  durationMin: number;
  episodes?: number;
  /** Base colour of the placeholder art. */
  hue: number;
}

export interface Catalog {
  titles: Title[];
  people: string[];
  byId: Map<string, Title>;
}
