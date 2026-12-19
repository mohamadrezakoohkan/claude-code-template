import { describe, expect, it } from 'vitest';
import { createCatalog } from '../catalog/catalog';
import {
  buildVocabulary,
  editDistance,
  FULL,
  parse,
  parseDetailed,
  PARTIAL,
  tokenize,
} from './parse';
import type { Intent } from './types';

const vocab = buildVocabulary(createCatalog());
const partial = (text: string) => parse(text, vocab, { final: false });
const final = (text: string) => parse(text, vocab, { final: true });

/** Drops confidence and safety, to keep expectations short. */
const shape = (intents: Intent[]) =>
  intents.map((i) => {
    const { confidence: _c, safety: _s, ...rest } = i;
    return rest;
  });

describe('tokenize', () => {
  it('lower-cases, drops apostrophes and splits hyphens', () => {
    expect(tokenize("No, the 90's Sci-Fi!")).toEqual(['no', 'the', '90s', 'sci', 'fi']);
  });
});

describe('find', () => {
  it('merges genre and decade into one find, replaced because of the verb', () => {
    expect(shape(final('show comedies from the nineties'))).toEqual([
      { kind: 'find', filter: { genres: ['comedy'], decade: 1990 }, replace: true },
    ]);
  });

  it('refines without a verb', () => {
    expect(shape(final('from the 90s'))).toEqual([
      { kind: 'find', filter: { decade: 1990 }, replace: false },
    ]);
  });

  it.each([
    ['1990s', 1990],
    ['eighties', 1980],
    ['the 2000s', 2000],
    ['two thousands', 2000],
  ])('reads the decade in "%s"', (text, decade) => {
    expect(final(text)[0]).toMatchObject({ kind: 'find', filter: { decade } });
  });

  it('matches a cut-off genre word while speaking, with lower confidence', () => {
    const [intent] = partial('show com');
    expect(intent).toMatchObject({ kind: 'find', filter: { genres: ['comedy'] } });
    expect(intent?.confidence).toBe(PARTIAL);
  });

  it('does not prefix-match a genre in the final text', () => {
    expect(final('show com')).toEqual([]);
  });

  it('matches a cut-off decade word while speaking', () => {
    expect(partial('comedies from the ninet')[0]).toMatchObject({
      filter: { genres: ['comedy'], decade: 1990 },
      confidence: PARTIAL,
    });
  });

  it('reads two-word genres and synonyms', () => {
    expect(final('science fiction')[0]).toMatchObject({ filter: { genres: ['sci-fi'] } });
    expect(final('sci-fi')[0]).toMatchObject({ filter: { genres: ['sci-fi'] } });
    expect(final('something funny')[0]).toMatchObject({ filter: { genres: ['comedy'] } });
  });

  it('reads kind and person', () => {
    expect(shape(final('movies with Ana Ruiz'))).toEqual([
      { kind: 'find', filter: { kind: 'movie', person: 'Ana Ruiz' }, replace: false },
    ]);
  });

  it('resets the filter', () => {
    expect(shape(final('show everything'))).toEqual([{ kind: 'find', filter: {}, replace: true }]);
  });
});

describe('titles', () => {
  it('narrows by title words while speaking', () => {
    expect(shape(partial('play night har'))).toEqual([
      { kind: 'find', filter: { titleQuery: 'night har' }, replace: true },
      { kind: 'go' },
    ]);
  });

  it('gives an exact title full confidence', () => {
    const [find, go] = final('play Night Harbor');
    expect(find).toMatchObject({ filter: { titleQuery: 'night harbor' }, confidence: FULL });
    expect(go).toMatchObject({ kind: 'go', safety: 'unsafe' });
  });

  it('does not play when the words after "play" are not understood', () => {
    expect(parseDetailed('play banana', vocab, { final: true })).toEqual({
      intents: [],
      unknown: ['banana'],
    });
    // Heard in the first mic test: "go" fired and played a random title.
    expect(parseDetailed('Go Category', vocab, { final: true })).toEqual({
      intents: [],
      unknown: ['category'],
    });
  });

  it('still plays with filler words', () => {
    expect(shape(final('play it'))).toEqual([{ kind: 'go' }]);
  });

  it('matches a title heard with a small spelling difference', () => {
    expect(final('play Night Harbour')[0]).toMatchObject({
      filter: { titleQuery: 'night harbor' },
    });
  });
});

