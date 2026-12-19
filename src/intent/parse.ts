import type { Catalog, Genre, TitleKind } from '../catalog/types';
import {
  LANGUAGES,
  type FindFilter,
  type Intent,
  type Language,
  type SubtitleChoice,
} from './types';

/**
 * Incremental intent parser.
 *
 * The engine calls `parse` again with the whole transcript on every partial result,
 * so the parser is a pure function of (text, vocabulary). While the user is still
 * speaking (`final: false`) the last word may be cut off, so it is allowed to match
 * as a prefix, with lower confidence.
 *
 * Words are read left to right. Find words (genre, decade, kind, person, title)
 * merge into one `find` until a pick, correction or navigation word ends it.
 * A go word ("play", "watch", "open") is emitted at the end of its clause, so
 * "play the second one" becomes [pick 2, go].
 */

export interface Vocabulary {
  titles: string[][];
  people: { name: string; words: string[] }[];
}

export function buildVocabulary(catalog: Catalog): Vocabulary {
  return {
    titles: catalog.titles.map((t) => t.words),
    people: catalog.people.map((name) => ({ name, words: tokenize(name) })),
  };
}

export const FULL = 0.9;
export const PARTIAL = 0.6;
const VERB_TITLE = 0.8;
const MIN_PREFIX = 3;

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/-/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** True if the query words appear in order in the title; the last query word may be a prefix. */
export function titleMatchesQuery(
  titleWords: string[],
  queryWords: string[],
  lastPrefix = true,
): boolean {
  if (queryWords.length === 0 || queryWords.length > titleWords.length) return false;
  for (let s = 0; s + queryWords.length <= titleWords.length; s++) {
    let ok = true;
    for (let k = 0; k < queryWords.length; k++) {
      const t = titleWords[s + k] as string;
      const q = queryWords[k] as string;
      const isLast = k === queryWords.length - 1;
      if (t !== q && !(isLast && lastPrefix && t.startsWith(q))) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

type SeqMatch = { quality: 'full' | 'partial'; consumed: number } | null;

/** Matches `seq` at `tokens[i]`. With `lastOpen`, the final token may be a prefix or the tokens may stop early. */
function matchSeq(tokens: string[], i: number, seq: string[], lastOpen: boolean): SeqMatch {
  for (let k = 0; k < seq.length; k++) {
    const tok = tokens[i + k];
    const want = seq[k] as string;
    if (tok === undefined) return k > 0 && lastOpen ? { quality: 'partial', consumed: k } : null;
    if (tok === want) continue;
    const isLastToken = i + k === tokens.length - 1;
    if (isLastToken && lastOpen && tok.length >= MIN_PREFIX && want.startsWith(tok)) {
      return { quality: 'partial', consumed: k + 1 };
    }
    return null;
  }
  return { quality: 'full', consumed: seq.length };
}

const w = (s: string) => s.split(' ');

type PhraseAction =
  | { type: 'intent'; intent: Intent }
  | { type: 'reset' }
  | { type: 'go-verb' }
  | { type: 'find-verb' }
  | { type: 'person-cue' }
  | { type: 'filler' };

const intent = (i: Intent): PhraseAction => ({ type: 'intent', intent: i });
const safe = { confidence: FULL, safety: 'safe' } as const;

const correct = (action: 'reject' | 'undo' | 'next' | 'prev'): PhraseAction => ({
  type: 'intent',
  intent: { kind: 'correct', action, confidence: FULL, safety: 'safe' },
});

const PHRASES: Array<[string[], PhraseAction]> = (
  [
    ...['not that one', 'not this one', 'not that', 'no', 'nope', 'wrong one', 'wrong'].map(
      (p) => [w(p), correct('reject')] as const,
    ),
    ...['the other one', 'other one', 'another one', 'the next one', 'next one', 'next'].map(
      (p) => [w(p), correct('next')] as const,
    ),
    ...['the one before', 'the previous one', 'previous one', 'previous'].map(
      (p) => [w(p), correct('prev')] as const,
    ),
    ...['go back', 'back', 'undo'].map((p) => [w(p), correct('undo')] as const),
    // Longer phrases win, so "go back to main" is home, not "go back" (undo).
    ...[
      'go home',
      'home',
      'start over',
      'go to home',
      'go to the home',
      'go back home',
      'go back to home',
      'back to home',
      'go to main',
      'go to the main',
      'go back to main',
      'go back to the main',
      'back to main',
      'main menu',
      'main screen',
      'home screen',
      'go to start',
    ].map(
      (p) =>
        [
          w(p),
          {
            type: 'intent',
            intent: { kind: 'navigate', to: 'home', confidence: FULL, safety: 'unsafe' },
          },
        ] as const,
    ),
    ...[
      'stop playing',
      'stop watching',
      'stop the movie',
      'stop the show',
      'stop it',
      'stop',
      'exit',
      'close',
      'close it',
      'close the player',
      'quit',
    ].map(
      (p) =>
        [
          w(p),
          { type: 'intent', intent: { kind: 'stop', confidence: FULL, safety: 'unsafe' } },
        ] as const,
    ),
    ...[
      'help',
      'help me',
      'show help',
      'what can i say',
      'what can i do',
      'commands',
      'show commands',
    ].map(
      (p) =>
        [
          w(p),
          { type: 'intent', intent: { kind: 'help', confidence: FULL, safety: 'safe' } },
        ] as const,
    ),
    // Player controls. Each "louder" is one step, so "louder louder" is two.
    ...['louder', 'turn it up', 'turn up', 'volume up', 'more volume'].map(
      (p) => [w(p), intent({ ...safe, kind: 'volume', steps: 1 })] as const,
    ),
    ...['much louder', 'a lot louder', 'way louder'].map(
      (p) => [w(p), intent({ ...safe, kind: 'volume', steps: 3 })] as const,
    ),
    ...[
      'quieter',
      'softer',
      'turn it down',
      'turn down',
      'volume down',
      'less volume',
      'lower',
    ].map((p) => [w(p), intent({ ...safe, kind: 'volume', steps: -1 })] as const),
    ...['much quieter', 'a lot quieter', 'much softer', 'way quieter'].map(
      (p) => [w(p), intent({ ...safe, kind: 'volume', steps: -3 })] as const,
    ),
    ...['mute', 'mute it', 'sound off', 'silence'].map(
      (p) => [w(p), intent({ ...safe, kind: 'mute', muted: true })] as const,
    ),
    ...['unmute', 'sound on', 'sound back'].map(
      (p) => [w(p), intent({ ...safe, kind: 'mute', muted: false })] as const,
    ),
    ...['pause', 'hold on', 'wait'].map(
      (p) => [w(p), intent({ ...safe, kind: 'playback', playing: false })] as const,
    ),
    ...['resume', 'continue', 'unpause', 'keep playing', 'keep going'].map(
      (p) => [w(p), intent({ ...safe, kind: 'playback', playing: true })] as const,
    ),
    // Longer than "next", so it wins.
    ...['next episode', 'next ep'].map(
      (p) => [w(p), intent({ kind: 'episode', confidence: FULL, safety: 'unsafe' })] as const,
    ),
    ...['that one', 'this one'].map(
      (p) =>
        [
          w(p),
          {
            type: 'intent',
            intent: { kind: 'pick', target: 'focused', confidence: FULL, safety: 'safe' },
          },
        ] as const,
    ),
    ...['the last one', 'last one'].map(
      (p) =>
        [
          w(p),
          {
            type: 'intent',
            intent: { kind: 'pick', target: 'last', confidence: FULL, safety: 'safe' },
          },
        ] as const,
    ),
    ...['show me everything', 'show everything', 'show all', 'everything', 'clear', 'reset'].map(
      (p) => [w(p), { type: 'reset' }] as const,
    ),
    ...['play', 'watch', 'open', 'start', 'put on', 'go', 'lets watch'].map(
      (p) => [w(p), { type: 'go-verb' }] as const,
    ),
    ...[
      'show me',
      'show',
      'find me',
      'find',
      'search for',
      'search',
      'look for',
      'i want',
      'give me',
    ].map((p) => [w(p), { type: 'find-verb' }] as const),
    ...['with', 'starring', 'featuring', 'by'].map((p) => [w(p), { type: 'person-cue' }] as const),
    // prettier-ignore
    ...[
      'the', 'a', 'an', 'me', 'some', 'please', 'um', 'uh', 'hmm', 'oh', 'ok', 'okay', 'and', 'then',
      'now', 'from', 'in', 'of', 'something', 'to', 'i', 'like', 'one', 'ones', 'can', 'you', 'well',
      'so', 'just', 'maybe', 'actually', 'select', 'choose', 'pick', 'yes', 'yeah', 'it', 'this',
      'that', 'here', 'there', 'for', 'all', 'menu', 'screen', 'page', 'id', 'would', 'want', 'see',
      'let', 'lets', 'us', 'get', 'take', 'what', 'about', 'how',
      'titles', 'stuff', 'things', 'volume',
    ].map((p) => [w(p), { type: 'filler' }] as const),
  ] as Array<[string[], PhraseAction]>
).sort((a, b) => b[0].length - a[0].length);

// prettier-ignore
const ORDINALS: Record<string, number> = {
  first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4,
  fifth: 5, '5th': 5, sixth: 6, '6th': 6, seventh: 7, '7th': 7, eighth: 8, '8th': 8,
  ninth: 9, '9th': 9, tenth: 10, '10th': 10, eleventh: 11, '11th': 11, twelfth: 12, '12th': 12,
};

// prettier-ignore
const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12,
};

const ORDINAL_TAIL = new Set(['one', 'title', 'result', 'item', 'option']);

function numberValue(tok: string | undefined): number | undefined {
  if (tok === undefined) return undefined;
  if (/^\d{1,2}$/.test(tok)) return Number(tok);
  return NUMBERS[tok];
}

const DECADE_WORDS: Record<string, number> = { seventies: 1970, eighties: 1980, nineties: 1990 };

// prettier-ignore
const GENRE_SYNONYMS: Array<[string[], Genre]> = [
  // "companies" is how Chrome heard "comedies" in the first mic test.
  ['comedy', 'comedy'], ['comedies', 'comedy'], ['funny', 'comedy'], ['companies', 'comedy'],
  ['drama', 'drama'], ['dramas', 'drama'],
  ['thriller', 'thriller'], ['thrillers', 'thriller'],
  ['sci fi', 'sci-fi'], ['scifi', 'sci-fi'], ['science fiction', 'sci-fi'],
  ['documentary', 'documentary'], ['documentaries', 'documentary'], ['docs', 'documentary'],
  ['animation', 'animation'], ['animated', 'animation'], ['cartoon', 'animation'], ['cartoons', 'animation'],
  ['romance', 'romance'], ['romantic', 'romance'], ['romances', 'romance'],
  ['horror', 'horror'], ['scary', 'horror'],
  ['action', 'action'],
  ['family', 'family'], ['kids', 'family'],
].map(([p, g]) => [w(p as string), g as Genre]);

// prettier-ignore
const KIND_WORDS: Array<[string[], TitleKind]> = [
  ['movies', 'movie'], ['movie', 'movie'], ['films', 'movie'], ['film', 'movie'],
  ['tv shows', 'series'], ['tv series', 'series'], ['shows', 'series'], ['series', 'series'],
].map(([p, k]) => [w(p as string), k as TitleKind]);

export interface ParseOptions {
  /** True for the final transcript; false while the user is still speaking. */
  final: boolean;
}

export interface ParseResult {
  intents: Intent[];
  /** Words that matched nothing, so the UI can say what it ignored. */
  unknown: string[];
}

export function parse(text: string, vocab: Vocabulary, opts: ParseOptions): Intent[] {
  return parseDetailed(text, vocab, opts).intents;
}

export function parseDetailed(text: string, vocab: Vocabulary, opts: ParseOptions): ParseResult {
  const tokens = tokenize(text);
  const lastOpen = !opts.final;
  const out: Intent[] = [];
  const unknown: string[] = [];

  let find: { filter: FindFilter; replace: boolean; confidence: number } | null = null;
  let findVerb = false;
  let goVerb = false;
  /** An unknown word after "play"/"go" means we did not understand what to play, so go is dropped. */
  let unknownAfterGo = false;
  let personCue = false;

  const addFind = (part: FindFilter, confidence: number, replace = false) => {
    find ??= { filter: {}, replace: false, confidence: 1 };
    const f = find.filter;
    if (part.genres) f.genres = [...new Set([...(f.genres ?? []), ...part.genres])];
    if (part.decade !== undefined) f.decade = part.decade;
    if (part.kind) f.kind = part.kind;
    if (part.person) f.person = part.person;
    if (part.titleQuery) f.titleQuery = part.titleQuery;
    find.replace ||= replace;
    find.confidence = Math.min(find.confidence, confidence);
  };
  const flushFind = () => {
    if (!find) return;
    out.push({
      kind: 'find',
      filter: find.filter,
      replace: find.replace || findVerb,
      confidence: find.confidence,
      safety: 'safe',
    });
    find = null;
  };
  const flushClause = () => {
    flushFind();
    if (goVerb && !unknownAfterGo) out.push({ kind: 'go', confidence: FULL, safety: 'unsafe' });
    goVerb = false;
    unknownAfterGo = false;
    findVerb = false;
    personCue = false;
  };

  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i] as string;
    const next = tokens[i + 1];

    // 0. Player: seeking ("skip 30 seconds", "back a bit") and subtitles ("subtitles on, Spanish").
    const seek = matchSeek(tokens, i);
    if (seek) {
      flushClause();
      out.push({ kind: 'seek', seconds: seek.seconds, confidence: FULL, safety: 'safe' });
      i += seek.consumed;
      continue;
    }
    const subs = matchSubtitles(tokens, i, lastOpen);
    if (subs) {
      flushClause();
      out.push({ kind: 'subtitles', choice: subs.choice, confidence: FULL, safety: 'safe' });
      i += subs.consumed;
      continue;
    }

    // 1. Ordinals: "second", "2nd", "number two", and "No. 2" (which tokenizes as "no 2").
    if (
      ORDINALS[tok] !== undefined ||
      ((tok === 'number' || tok === 'no') && /^\d/.test(next ?? ''))
    ) {
      const n = ORDINALS[tok] ?? Number(next);
      let consumed = ORDINALS[tok] !== undefined ? 1 : 2;
      if (ORDINAL_TAIL.has(tokens[i + consumed] ?? '')) consumed++;
      flushFind();
      out.push({ kind: 'pick', target: n, confidence: FULL, safety: 'safe' });
      i += consumed;
      continue;
    }
    if (tok === 'number' && numberValue(next) !== undefined) {
      flushFind();
      out.push({
        kind: 'pick',
        target: numberValue(next) as number,
        confidence: FULL,
        safety: 'safe',
      });
      i += 2;
      continue;
    }

    // 2. Fixed phrases (corrections, navigation, verbs, filler), longest first.
    const phrase = PHRASES.find(([p]) => matchSeq(tokens, i, p, false)?.quality === 'full');
    if (phrase) {
      const [words, action] = phrase;
      i += words.length;
      switch (action.type) {
        case 'intent':
          if (action.intent.kind === 'pick') flushFind();
          else flushClause();
          out.push({ ...action.intent });
          break;
        case 'reset':
          addFind({}, FULL, true);
          break;
        case 'go-verb':
          goVerb = true;
          unknownAfterGo = false;
          break;
        case 'find-verb':
          // A second "show …" in one utterance starts a new search: the last one wins.
          flushFind();
          findVerb = true;
          break;
        case 'person-cue':
          personCue = true;
          break;
        case 'filler':
          break;
      }
      continue;
    }

    // 3. Decades: "90s", "1990s", "nineties", "two thousands"; "ninet…" while speaking.
    const decade = matchDecade(tokens, i, lastOpen);
    if (decade) {
      addFind({ decade: decade.value }, decade.confidence);
      i += decade.consumed;
      continue;
    }

    // 4. Genres, with prefix matching on the last word while speaking.
    const genre = matchBest(tokens, i, GENRE_SYNONYMS, lastOpen);
    if (genre) {
      addFind({ genres: [genre.value] }, genre.confidence);
      i += genre.consumed;
      continue;
    }

    // 5. Kind: movies or series (full words only).
    const kind = KIND_WORDS.find(([p]) => matchSeq(tokens, i, p, false)?.quality === 'full');
    if (kind) {
      addFind({ kind: kind[1] }, FULL);
      i += kind[0].length;
      continue;
    }

    // 6. People: a full name anywhere, or a unique prefix after "with" / "starring".
    const person = matchBest(
      tokens,
      i,
      vocab.people.map((p) => [p.words, p.name] as [string[], string]),
      lastOpen && personCue,
    );
    if (person) {
      addFind({ person: person.value }, person.confidence);
      personCue = false;
      i += person.consumed;
      continue;
    }

    // 7. Titles: a run of non-keyword words that matches at least one title.
    let end = i;
    while (end < tokens.length && !KEYWORDS.has(tokens[end] as string)) end++;
    const run = tokens.slice(i, end);
    const reachesEnd = end === tokens.length;
    const query = run.join(' ');
    if (
      run.length > 0 &&
      query.length >= MIN_PREFIX &&
      vocab.titles.some((t) => titleMatchesQuery(t, run, lastOpen && reachesEnd))
    ) {
      const exact = vocab.titles.some((t) => t.join(' ') === query);
      const confidence = exact ? FULL : goVerb || findVerb ? VERB_TITLE : PARTIAL;
      addFind({ titleQuery: query }, confidence, true);
      i = end;
      continue;
    }

    // 8. Names heard slightly differently ("Thomas Castle" for "Tomas Castell").
    const fuzzyPerson = matchFuzzy(
      tokens,
      i,
      vocab.people.map((p) => [p.words, p.name] as [string[], string]),
      lastOpen,
    );
    if (fuzzyPerson) {
      addFind({ person: fuzzyPerson.value }, FUZZY);
      i += fuzzyPerson.consumed;
      continue;
    }
    const fuzzyTitle = matchFuzzy(
      tokens,
      i,
      vocab.titles.map((t) => [t, t.join(' ')] as [string[], string]),
      lastOpen,
    );
    if (fuzzyTitle) {
      addFind({ titleQuery: fuzzyTitle.value }, FUZZY, true);
      i += fuzzyTitle.consumed;
      continue;
    }

    // Unknown word: skip it, but remember it.
    unknown.push(tok);
    if (goVerb) unknownAfterGo = true;
    i++;
  }

  flushClause();
  return { intents: out, unknown };
}

