import { SpeechEmitter, type SpeechEvent, type SpeechSource } from './types';

// The Web Speech API is not in TypeScript's DOM types, so only the parts used here are declared.
export interface RecognitionResultList {
  readonly length: number;
  [index: number]: { readonly isFinal: boolean; [alt: number]: { transcript: string } };
}

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: RecognitionResultList }) => void) | null;
  onspeechstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}

type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | undefined {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

/**
 * Chrome splits long speech into several results, and a result does not always start
 * with a space ("Show movies" + "Show series"). Join them with one space.
 */
export function joinResults(prefix: string, results: RecognitionResultList): string {
  const parts = [prefix];
  for (let i = 0; i < results.length; i++) parts.push(results[i]?.[0]?.transcript ?? '');
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
}

export function isWebSpeechSupported(): boolean {
  return typeof window !== 'undefined' && recognitionCtor() !== undefined;
}

/**
 * Chrome's Web Speech API with live partial results.
 *
 * Chrome ends recognition by itself after some silence. While the button is still
 * held, this source restarts it and keeps the text heard so far as a prefix.
 */
export class WebSpeechSource implements SpeechSource {
  readonly label = 'Chrome speech';
  private emitter = new SpeechEmitter();
  private rec: Recognition | null = null;
  private held = false;
  private prefix = '';
  private lastText = '';
  private speechStarted = false;
  private finished = true;

  constructor(private readonly lang = 'en-US') {}

  onEvent(cb: (e: SpeechEvent) => void): () => void {
    return this.emitter.on(cb);
  }

  start(): void {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      this.emit({
        type: 'error',
        message: 'Speech recognition is not supported in this browser.',
        t: now(),
      });
      return;
    }
    const previous = this.rec;
    this.rec = null;
    previous?.abort();
    this.held = true;
    this.prefix = '';
    this.lastText = '';
    this.speechStarted = false;
    this.finished = false;

    const rec = new Ctor();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    // Handlers check `this.rec === rec`, so events from an aborted earlier session are ignored.
    rec.onspeechstart = () => {
      if (this.rec !== rec) return;
      if (!this.speechStarted) {
        this.speechStarted = true;
        this.emit({ type: 'speech-start', t: now() });
      }
    };
    rec.onresult = (e) => {
      if (this.rec !== rec) return;
      const text = joinResults(this.prefix, e.results);
      if (text && text !== this.lastText) {
        this.lastText = text;
        this.emit({ type: 'partial', text, t: now() });
      }
    };
    rec.onerror = (e) => {
      if (this.rec !== rec) return;
      // 'no-speech' and 'aborted' are normal when the user says nothing or releases early.
      if (e.error !== 'no-speech' && e.error !== 'aborted') {
        this.emit({ type: 'error', message: `Speech error: ${e.error}`, t: now() });
      }
    };
    rec.onend = () => {
      if (this.rec !== rec) return;
      if (this.held) {
        this.prefix = this.lastText ? `${this.lastText} ` : '';
        this.safeStart(rec);
      } else {
        this.finish();
      }
    };
    this.rec = rec;
    this.safeStart(rec);
  }

  stop(): void {
    if (!this.held) return;
    this.held = false;
    if (this.rec) this.rec.stop();
    else this.finish();
  }

  private safeStart(rec: Recognition): void {
    try {
      rec.start();
    } catch {
      // start() throws if recognition is already running; that is fine.
    }
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.rec = null;
    this.emit({ type: 'final', text: this.lastText, t: now() });
    this.emit({ type: 'end', t: now() });
  }

  private emit(e: SpeechEvent): void {
    this.emitter.emit(e);
  }
}

function now(): number {
  return performance.now();
}
