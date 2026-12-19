import { SpeechEmitter, type SpeechEvent, type SpeechSource } from './types';

export interface ScriptStep {
  /** Milliseconds after `start()`. */
  at: number;
  text: string;
}

export interface Utterance {
  /** Milliseconds after `start()` when voice is detected. */
  speechStartAt: number;
  steps: ScriptStep[];
}

/**
 * Replays recorded partial transcripts with their timings. Used by tests and by
 * the demo, so the UI can be driven without a microphone.
 */
export class ScriptedSpeechSource implements SpeechSource {
  readonly label = 'Scripted demo';
  private emitter = new SpeechEmitter();
  private queue: Utterance[] = [];
  private timers: ReturnType<typeof setTimeout>[] = [];
  private lastText = '';
  private running = false;

  constructor(
    private readonly finalDelayMs = 120,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** The next `start()` plays this utterance. */
  enqueue(utterance: Utterance): void {
    this.queue.push(utterance);
  }

  onEvent(cb: (e: SpeechEvent) => void): () => void {
    return this.emitter.on(cb);
  }

  start(): void {
    this.clearTimers();
    this.running = true;
    this.lastText = '';
    const utterance = this.queue.shift();
    if (!utterance) return;

    this.later(utterance.speechStartAt, () =>
      this.emitter.emit({ type: 'speech-start', t: this.now() }),
    );
    for (const step of utterance.steps) {
      this.later(step.at, () => {
        this.lastText = step.text;
        this.emitter.emit({ type: 'partial', text: step.text, t: this.now() });
      });
    }
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.clearTimers();
    const text = this.lastText;
    this.later(this.finalDelayMs, () => {
      this.emitter.emit({ type: 'final', text, t: this.now() });
      this.emitter.emit({ type: 'end', t: this.now() });
    });
  }

  private later(ms: number, fn: () => void): void {
    this.timers.push(setTimeout(fn, ms));
  }

  private clearTimers(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }
}
