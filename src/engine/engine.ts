import type { Catalog, Title } from '../catalog/types';
import { buildVocabulary, parse, parseDetailed, type Vocabulary } from '../intent/parse';
import type { Intent } from '../intent/types';
import type { SpeechEvent, SpeechSource } from '../speech/types';
import { applyIntents } from './apply';
import { applyKey, type RemoteKey } from './keys';
import { initialSnapshot, selectResults, type AppState, type Snapshot } from './state';

/**
 * - idle: nothing happening.
 * - listening: talk button held, nothing understood yet.
 * - previewing: talk button held, the screen shows a preview.
 * - committing: button released, waiting for the final transcript.
 * - committed: just committed; the UI shows what happened and how to undo.
 */
export type Phase = 'idle' | 'listening' | 'previewing' | 'committing' | 'committed';

export interface EngineView {
  phase: Phase;
  /** The state to draw: the preview while talking, otherwise the committed state. */
  state: AppState;
  isPreview: boolean;
  transcript: string;
  /** Unsafe intents that will run on release. */
  pending: Intent[];
  results: Title[];
  focused: Title | undefined;
  playing: Title | undefined;
  canUndo: boolean;
  /**
   * The last commit. `unknown` holds words that matched nothing; `ignored` holds
   * intents that had nothing to act on (for example "next episode" on a movie).
   */
  lastCommit: { text: string; applied: Intent[]; ignored: Intent[]; unknown: string[] } | null;
  error: string | null;
}

export interface EngineOptions {
  /** If no final transcript arrives this long after release, commit the last partial. */
  finalTimeoutMs?: number;
  /** How long the "committed" phase lasts before going back to idle. */
  committedMs?: number;
  /** The clock for player positions. */
  now?: () => number;
}

type Listener = () => void;

/**
 * Connects a speech source to the pure parser and reducer, and owns the timing:
 * button down → listening, each partial → re-parse the whole text → preview from
 * the state at button down, release → final text → commit.
 */
export class Engine {
  private readonly vocab: Vocabulary;
  private readonly finalTimeoutMs: number;
  private readonly committedMs: number;
  private readonly now: () => number;
  /** Clock time at button down. Previews use it, so a live seek is measured from there. */
  private baseNow = 0;
  private listeners = new Set<Listener>();
  private unsubscribeSpeech: () => void;

  private committed: Snapshot = initialSnapshot;
  /** Committed snapshot at button down; previews are computed from it. */
  private base: Snapshot | null = null;
  private preview: Snapshot | null = null;
  private phase: Phase = 'idle';
  private holding = false;
  private transcript = '';
  private lastIntents: Intent[] = [];
  private pending: Intent[] = [];
  private lastCommit: EngineView['lastCommit'] = null;
  private error: string | null = null;
  private finalTimer: ReturnType<typeof setTimeout> | undefined;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private view: EngineView;

  constructor(
    private readonly catalog: Catalog,
    private readonly speech: SpeechSource,
    options: EngineOptions = {},
  ) {
    this.vocab = buildVocabulary(catalog);
    this.finalTimeoutMs = options.finalTimeoutMs ?? 1500;
    this.committedMs = options.committedMs ?? 2500;
    this.now = options.now ?? (() => Date.now());
    this.unsubscribeSpeech = speech.onEvent((e) => this.onSpeech(e));
    this.view = this.buildView();
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Stable between changes, as `useSyncExternalStore` requires. */
  getView = (): EngineView => this.view;

  get speechLabel(): string {
    return this.speech.label;
  }

  pressTalk(): void {
    if (this.holding) return;
    // A release that is still waiting for its final text is committed now with what we have.
    if (this.phase === 'committing') this.commit(this.transcript);
    clearTimeout(this.idleTimer);
    this.holding = true;
    this.base = this.committed;
    this.baseNow = this.now();
    this.preview = null;
    this.transcript = '';
    this.lastIntents = [];
    this.pending = [];
    this.error = null;
    this.phase = 'listening';
    this.speech.start();
    this.emit();
  }

  releaseTalk(): void {
    if (!this.holding) return;
    this.holding = false;
    this.phase = 'committing';
    this.speech.stop();
    clearTimeout(this.finalTimer);
    this.finalTimer = setTimeout(() => {
      if (this.phase === 'committing') this.commit(this.transcript);
    }, this.finalTimeoutMs);
    this.emit();
  }

  key(key: RemoteKey): void {
    if (this.base) {
      // While talking, keys change the base, and the preview is rebuilt on top of it.
      // This is how "that one" works together with the arrow keys.
      this.base = applyKey(this.base, key, this.catalog, this.now());
      this.rebuildPreview();
    } else {
      this.committed = applyKey(this.committed, key, this.catalog, this.now());
    }
    this.emit();
  }

  dispose(): void {
    clearTimeout(this.finalTimer);
    clearTimeout(this.idleTimer);
    this.unsubscribeSpeech();
    this.listeners.clear();
  }

  private onSpeech(e: SpeechEvent): void {
    switch (e.type) {
      case 'partial':
        if (!this.base) return;
        this.transcript = e.text;
        this.lastIntents = parse(e.text, this.vocab, { final: false });
        this.rebuildPreview();
        this.emit();
        break;
      case 'final':
        if (this.phase === 'committing') this.commit(e.text || this.transcript);
        break;
      case 'error':
        this.error = e.message;
        if (this.phase === 'committing') this.commit(this.transcript);
        else this.emit();
        break;
      case 'speech-start':
      case 'end':
        break;
    }
  }

  private rebuildPreview(): void {
    if (!this.base) return;
    const result = applyIntents(this.base, this.lastIntents, this.catalog, 'preview', this.baseNow);
    const changed = result.applied.length > 0;
    this.preview = changed ? result.snapshot : null;
    this.pending = result.pending;
    if (this.holding)
      this.phase = changed || result.pending.length > 0 ? 'previewing' : 'listening';
  }

  private commit(text: string): void {
    clearTimeout(this.finalTimer);
    const base = this.base ?? this.committed;
    const { intents, unknown } = parseDetailed(text, this.vocab, { final: true });
    const result = applyIntents(base, intents, this.catalog, 'commit', this.now());
    this.committed = result.snapshot;
    this.base = null;
    this.preview = null;
    this.pending = [];
    this.transcript = text;
    this.lastCommit = { text, applied: result.applied, ignored: result.ignored, unknown };
    // Something was heard: show the result, or say it was not understood.
    this.phase = result.applied.length > 0 || text.trim() ? 'committed' : 'idle';
    clearTimeout(this.idleTimer);
    if (this.phase === 'committed') {
      this.idleTimer = setTimeout(() => {
        if (this.phase === 'committed') {
          this.phase = 'idle';
          this.emit();
        }
      }, this.committedMs);
    }
    this.emit();
  }

  private emit(): void {
    this.view = this.buildView();
    for (const listener of this.listeners) listener();
  }

  private buildView(): EngineView {
    const shown = this.preview ?? this.base ?? this.committed;
    const results = selectResults(this.catalog, shown.state.filter);
    return {
      phase: this.phase,
      state: shown.state,
      isPreview: this.preview !== null,
      transcript: this.transcript,
      pending: this.pending,
      results,
      focused: results[shown.state.focus],
      playing: shown.state.playingId ? this.catalog.byId.get(shown.state.playingId) : undefined,
      canUndo: this.committed.undo.length > 0,
      lastCommit: this.lastCommit,
      error: this.error,
    };
  }
}
