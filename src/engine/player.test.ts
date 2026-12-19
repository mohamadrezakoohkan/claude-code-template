import { describe, expect, it } from 'vitest';
import { createCatalog } from '../catalog/catalog';
import { buildVocabulary, parse } from '../intent/parse';
import { applyIntents } from './apply';
import { applyKey } from './keys';
import { durationSec, nextEpisode, positionAt } from './player';
import { initialSnapshot, type Snapshot } from './state';

const catalog = createCatalog();
const vocab = buildVocabulary(catalog);
const T0 = 1_000_000;

const commit = (snap: Snapshot, text: string, now: number) =>
  applyIntents(snap, parse(text, vocab, { final: true }), catalog, 'commit', now).snapshot;
const preview = (snap: Snapshot, text: string, now: number) =>
  applyIntents(snap, parse(text, vocab, { final: false }), catalog, 'preview', now);

const movie = catalog.titles.find((t) => t.name === 'Night Harbor')!;
const series = catalog.titles.find((t) => t.kind === 'series' && (t.episodes ?? 0) > 9)!;

/** Starts playing a title at T0. */
function playing(name: string): Snapshot {
  return commit(initialSnapshot, `play ${name}`, T0);
}

const pos = (s: Snapshot, now: number) =>
  positionAt(s.state.player, catalog.byId.get(s.state.playingId!)!, now);

describe('playback clock', () => {
  it('moves on while playing and stops when paused', () => {
    let s = playing('night harbor');
    expect(s.state.screen).toBe('player');
    expect(pos(s, T0 + 5000)).toBe(5);
    s = commit(s, 'pause', T0 + 5000);
    expect(pos(s, T0 + 60000)).toBe(5);
    s = commit(s, 'resume', T0 + 60000);
    expect(pos(s, T0 + 62000)).toBe(7);
  });

  it('seeks from the current position and clamps to the title', () => {
    let s = playing('night harbor');
    s = commit(s, 'skip 30 seconds', T0 + 10000);
    expect(pos(s, T0 + 10000)).toBe(40);
    s = commit(s, 'go back 2 minutes', T0 + 10000);
    expect(pos(s, T0 + 10000)).toBe(0);
    s = commit(s, 'skip 500 minutes', T0 + 10000);
    expect(pos(s, T0 + 20000)).toBe(durationSec(movie));
  });

  it('previews a seek live, measured from the time the button went down', () => {
    const s = playing('night harbor');
    const r = preview(s, 'skip 30 sec', T0 + 10000);
    expect(r.pending).toEqual([]);
    expect(pos(r.snapshot, T0 + 10000)).toBe(40);
  });

  it('"no" undoes a seek and resumes from the old position', () => {
    let s = playing('night harbor');
    s = commit(s, 'skip 30 seconds', T0 + 10000);
    s = commit(s, 'no', T0 + 20000);
    expect(s.state.screen).toBe('player');
    expect(pos(s, T0 + 20000)).toBe(10);
  });
});

describe('volume', () => {
  it('previews each "louder" from the base, never adding twice', () => {
    const s = playing('night harbor');
    // The same partial text arrives several times; each preview starts from the base.
    expect(preview(s, 'louder', T0).snapshot.state.player.volume).toBe(60);
    expect(preview(s, 'louder', T0).snapshot.state.player.volume).toBe(60);
    expect(preview(s, 'louder louder', T0).snapshot.state.player.volume).toBe(70);
    expect(preview(s, 'louder louder louder ok', T0).snapshot.state.player.volume).toBe(80);
  });

  it('clamps to 0–100 and one "no" undoes the whole utterance', () => {
    let s = playing('night harbor');
    s = commit(s, 'louder louder louder louder louder louder louder', T0);
    expect(s.state.player.volume).toBe(100);
    s = commit(s, 'no', T0);
    expect(s.state.player.volume).toBe(50);
  });

  it('sets mute, and "louder" while muted turns the sound back on', () => {
    let s = playing('night harbor');
    s = commit(s, 'mute', T0);
    expect(s.state.player.muted).toBe(true);
    expect(commit(s, 'mute', T0).state.player.muted).toBe(true);
    s = commit(s, 'louder', T0);
    expect(s.state.player).toMatchObject({ muted: false, volume: 60 });
  });

  it('does nothing on the browse screen', () => {
    const r = applyIntents(
      initialSnapshot,
      parse('louder', vocab, { final: true }),
      catalog,
      'commit',
      T0,
    );
    expect(r.applied).toEqual([]);
  });
});