const FUZZY = 0.7;

/** Seconds a seek moves when no amount is said. */
const DEFAULT_SEEK = 10;

/** Seek words and their direction. `needsAmount`: alone they mean something else ("back" is undo). */
const SEEK_LEADS: Record<string, { sign: 1 | -1; needsAmount?: boolean }> = {
  skip: { sign: 1 },
  'skip ahead': { sign: 1 },
  'skip forward': { sign: 1 },
  'skip back': { sign: -1 },
  'skip backward': { sign: -1 },
  forward: { sign: 1 },
  'fast forward': { sign: 1 },
  'go forward': { sign: 1, needsAmount: true },
  'jump ahead': { sign: 1 },
  'jump forward': { sign: 1 },
  'jump back': { sign: -1 },
  rewind: { sign: -1 },
  back: { sign: -1, needsAmount: true },
  'go back': { sign: -1, needsAmount: true },
};
const SEEK_LEAD_LIST = Object.entries(SEEK_LEADS)
  .map(([p, v]) => [w(p), v] as const)
  .sort((a, b) => b[0].length - a[0].length);

// prettier-ignore
const SMALL_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60 };

/** "30", "thirty", "twenty five", "a" (as in "a minute"). Up to sixty in words. */
function matchNumber(tokens: string[], i: number): { value: number; consumed: number } | null {
  const tok = tokens[i];
  if (tok === undefined) return null;
  if (/^\d{1,4}$/.test(tok)) return { value: Number(tok), consumed: 1 };
  if (tok === 'a' || tok === 'an') return { value: 1, consumed: 1 };
  const small = SMALL_NUMBERS[tok];
  if (small !== undefined) return { value: small, consumed: 1 };
  const tens = TENS[tok];
  if (tens !== undefined) {
    const ones = SMALL_NUMBERS[tokens[i + 1] ?? ''];
    if (ones !== undefined && ones < 10) return { value: tens + ones, consumed: 2 };
    return { value: tens, consumed: 1 };
  }
  return null;
}

