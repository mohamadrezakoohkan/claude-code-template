import type { Engine } from '../engine/engine';
import type { ScriptedSpeechSource, Utterance } from '../speech/scripted';

const say = (speechStartAt: number, ...steps: Array<[number, string]>): Utterance => ({
  speechStartAt,
  steps: steps.map(([at, text]) => ({ at, text })),
});

/** Timings are milliseconds after the talk button goes down, close to real speech. */
export const DEMO_UTTERANCES: Utterance[] = [
  say(
    250,
    [450, 'show'],
    [650, 'show com'],
    [850, 'show comedies'],
    [1100, 'show comedies from'],
    [1250, 'show comedies from the'],
    [1450, 'show comedies from the nine'],
    [1650, 'show comedies from the nineties'],
    [1950, 'show comedies from the nineties the'],
    [2200, 'show comedies from the nineties the second'],
    [2400, 'show comedies from the nineties the second one'],
  ),
  say(250, [450, 'play']),
  say(250, [400, 'no'], [600, 'no the'], [800, 'no the other'], [1000, 'no the other one']),
  say(250, [450, 'home']),
  say(
    250,
    [400, 'play'],
    [650, 'play night'],
    [850, 'play night har'],
    [1050, 'play night harbor'],
  ),
  // Phase 2: the volume rises while the user is still speaking.
  say(
    250,
    [500, 'louder'],
    [1100, 'louder louder'],
    [1700, 'louder louder louder'],
    [2100, 'louder louder louder ok'],
  ),
  say(250, [450, 'skip'], [650, 'skip 30'], [850, 'skip 30 seconds']),
  say(
    250,
    [450, 'subtitles'],
    [700, 'subtitles on'],
    [1000, 'subtitles on spa'],
    [1200, 'subtitles on spanish'],
  ),
  say(250, [450, 'pause']),
  say(250, [450, 'no']),
  say(250, [450, 'stop']),
];

/** Speaks one phrase word by word (150 ms a word), then releases. For trying phrases by hand. */
export function sayOnce(engine: Engine, speech: ScriptedSpeechSource, text: string): void {
  const words = text.split(/\s+/).filter(Boolean);
  const steps = words.map((_, k) => ({ at: 200 + k * 150, text: words.slice(0, k + 1).join(' ') }));
  speech.enqueue({ speechStartAt: 150, steps });
  engine.pressTalk();
  setTimeout(() => engine.releaseTalk(), 200 + words.length * 150 + 150);
}

/** Presses and releases the talk button on a schedule. Returns a function that stops the demo. */
export function runDemo(
  engine: Engine,
  speech: ScriptedSpeechSource,
  utterances: Utterance[] = DEMO_UTTERANCES,
  gapMs = 1800,
): () => void {
  const timers: ReturnType<typeof setTimeout>[] = [];
  let t = 0;
  for (const utterance of utterances) {
    const holdMs = Math.max(...utterance.steps.map((s) => s.at)) + 300;
    timers.push(
      setTimeout(() => {
        speech.enqueue(utterance);
        engine.pressTalk();
      }, t),
    );
    timers.push(setTimeout(() => engine.releaseTalk(), t + holdMs));
    t += holdMs + gapMs;
  }
  return () => timers.forEach(clearTimeout);
}
