import { AnimatePresence, MotionConfig } from 'motion/react';
import { useEffect, useSyncExternalStore } from 'react';
import type { Engine } from '../engine/engine';
import type { RemoteKey } from '../engine/keys';
import { Browse } from './Browse';
import { Help } from './Help';
import { Player } from './Player';
import { Stage } from './Stage';
import { VoiceBar } from './VoiceBar';

const KEYS: Record<string, RemoteKey> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  Enter: 'ok',
  Escape: 'back',
  Backspace: 'back',
};

export function App({ engine, onDemo }: { engine: Engine; onDemo?: () => void }) {
  const view = useSyncExternalStore(engine.subscribe, engine.getView);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) engine.pressTalk();
        return;
      }
      const key = KEYS[e.key];
      if (key) {
        e.preventDefault();
        engine.key(key);
        return;
      }
      if (e.code === 'KeyD' && !e.repeat) onDemo?.();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        engine.releaseTalk();
      }
    };
    // If the window loses focus while Space is held, the key-up never arrives.
    const blur = () => engine.releaseTalk();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [engine, onDemo]);

  const talking = view.phase === 'listening' || view.phase === 'previewing';

  return (
    <MotionConfig reducedMotion="user">
      <Stage className={talking ? 'stage--talking' : ''}>
        <Browse view={view} speechLabel={engine.speechLabel} />
        <AnimatePresence>
          {view.state.screen === 'player' && view.playing && (
            <Player key="player" title={view.playing} player={view.state.player} />
          )}
        </AnimatePresence>
        <AnimatePresence>{view.state.help && <Help key="help" />}</AnimatePresence>
        <VoiceBar view={view} hasDemo={onDemo !== undefined} />
      </Stage>
    </MotionConfig>
  );
}