const SECONDS_UNITS = new Set(['second', 'seconds', 'sec', 'secs', 's']);
const MINUTES_UNITS = new Set(['minute', 'minutes', 'min', 'mins']);

/** An amount of time: "30 seconds", "two minutes", "a minute", "half a minute", "a bit". */
function matchAmount(
  tokens: string[],
  i: number,
  allowBare: boolean,
): { seconds: number; consumed: number } | null {
  const at = (k: number) => tokens[i + k];
  if (at(0) === 'half' && (at(1) === 'a' || at(1) === 'an') && MINUTES_UNITS.has(at(2) ?? ''))
    return { seconds: 30, consumed: 3 };
  if (at(0) === 'a' && at(1) === 'little' && at(2) === 'bit')
    return { seconds: DEFAULT_SEEK, consumed: 3 };
  if (at(0) === 'a' && (at(1) === 'bit' || at(1) === 'little'))
    return { seconds: DEFAULT_SEEK, consumed: 2 };
  if (at(0) === 'a' && at(1) === 'few' && SECONDS_UNITS.has(at(2) ?? ''))
    return { seconds: DEFAULT_SEEK, consumed: 3 };
  const n = matchNumber(tokens, i);
  if (!n) return null;
  const unit = at(n.consumed);
  if (unit && MINUTES_UNITS.has(unit)) return { seconds: n.value * 60, consumed: n.consumed + 1 };
  if (unit && SECONDS_UNITS.has(unit)) return { seconds: n.value, consumed: n.consumed + 1 };
  // A bare number ("skip 30") means seconds, but "a" alone is not an amount.
  if (allowBare && at(0) !== 'a' && at(0) !== 'an')
    return { seconds: n.value, consumed: n.consumed };
  return null;
}

