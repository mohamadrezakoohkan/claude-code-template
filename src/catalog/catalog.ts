import { DECADES, GENRES, type Catalog, type Genre, type Title } from './types';

// Every title and person here is invented. The catalog is generated from a fixed seed,
// so it is the same on every run and tests can rely on it.

const FIRST = [
  'Night',
  'Silver',
  'Paper',
  'Northern',
  'Quiet',
  'Hidden',
  'Broken',
  'Golden',
  'Midnight',
  'Summer',
  'Winter',
  'Crimson',
  'Electric',
  'Lonely',
  'Wild',
  'Velvet',
  'Iron',
  'Glass',
  'Distant',
  'Hollow',
];

const SECOND = [
  'Harbor',
  'Line',
  'Garden',
  'Lights',
  'Signal',
  'River',
  'Station',
  'Orchard',
  'Kingdom',
  'Echo',
  'Frontier',
  'Hotel',
  'Bridge',
  'Machine',
  'Road',
  'Island',
  'Theory',
  'Parade',
  'Letters',
  'Circus',
];

const FIRST_NAMES = [
  'Ana',
  'Leo',
  'Mira',
  'Jonas',
  'Priya',
  'Tomas',
  'Ines',
  'Kofi',
  'Elena',
  'Ravi',
];
const LAST_NAMES = [
  'Ruiz',
  'Halden',
  'Okafor',
  'Brandt',
  'Castell',
  'Moreau',
  'Varga',
  'Lindqvist',
];

const TITLE_COUNT = 150;
const PEOPLE_COUNT = 30;

/** Small deterministic PRNG (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

function pick<T>(items: readonly T[], rand: () => number): T {
  return items[Math.floor(rand() * items.length)] as T;
}

export function createCatalog(seed = 7): Catalog {
  const rand = seeded(seed);

  const allNames = FIRST.flatMap((a) => SECOND.map((b) => `${a} ${b}`));
  const names = ['Night Harbor', ...shuffle(allNames, rand).filter((n) => n !== 'Night Harbor')];

  const allPeople = FIRST_NAMES.flatMap((f) => LAST_NAMES.map((l) => `${f} ${l}`));
  const people = ['Ana Ruiz', ...shuffle(allPeople, rand).filter((p) => p !== 'Ana Ruiz')].slice(
    0,
    PEOPLE_COUNT,
  );

  // The first titles walk through every genre × decade pair twice, so every
  // combination has at least two titles. The rest are random.
  const cells: Array<[Genre, number]> = GENRES.flatMap((g) =>
    DECADES.map((d) => [g, d] as [Genre, number]),
  );
  const titles: Title[] = [];

  for (let i = 0; i < TITLE_COUNT; i++) {
    const name = names[i] as string;
    const cell = i < cells.length * 2 ? (cells[i % cells.length] as [Genre, number]) : null;
    const mainGenre = cell ? cell[0] : pick(GENRES, rand);
    const decade = cell ? cell[1] : pick(DECADES, rand);
    const genres: Genre[] = [mainGenre];
    if (rand() < 0.4) {
      const extra = pick(GENRES, rand);
      if (extra !== mainGenre) genres.push(extra);
    }
    const kind = rand() < 0.3 ? 'series' : 'movie';
    const castSize = 2 + Math.floor(rand() * 2);
    const cast = shuffle(people, rand).slice(0, castSize);

    titles.push({
      id: `t${String(i + 1).padStart(3, '0')}`,
      name,
      words: name.toLowerCase().split(' '),
      kind,
      genres,
      year: Math.min(decade + Math.floor(rand() * 10), 2026),
      people: cast,
      durationMin: kind === 'movie' ? 85 + Math.floor(rand() * 65) : 25 + Math.floor(rand() * 35),
      episodes: kind === 'series' ? 6 + Math.floor(rand() * 18) : undefined,
      hue: Math.floor(rand() * 360),
    });
  }

  return { titles, people, byId: new Map(titles.map((t) => [t.id, t])) };
}