describe('pick and go', () => {
  it('puts go after the pick', () => {
    expect(shape(final('play the second one'))).toEqual([
      { kind: 'pick', target: 2 },
      { kind: 'go' },
    ]);
  });

  it.each([
    ['the 2nd one', 2],
    ['number three', 3],
    ['number 4', 4],
    ['No. 5', 5],
    ['the last one', 'last'],
    ['that one', 'focused'],
  ])('reads "%s"', (text, target) => {
    expect(final(text)[0]).toMatchObject({ kind: 'pick', target });
  });

  it('keeps the find before the pick', () => {
    expect(shape(final('show comedies from the nineties the second one'))).toEqual([
      { kind: 'find', filter: { genres: ['comedy'], decade: 1990 }, replace: true },
      { kind: 'pick', target: 2 },
    ]);
  });
});

describe('corrections and navigation', () => {
  it('reads "no, the other one"', () => {
    expect(shape(final('No, the other one.'))).toEqual([
      { kind: 'correct', action: 'reject' },
      { kind: 'correct', action: 'next' },
    ]);
  });

  it.each([
    ['go back', 'undo'],
    ['back', 'undo'],
    ['undo', 'undo'],
    ['not that one', 'reject'],
    ['previous', 'prev'],
    ['next', 'next'],
  ])('reads "%s" as %s', (text, action) => {
    expect(final(text)).toEqual([{ kind: 'correct', action, confidence: FULL, safety: 'safe' }]);
  });

  it('reads home as unsafe navigation', () => {
    expect(final('go home')).toEqual([
      { kind: 'navigate', to: 'home', confidence: FULL, safety: 'unsafe' },
    ]);
  });
});

// Transcripts from the first real mic test (dev.log, 2026-12-19).
describe('first mic test', () => {
  it.each(['Stop playing', 'stop', 'close it', 'exit', 'stop the movie'])(
    'reads "%s" as stop',
    (text) => {
      expect(shape(final(text))).toEqual([{ kind: 'stop' }]);
    },
  );

  it.each(['Go to home', 'Go back to main', 'go to the main menu', 'home screen'])(
    'reads "%s" as home',
    (text) => {
      expect(shape(final(text))).toEqual([{ kind: 'navigate', to: 'home' }]);
    },
  );

  it('lets a second "show" in one utterance replace the first', () => {
    expect(shape(final('Show movies Show series'))).toEqual([
      { kind: 'find', filter: { kind: 'movie' }, replace: true },
      { kind: 'find', filter: { kind: 'series' }, replace: true },
    ]);
  });

  it('matches a person heard with small spelling differences', () => {
    expect(parseDetailed('Show Thomas Castle movies', vocab, { final: true })).toEqual({
      intents: [
        {
          kind: 'find',
          filter: { person: 'Tomas Castell', kind: 'movie' },
          replace: true,
          confidence: 0.7,
          safety: 'safe',
        },
      ],
      unknown: [],
    });
  });

  it.each(['Help', 'what can I say', 'show help'])('reads "%s" as help', (text) => {
    expect(shape(final(text))).toEqual([{ kind: 'help' }]);
  });

  it('reads "companies" as comedies (how Chrome heard it)', () => {
    expect(final('Show companies from 80s')[0]).toMatchObject({
      filter: { genres: ['comedy'], decade: 1980 },
    });
  });

  it('reports words it ignored', () => {
    expect(parseDetailed('Show Persian movies', vocab, { final: true }).unknown).toEqual([
      'persian',
    ]);
  });

  it('does not fuzzy-match ordinary words', () => {
    expect(parseDetailed("You're playing something", vocab, { final: true }).intents).toEqual([]);
  });
});