function matchSeek(tokens: string[], i: number): { seconds: number; consumed: number } | null {
  for (const [seq, lead] of SEEK_LEAD_LIST) {
    if (matchSeq(tokens, i, seq, false)?.quality !== 'full') continue;
    let k = i + seq.length;
    if (tokens[k] === 'by') k++;
    const amount = matchAmount(tokens, k, !lead.needsAmount);
    if (amount) return { seconds: lead.sign * amount.seconds, consumed: k + amount.consumed - i };
    if (lead.needsAmount) continue;
    return { seconds: lead.sign * DEFAULT_SEEK, consumed: seq.length };
  }
  return null;
}

const SUBTITLE_WORDS = ['subtitles', 'subtitle', 'captions', 'caption', 'subs'];
// Languages people may ask for that the player does not have.
// prettier-ignore
const OTHER_LANGUAGES = [
  'italian', 'portuguese', 'persian', 'farsi', 'arabic', 'chinese', 'japanese', 'korean',
  'russian', 'hindi', 'dutch', 'turkish', 'polish', 'swedish',
];
const SUBTITLE_GLUE = new Set([
  'turn',
  'switch',
  'put',
  'show',
  'the',
  'on',
  'off',
  'in',
  'to',
  'please',
  'with',
]);

/**
 * A run of subtitle words: "subtitles on", "subtitles on, Spanish", "Spanish subtitles",
 * "turn off the captions". The run must contain a subtitle word. While speaking, the
 * last word may be a prefix of "subtitles" or of a language.
 */
