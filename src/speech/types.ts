/** Times (`t`) are `performance.now()` milliseconds. */
export type SpeechEvent =
  | { type: 'speech-start'; t: number } // voice detected, not just mic open
  | { type: 'partial'; text: string; t: number }
  | { type: 'final'; text: string; t: number }
  | { type: 'end'; t: number }
  | { type: 'error'; message: string; t: number };

/**
 * A speech engine behind one small interface, so engines can be swapped.
 * `start()` is called on button down and `stop()` on button up. After `stop()`
 * a source must emit exactly one `final` (possibly with empty text), then `end`.
 */
export interface SpeechSource {
  readonly label: string;
  start(): void;
  stop(): void;
  onEvent(cb: (e: SpeechEvent) => void): () => void;
}

export class SpeechEmitter {
  private listeners = new Set<(e: SpeechEvent) => void>();

  on(cb: (e: SpeechEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  emit(e: SpeechEvent): void {
    for (const cb of this.listeners) cb(e);
  }
}
