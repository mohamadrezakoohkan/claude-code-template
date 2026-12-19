import type { ReactNode } from 'react';
import type { EngineView } from '../engine/engine';
import { describeCommit, describeIgnored, describePending, describeUnknown } from './describe';

const ORB_CLASS: Record<EngineView['phase'], string> = {
  idle: '',
  listening: 'orb--live',
  previewing: 'orb--live',
  committing: 'orb--busy',
  committed: 'orb--done',
};

export function VoiceBar({ view, hasDemo }: { view: EngineView; hasDemo: boolean }) {
  const pending = describePending(view);

  let text: ReactNode;
  let side: ReactNode = null;
  let orb = ORB_CLASS[view.phase];

  if (view.error && (view.phase === 'idle' || view.phase === 'listening')) {
    text = <span className="error">{view.error}</span>;
  } else if (view.phase === 'listening' && !view.transcript) {
    text = 'Listening…';
  } else if (
    view.phase === 'listening' ||
    view.phase === 'previewing' ||
    view.phase === 'committing'
  ) {
    text = view.transcript;
    if (pending) side = <span className="pending">{pending}</span>;
  } else if (
    view.phase === 'committed' &&
    !view.lastCommit?.applied.length &&
    describeIgnored(view)
  ) {
    orb = 'orb--miss';
    text = describeIgnored(view);
  } else if (view.phase === 'committed' && !view.lastCommit?.applied.length) {
    orb = 'orb--miss';
    text = view.lastCommit?.unknown.length
      ? `Didn’t understand “${view.lastCommit.text}”`
      : `Heard “${view.lastCommit?.text ?? ''}”, but there is nothing to do here`;
    side = 'Try “show comedies”, “play”, “stop”, “home”';
  } else if (view.phase === 'committed') {
    const ignored = describeUnknown(view);
    text = `✓ ${describeCommit(view)}${ignored ? ` · ignored ${ignored}` : ''}`;
    side = view.state.screen === 'player' ? 'Say “no” to undo' : 'Say “no” or press Esc to undo';
  } else {
    text = (
      <span className="voicebar__hint">
        Hold <kbd>Space</kbd> and speak: “show comedies from the nineties” or “help”
      </span>
    );
    side = (
      <span className="voicebar__keys">
        {view.state.screen === 'player'
          ? '← → seek · ↑ ↓ volume · Enter pauses · Esc leaves'
          : 'Arrows move · Enter plays · Esc undoes'}
        {hasDemo ? ' · D runs the demo' : ''}
      </span>
    );
  }

  return (
    <div className="voicebar">
      <div className={`orb ${orb}`} />
      <div className="voicebar__text">{text}</div>
      {side && <div className="voicebar__side">{side}</div>}
    </div>
  );
}