function matchSubtitles(
  tokens: string[],
  i: number,
  lastOpen: boolean,
): { choice: SubtitleChoice; consumed: number } | null {
  let k = i;
  let hasSubtitleWord = false;
  let off = false;
  let language: Language | null = null;
  let other: string | null = null;
  while (k < tokens.length) {
    const tok = tokens[k] as string;
    const isLast = k === tokens.length - 1 && lastOpen;
    const prefixOf = (words: readonly string[]) =>
      isLast && tok.length >= 3 ? words.filter((word) => word.startsWith(tok)) : [];
    if (SUBTITLE_WORDS.includes(tok) || (tok.length >= 4 && prefixOf(SUBTITLE_WORDS).length > 0)) {
      hasSubtitleWord = true;
    } else if ((LANGUAGES as readonly string[]).includes(tok)) {
      language = tok as Language;
    } else if (prefixOf(LANGUAGES).length === 1) {
      language = prefixOf(LANGUAGES)[0] as Language;
    } else if (OTHER_LANGUAGES.includes(tok)) {
      other = tok;
    } else if (SUBTITLE_GLUE.has(tok)) {
      if (tok === 'off') off = true;
    } else {
      break;
    }
    k++;
  }
  if (!hasSubtitleWord) return null;
  const choice = off ? 'off' : language ? language : other ? { unsupported: other } : 'on';
  return { choice, consumed: k - i };
}

