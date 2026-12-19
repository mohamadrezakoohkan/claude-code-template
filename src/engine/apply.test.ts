import { describe, expect, it } from 'vitest';
import { createCatalog } from '../catalog/catalog';
import { buildVocabulary, parse } from '../intent/parse';
import { applyIntents } from './apply';
import { applyKey } from './keys';
import { initialSnapshot, selectResults, type Snapshot } from './state';

const catalog = createCatalog();
const vocab = buildVocabulary(catalog);

function commit(snap: Snapshot, text: string): Snapshot {
  return applyIntents(snap, parse(text, vocab, { final: true }), catalog, 'commit').snapshot;
}

function preview(snap: Snapshot, text: string) {
  return applyIntents(snap, parse(text, vocab, { final: false }), catalog, 'preview');
}

const comedies90s = selectResults(catalog, { genres: ['comedy'], decade: 1990 });

describe('selectResults', () => {
  it('filters by genre and decade', () => {
    expect(comedies90s.length).toBeGreaterThanOrEqual(3);
    for (const t of comedies90s) {
      expect(t.genres).toContain('comedy');
      expect(t.year).toBeGreaterThanOrEqual(1990);
      expect(t.year).toBeLessThan(2000);
    }
  });

  it('puts an exact title match first', () => {
    expect(selectResults(catalog, { titleQuery: 'night harbor' })[0]?.name).toBe('Night Harbor');
  });
});

describe('preview', () => {
  it('applies safe intents and holds back go', () => {
    const r = preview(initialSnapshot, 'play night harbor');
    expect(r.snapshot.state.screen).toBe('browse');
    expect(r.snapshot.state.filter.titleQuery).toBe('night harbor');
    expect(r.pending.map((i) => i.kind)).toEqual(['go']);
  });

  it('does not change the base snapshot', () => {
    const base = commit(initialSnapshot, 'show comedies');
    const before = JSON.stringify(base);
    preview(base, 'no, the second one');
    expect(JSON.stringify(base)).toBe(before);
  });

  it('holds back a search while playing, because it would leave the player', () => {
    const playing = commit(initialSnapshot, 'play night harbor');
    const r = preview(playing, 'show comedies');
    expect(r.snapshot.state.screen).toBe('player');
    expect(r.pending.map((i) => i.kind)).toEqual(['find']);
  });
});

describe('commit and undo', () => {
  it('finds, picks and plays', () => {
    let s = commit(initialSnapshot, 'show comedies from the nineties the second one');
    expect(s.state.focus).toBe(1);
    s = commit(s, 'play');
    expect(s.state.screen).toBe('player');
    expect(s.state.playingId).toBe(comedies90s[1]?.id);
  });

  it('"no" after play returns to the results with the same title focused', () => {
    let s = commit(initialSnapshot, 'show comedies from the nineties the second one');
    s = commit(s, 'play');
    s = commit(s, 'no');
    expect(s.state.screen).toBe('browse');
    expect(s.state.focus).toBe(1);
  });

  it('"no, the other one" after play plays the next title', () => {
    let s = commit(initialSnapshot, 'show comedies from the nineties');
    s = commit(s, 'play the second one');
    s = commit(s, 'no, the other one');
    expect(s.state.screen).toBe('player');
    expect(s.state.playingId).toBe(comedies90s[2]?.id);
  });

  it('"no, the other one" previews the next title and waits to play it', () => {
    let s = commit(initialSnapshot, 'show comedies from the nineties');
    s = commit(s, 'play the second one');
    const r = preview(s, 'no the other one');
    expect(r.snapshot.state.screen).toBe('browse');
    expect(r.snapshot.state.focus).toBe(2);
    expect(r.pending.map((i) => i.kind)).toEqual(['go']);
  });

  it('one "no" undoes one utterance', () => {
    let s = commit(initialSnapshot, 'show comedies');
    s = commit(s, 'from the nineties');
    s = commit(s, 'no');
    expect(s.state.filter).toEqual({ genres: ['comedy'] });
    s = commit(s, 'no');
    expect(s.state.filter).toEqual({});
  });

  it('ignores "no" when there is nothing to undo', () => {
    const r = applyIntents(initialSnapshot, parse('no', vocab, { final: true }), catalog, 'commit');
    expect(r.applied).toEqual([]);
    expect(r.ignored).toHaveLength(1);
  });

  it('ignores a pick beyond the results', () => {
    const s = commit(initialSnapshot, 'play night harbor');
    const r = applyIntents(s, parse('the tenth one', vocab, { final: true }), catalog, 'commit');
    expect(r.snapshot.state.screen).toBe('player');
  });
});

describe('stop', () => {
  it('leaves the player and keeps the results', () => {
    const playing = commit(initialSnapshot, 'play night harbor');
    const s = commit(playing, 'stop playing');
    expect(s.state.screen).toBe('browse');
    expect(s.state.filter.titleQuery).toBe('night harbor');
    expect(commit(s, 'no').state.screen).toBe('player');
  });

  it('waits for release while held', () => {
    const playing = commit(initialSnapshot, 'play night harbor');
    expect(preview(playing, 'stop').pending.map((i) => i.kind)).toEqual(['stop']);
  });

  it('does nothing outside the player', () => {
    const r = applyIntents(
      initialSnapshot,
      parse('stop', vocab, { final: true }),
      catalog,
      'commit',
    );
    expect(r.applied).toEqual([]);
  });
});

describe('help', () => {
  it('opens with "help" and closes with the next action', () => {
    let s = commit(initialSnapshot, 'help');
    expect(s.state.help).toBe(true);
    s = commit(s, 'show comedies');
    expect(s.state.help).toBe(false);
    expect(s.state.filter).toEqual({ genres: ['comedy'] });
  });

  it('closes on any key without doing anything else', () => {
    const s = applyKey(commit(initialSnapshot, 'help'), 'ok', catalog);
    expect(s.state.help).toBe(false);
    expect(s.state.screen).toBe('browse');
  });
});

describe('remote keys', () => {
  it('moves focus in the grid and stops at the row edge', () => {
    let s = applyKey(initialSnapshot, 'right', catalog);
    expect(s.state.focus).toBe(1);
    s = applyKey(s, 'down', catalog);
    expect(s.state.focus).toBe(7);
    s = applyKey(applyKey(initialSnapshot, 'left', catalog), 'up', catalog);
    expect(s.state.focus).toBe(0);
  });

  it('plays with OK and comes back with Back', () => {
    let s = applyKey(initialSnapshot, 'ok', catalog);
    expect(s.state.screen).toBe('player');
    s = applyKey(s, 'back', catalog);
    expect(s.state.screen).toBe('browse');
  });
});