describe('editDistance', () => {
  it.each([
    ['tomas', 'thomas', 1],
    ['castle', 'castell', 2],
    ['abc', 'abc', 0],
    ['ab', 'ba', 1],
  ])('%s → %s is %i', (a, b, d) => {
    expect(editDistance(a, b)).toBe(d);
  });
});

describe('player controls', () => {
  it('counts every "louder" as one step', () => {
    expect(shape(final('louder louder louder ok'))).toEqual([
      { kind: 'volume', steps: 1 },
      { kind: 'volume', steps: 1 },
      { kind: 'volume', steps: 1 },
    ]);
    expect(final('much louder')[0]).toMatchObject({ kind: 'volume', steps: 3 });
    expect(final('quieter')[0]).toMatchObject({ kind: 'volume', steps: -1 });
    expect(final('softer')[0]).toMatchObject({ kind: 'volume', steps: -1 });
  });

  it('sets mute instead of toggling it', () => {
    expect(final('mute')[0]).toMatchObject({ kind: 'mute', muted: true });
    expect(final('unmute')[0]).toMatchObject({ kind: 'mute', muted: false });
  });

  it('reads pause and resume', () => {
    expect(final('pause')[0]).toMatchObject({ kind: 'playback', playing: false });
    expect(final('resume')[0]).toMatchObject({ kind: 'playback', playing: true });
  });

  it.each([
    ['skip 30 seconds', 30],
    ['skip', 10],
    ['skip thirty seconds', 30],
    ['skip ahead two minutes', 120],
    ['forward a minute', 60],
    ['skip half a minute', 30],
    ['back a bit', -10],
    ['go back 30 seconds', -30],
    ['rewind', -10],
    ['jump back twenty five seconds', -25],
    ['skip 45', 45],
  ])('reads "%s" as a seek of %i s', (text, seconds) => {
    expect(final(text)).toEqual([expect.objectContaining({ kind: 'seek', seconds })]);
  });

  it('keeps "back" and "go back" as undo without an amount', () => {
    expect(final('back')[0]).toMatchObject({ kind: 'correct', action: 'undo' });
    expect(final('go back')[0]).toMatchObject({ kind: 'correct', action: 'undo' });
    expect(final('go back to main')[0]).toMatchObject({ kind: 'navigate' });
  });

  it('reads next episode, not next', () => {
    expect(final('next episode')).toEqual([
      expect.objectContaining({ kind: 'episode', safety: 'unsafe' }),
    ]);
    expect(final('next')[0]).toMatchObject({ kind: 'correct', action: 'next' });
  });

  it.each([
    ['subtitles on', 'on'],
    ['subtitles on, Spanish', 'spanish'],
    ['Spanish subtitles', 'spanish'],
    ['turn off the subtitles', 'off'],
    ['captions in French', 'french'],
  ])('reads "%s" as subtitles %s', (text, choice) => {
    expect(final(text)).toEqual([expect.objectContaining({ kind: 'subtitles', choice })]);
  });

  it('marks a language the player does not have', () => {
    expect(final('subtitles in Italian')[0]).toMatchObject({
      kind: 'subtitles',
      choice: { unsupported: 'italian' },
    });
  });

  it('matches a cut-off language while speaking', () => {
    expect(partial('subtitles on spa')[0]).toMatchObject({ kind: 'subtitles', choice: 'spanish' });
    expect(partial('subtitles on')[0]).toMatchObject({ kind: 'subtitles', choice: 'on' });
  });

  it('does not treat a lone language as subtitles', () => {
    expect(shape(final('spanish'))).toEqual([]);
  });
});