/**
 * Matches a window of whole, non-keyword words against names in the table, allowing
 * small spelling differences: at most one edit per four letters. Only a single best
 * match counts. The last word is skipped while the user is still speaking.
 */
function matchFuzzy<T>(
  tokens: string[],
  i: number,
  table: Array<[string[], T]>,
  lastOpen: boolean,
): { value: T; consumed: number } | null {
  let best: { value: T; consumed: number; distance: number } | null = null;
  let tie = false;
  for (const [seq, value] of table) {
    const end = i + seq.length;
    if (end > tokens.length || (lastOpen && end === tokens.length)) continue;
    const window = tokens.slice(i, end);
    if (window.some((t) => KEYWORDS.has(t))) continue;
    const heard = window.join(' ');
    const want = seq.join(' ');
    if (heard[0] !== want[0]) continue;
    const distance = editDistance(heard, want);
    if (distance > Math.floor(want.length / 4)) continue;
    if (!best || distance < best.distance) {
      best = { value, consumed: seq.length, distance };
      tie = false;
    } else if (distance === best.distance) {
      tie = true;
    }
  }
  return best && !tie ? { value: best.value, consumed: best.consumed } : null;
}

/** Optimal string alignment distance: insertions, deletions, substitutions and swaps. */
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, r) =>
    Array.from({ length: b.length + 1 }, (_, c) => (r === 0 ? c : c === 0 ? r : 0)),
  );
  for (let r = 1; r <= a.length; r++) {
    for (let c = 1; c <= b.length; c++) {
      const cost = a[r - 1] === b[c - 1] ? 0 : 1;
      const row = d[r] as number[];
      const up = d[r - 1] as number[];
      row[c] = Math.min(
        (up[c] as number) + 1,
        (row[c - 1] as number) + 1,
        (up[c - 1] as number) + cost,
      );
      if (r > 1 && c > 1 && a[r - 1] === b[c - 2] && a[r - 2] === b[c - 1]) {
        row[c] = Math.min(row[c] as number, ((d[r - 2] as number[])[c - 2] as number) + 1);
      }
    }
  }
  return (d[a.length] as number[])[b.length] as number;
}