describe('next episode', () => {
  it('is held back until release, then plays the next episode from the start', () => {
    let s = playing(series.name.toLowerCase());
    expect(preview(s, 'next episode', T0 + 5000).pending).toHaveLength(1);
    s = commit(s, 'next episode', T0 + 5000);
    expect(s.state.player).toMatchObject({ season: 1, episode: 2, position: 0, playing: true });
  });

  it('"no" returns to the previous episode, position and paused state', () => {
    let s = playing(series.name.toLowerCase());
    s = commit(s, 'pause', T0 + 5000);
    s = commit(s, 'next episode', T0 + 9000);
    s = commit(s, 'no', T0 + 20000);
    expect(s.state.player).toMatchObject({ episode: 1, position: 5, playing: false });
  });

  it('goes from the last episode of a season to the next season', () => {
    const p = { ...playing(series.name.toLowerCase()).state.player, episode: 8 };
    expect(nextEpisode(p, series)).toEqual({ season: 2, episode: 1 });
  });

  it('does nothing on a movie or after the last episode', () => {
    expect(commit(playing('night harbor'), 'next episode', T0).state.player.episode).toBe(1);
    const last = { ...playing(series.name.toLowerCase()).state.player, season: 9, episode: 8 };
    expect(nextEpisode(last, series)).toBeNull();
  });
});

describe('subtitles', () => {
  it('previews a language live and "on" brings back the last one', () => {
    let s = playing('night harbor');
    const r = preview(s, 'subtitles on spa', T0);
    expect(r.snapshot.state.player.subtitles).toBe('spanish');
    s = commit(s, 'subtitles on, Spanish', T0);
    s = commit(s, 'subtitles off', T0);
    expect(s.state.player.subtitles).toBeNull();
    s = commit(s, 'subtitles on', T0);
    expect(s.state.player.subtitles).toBe('spanish');
  });

  it('changes nothing for a language the player does not have', () => {
    const s = playing('night harbor');
    const r = applyIntents(
      s,
      parse('subtitles in Italian', vocab, { final: true }),
      catalog,
      'commit',
      T0,
    );
    expect(r.applied).toEqual([]);
    expect(r.ignored).toHaveLength(1);
  });

  it('keeps volume and subtitles for the next title', () => {
    let s = playing('night harbor');
    s = commit(s, 'louder subtitles french', T0);
    s = commit(s, 'stop', T0);
    s = commit(s, `play ${series.name.toLowerCase()}`, T0);
    expect(s.state.player).toMatchObject({ volume: 60, subtitles: 'french', position: 0 });
  });
});

describe('remote keys on the player', () => {
  it('seek, change volume and pause, without touching the undo stack', () => {
    let s = playing('night harbor');
    const undo = s.undo;
    s = applyKey(s, 'right', catalog, T0 + 1000);
    expect(pos(s, T0 + 1000)).toBe(11);
    s = applyKey(s, 'up', catalog, T0 + 1000);
    expect(s.state.player.volume).toBe(60);
    s = applyKey(s, 'ok', catalog, T0 + 1000);
    expect(s.state.player.playing).toBe(false);
    expect(s.undo).toBe(undo);
  });

  it('Back leaves the player and does not undo', () => {
    let s = playing('night harbor');
    s = commit(s, 'louder', T0);
    s = applyKey(s, 'back', catalog, T0);
    expect(s.state.screen).toBe('browse');
    expect(s.state.player.volume).toBe(60);
  });
});
