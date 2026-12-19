import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCatalog } from '../catalog/catalog';
import { ScriptedSpeechSource } from '../speech/scripted';
import { Engine } from './engine';
import { selectResults } from './state';

const catalog = createCatalog();

describe('Engine with scripted speech', () => {
  let speech: ScriptedSpeechSource;
  let engine: Engine;

  beforeEach(() => {
    vi.useFakeTimers();
    speech = new ScriptedSpeechSource(100, () => Date.now());
    engine = new Engine(catalog, speech, { finalTimeoutMs: 1000, committedMs: 2000 });
  });

  afterEach(() => {
    engine.dispose();
    vi.useRealTimers();
  });

  it('previews while speaking and commits on release', () => {
    speech.enqueue({
      speechStartAt: 200,
      steps: [
        { at: 400, text: 'show com' },
        { at: 700, text: 'show comedies from the ninet' },
        { at: 1000, text: 'show comedies from the nineties the second one' },
      ],
    });

    engine.pressTalk();
    expect(engine.getView().phase).toBe('listening');

    vi.advanceTimersByTime(400);
    let view = engine.getView();
    expect(view.phase).toBe('previewing');
    expect(view.isPreview).toBe(true);
    expect(view.state.filter.genres).toEqual(['comedy']);

    vi.advanceTimersByTime(600);
    view = engine.getView();
    expect(view.state.filter).toEqual({ genres: ['comedy'], decade: 1990 });
    expect(view.state.focus).toBe(1);

    engine.releaseTalk();
    expect(engine.getView().phase).toBe('committing');
    vi.advanceTimersByTime(100);
    view = engine.getView();
    expect(view.phase).toBe('committed');
    expect(view.isPreview).toBe(false);
    expect(view.state.focus).toBe(1);
    expect(view.canUndo).toBe(true);

    vi.advanceTimersByTime(2000);
    expect(engine.getView().phase).toBe('idle');
  });

  it('shows go as pending while held and plays on release', () => {
    speech.enqueue({ speechStartAt: 100, steps: [{ at: 300, text: 'play night harbor' }] });
    engine.pressTalk();
    vi.advanceTimersByTime(300);
    expect(engine.getView().pending.map((i) => i.kind)).toEqual(['go']);
    expect(engine.getView().state.screen).toBe('browse');

    engine.releaseTalk();
    vi.advanceTimersByTime(100);
    expect(engine.getView().state.screen).toBe('player');
    expect(engine.getView().playing?.name).toBe('Night Harbor');
  });

  it('reverts the preview when the final text does not confirm it', () => {
    speech.enqueue({ speechStartAt: 100, steps: [{ at: 300, text: 'show com' }] });
    engine.pressTalk();
    vi.advanceTimersByTime(300);
    expect(engine.getView().state.filter.genres).toEqual(['comedy']);

    engine.releaseTalk(); // the final text is "show com", which is not a full word
    vi.advanceTimersByTime(100);
    const view = engine.getView();
    expect(view.state.filter).toEqual({});
    // Something was heard, so the UI says it was not understood.
    expect(view.phase).toBe('committed');
    expect(view.lastCommit).toEqual({
      text: 'show com',
      applied: [],
      ignored: [],
      unknown: ['com'],
    });
    vi.advanceTimersByTime(2000);
    expect(engine.getView().phase).toBe('idle');
  });

  it('goes back to idle at once when nothing was heard', () => {
    speech.enqueue({ speechStartAt: 100, steps: [] });
    engine.pressTalk();
    engine.releaseTalk();
    vi.advanceTimersByTime(100);
    expect(engine.getView().phase).toBe('idle');
  });

  it('arrow keys while holding change what "that one" points to', () => {
    speech.enqueue({ speechStartAt: 100, steps: [{ at: 300, text: 'play that one' }] });
    engine.pressTalk();
    engine.key('right');
    engine.key('right');
    vi.advanceTimersByTime(300);
    engine.releaseTalk();
    vi.advanceTimersByTime(100);
    expect(engine.getView().playing?.id).toBe(selectResults(catalog, {})[2]?.id);
  });

  it('commits the last partial if the final text never comes', () => {
    const silent = new ScriptedSpeechSource(100_000, () => Date.now());
    const e = new Engine(catalog, silent, { finalTimeoutMs: 1000 });
    silent.enqueue({ speechStartAt: 100, steps: [{ at: 300, text: 'show thrillers' }] });
    e.pressTalk();
    vi.advanceTimersByTime(300);
    e.releaseTalk();
    vi.advanceTimersByTime(1000);
    expect(e.getView().state.filter).toEqual({ genres: ['thriller'] });
    e.dispose();
  });
});
