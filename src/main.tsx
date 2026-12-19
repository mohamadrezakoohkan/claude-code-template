import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createCatalog } from './catalog/catalog';
import { runDemo, sayOnce } from './demo/demo';
import { Engine } from './engine/engine';
import { ScriptedSpeechSource } from './speech/scripted';
import { isWebSpeechSupported, WebSpeechSource } from './speech/webSpeech';
import { App } from './ui/App';
import './styles.css';

// URL options:
//   ?speech=scripted  use recorded speech instead of the microphone (press D to run the demo)
//   ?demo             use recorded speech and start the demo at once
const params = new URLSearchParams(window.location.search);
const scripted =
  params.get('speech') === 'scripted' || params.has('demo') || !isWebSpeechSupported()
    ? new ScriptedSpeechSource()
    : null;

const catalog = createCatalog();
const speech = scripted ?? new WebSpeechSource();
const engine = new Engine(catalog, speech);

// Development log: every speech event and phase change, with ms since the talk button went down.
// Lines go to the browser console (filter by "[voiceOS]") and to dev.log through the dev server.
if (import.meta.env.DEV) {
  const log = (...parts: string[]) => {
    const line = `[voiceOS] ${parts.filter(Boolean).join(' ')}`;
    console.info(line);
    navigator.sendBeacon('/__log', line);
  };
  let pressedAt = 0;
  let lastPhase = engine.getView().phase;
  const ms = (t: number) => `+${Math.round(t - pressedAt)}ms`;

  log('start', speech.label, navigator.userAgent);
  // With recorded speech, try a phrase from the console: voiceos.say('play night harbor')
  if (scripted) {
    (window as unknown as { voiceos: object }).voiceos = {
      say: (text: string) => sayOnce(engine, scripted, text),
    };
  }
  speech.onEvent((e) => {
    const detail = 'text' in e ? JSON.stringify(e.text) : 'message' in e ? e.message : '';
    log('speech', e.type, ms(e.t), detail);
  });
  engine.subscribe(() => {
    const view = engine.getView();
    if (view.phase === lastPhase) return;
    if (view.phase === 'listening' && lastPhase !== 'previewing') pressedAt = performance.now();
    lastPhase = view.phase;
    const after =
      view.phase === 'committed' || view.phase === 'idle'
        ? `applied=[${view.lastCommit?.applied.map((i) => i.kind).join(',') ?? ''}] ` +
          `unknown=[${view.lastCommit?.unknown.join(',') ?? ''}] ` +
          `screen=${view.state.screen} filter=${JSON.stringify(view.state.filter)} ` +
          `focused=${JSON.stringify(view.playing?.name ?? view.focused?.name ?? null)}`
        : '';
    log('phase', view.phase, ms(performance.now()), after);
  });
}

let stopDemo: (() => void) | null = null;
const startDemo = scripted
  ? () => {
      stopDemo?.();
      stopDemo = runDemo(engine, scripted);
    }
  : undefined;

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App engine={engine} onDemo={startDemo} />
  </StrictMode>,
);

if (params.has('demo')) setTimeout(() => startDemo?.(), 800);
