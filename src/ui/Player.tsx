import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import type { Title } from '../catalog/types';
import { durationSec, formatTime, positionAt, type PlayerState } from '../engine/player';
import type { Language } from '../intent/types';
import { capitalize, titleMeta } from './describe';
import { hueStyle, SPRING } from './motion';

/** One invented line per language, to show what the subtitles look like. */
const SAMPLE_LINE: Record<Language, string> = {
  english: 'Where were you last night?',
  spanish: '¿Dónde estabas anoche?',
  french: 'Où étais-tu hier soir ?',
  german: 'Wo warst du gestern Abend?',
};

/** The clock, updated four times a second while playing. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [running]);
  return now;
}

/** A fake player. Nothing plays; position, volume and subtitles are drawn from the state. */
export function Player({ title, player }: { title: Title; player: PlayerState }) {
  const now = useNow(player.playing);
  const duration = durationSec(title);
  // The clock may be a little behind `since` right after a change; never draw before it.
  const position = positionAt(player, title, Math.max(now, player.since));
  const volume = player.muted ? 0 : player.volume;

  return (
    <motion.div
      className="player"
      style={hueStyle(title.hue)}
      initial={{ opacity: 0, scale: 1.03 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 1.03 }}
      transition={{ duration: 0.22 }}
    >
      <AnimatePresence>
        {!player.playing && (
          <motion.div
            className="player__paused"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={SPRING}
          >
            ❚❚ Paused
          </motion.div>
        )}
      </AnimatePresence>

      <div className="player__label">
        Now playing
        {title.kind === 'series' && ` · Season ${player.season} · Episode ${player.episode}`}
      </div>
      <h1 className="player__name">{title.name}</h1>
      <div className="player__meta">{titleMeta(title)}</div>

      <AnimatePresence mode="wait">
        {player.subtitles && (
          <motion.div
            key={player.subtitles}
            className="player__subs"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
          >
            {SAMPLE_LINE[player.subtitles]}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="player__progress">
        <motion.div
          className="player__bar"
          animate={{ scaleX: position / duration }}
          transition={{ duration: 0.25, ease: 'linear' }}
        />
      </div>

      <div className="player__controls">
        <span className="player__time">
          {formatTime(position)} / {formatTime(duration)}
        </span>
        <span className="player__cc">
          CC {player.subtitles ? capitalize(player.subtitles) : 'off'}
        </span>
        <span className="player__volume">
          <span className="player__volume-label">{player.muted ? 'Muted' : `${volume}%`}</span>
          <span className="player__volume-track">
            <motion.span
              className="player__volume-fill"
              animate={{ scaleX: volume / 100 }}
              transition={SPRING}
            />
          </span>
        </span>
      </div>
    </motion.div>
  );
}