function matchDecade(
  tokens: string[],
  i: number,
  lastOpen: boolean,
): { value: number; consumed: number; confidence: number } | null {
  const tok = tokens[i] as string;
  let m = /^(19[789]0|20[012]0)s$/.exec(tok);
  if (m) return { value: Number(m[1]), consumed: 1, confidence: FULL };
  m = /^([789]0)s$/.exec(tok);
  if (m) return { value: 1900 + Number(m[1]), consumed: 1, confidence: FULL };
  const word = DECADE_WORDS[tok];
  if (word) return { value: word, consumed: 1, confidence: FULL };
  if (tok === 'two' && tokens[i + 1] === 'thousands')
    return { value: 2000, consumed: 2, confidence: FULL };
  const isLast = i === tokens.length - 1;
  if (lastOpen && isLast && tok.length >= 4) {
    const hit = Object.entries(DECADE_WORDS).find(([word]) => word.startsWith(tok));
    if (hit) return { value: hit[1], consumed: 1, confidence: PARTIAL };
  }
  return null;
}

/** Longest full match wins; otherwise a partial match counts only if it points to one value. */
function matchBest<T>(
  tokens: string[],
  i: number,
  table: Array<[string[], T]>,
  lastOpen: boolean,
): { value: T; consumed: number; confidence: number } | null {
  let bestFull: { value: T; consumed: number } | null = null;
  const partials = new Map<T, number>();
  for (const [seq, value] of table) {
    const m = matchSeq(tokens, i, seq, lastOpen);
    if (!m) continue;
    if (m.quality === 'full') {
      if (!bestFull || m.consumed > bestFull.consumed) bestFull = { value, consumed: m.consumed };
    } else {
      partials.set(value, Math.max(partials.get(value) ?? 0, m.consumed));
    }
  }
  if (bestFull) return { ...bestFull, confidence: FULL };
  if (partials.size === 1) {
    const [value, consumed] = [...partials][0] as [T, number];
    return { value, consumed, confidence: PARTIAL };
  }
  return null;
}

/** Words that end an open title query. */
const KEYWORDS = new Set<string>([
  ...PHRASES.map(([p]) => p[0] as string),
  ...Object.keys(ORDINALS),
  'number',
  ...Object.keys(DECADE_WORDS),
  ...GENRE_SYNONYMS.map(([p]) => p[0] as string),
  ...KIND_WORDS.map(([p]) => p[0] as string),
  ...Object.keys(SEEK_LEADS).map((p) => p.split(' ')[0] as string),
  ...SUBTITLE_WORDS,
  ...LANGUAGES,
  ...OTHER_LANGUAGES,
]);
