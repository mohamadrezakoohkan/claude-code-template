import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import type { Title } from '../catalog/types';
import type { EngineView } from '../engine/engine';
import { GRID_COLUMNS } from '../engine/state';
import { capitalize, filterChips, titleMeta } from './describe';
import { hueStyle, SPRING } from './motion';

const VISIBLE_ROWS = 2;

export function Browse({ view, speechLabel }: { view: EngineView; speechLabel: string }) {
  return (
    <div className="browse">
      <TopBar view={view} speechLabel={speechLabel} />
      {view.focused ? (
        <Hero title={view.focused} position={view.state.focus + 1} total={view.results.length} />
      ) : (
        <div className="hero hero--empty">Nothing matches. Say “show everything” or “no”.</div>
      )}
      <Grid view={view} />
    </div>
  );
}

function TopBar({ view, speechLabel }: { view: EngineView; speechLabel: string }) {
  const chips = filterChips(view.state.filter);
  return (
    <div className="topbar">
      <div className="logo">
        voice<span>OS</span>
      </div>
      <div className="chips">
        <LayoutGroup id="chips">
          <AnimatePresence mode="popLayout" initial={false}>
            {(chips.length ? chips : [{ key: 'all', label: 'All titles' }]).map((chip) => (
              <motion.span
                layout
                key={chip.key}
                className={`chip ${view.isPreview ? 'chip--preview' : ''}`}
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                transition={SPRING}
              >
                {chip.label}
              </motion.span>
            ))}
          </AnimatePresence>
        </LayoutGroup>
      </div>
      <div className="count">
        {view.results.length} {view.results.length === 1 ? 'title' : 'titles'}
      </div>
      {view.isPreview && <div className="badge-preview">PREVIEW</div>}
      <div className="mic-label">Mic: {speechLabel}</div>
    </div>
  );
}

function Hero({ title, position, total }: { title: Title; position: number; total: number }) {
  return (
    <motion.div
      key={title.id}
      className="hero"
      initial={{ opacity: 0.35 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
    >
      <div className="hero__art" style={hueStyle(title.hue)}>
        <div className="hero__art-title">{title.name}</div>
      </div>
      <div className="hero__info">
        <h1 className="hero__name">{title.name}</h1>
        <div className="hero__meta">{titleMeta(title)}</div>
        <div className="hero__genres">
          {title.genres.map((g) => (
            <span key={g} className="tag">
              {capitalize(g)}
            </span>
          ))}
        </div>
        <div className="hero__people">With {title.people.join(', ')}</div>
        <div className="hero__position">
          {position} of {total}
        </div>
      </div>
    </motion.div>
  );
}

function Grid({ view }: { view: EngineView }) {
  const focusRow = Math.floor(view.state.focus / GRID_COLUMNS);
  const firstRow = Math.max(0, focusRow - (VISIBLE_ROWS - 1));
  const start = firstRow * GRID_COLUMNS;
  const visible = view.results.slice(start, start + VISIBLE_ROWS * GRID_COLUMNS);

  return (
    <div className="grid">
      <LayoutGroup id="grid">
        <AnimatePresence mode="popLayout" initial={false}>
          {visible.map((title, i) => {
            const index = start + i;
            const focused = index === view.state.focus;
            return (
              <motion.div
                layout
                key={title.id}
                className={`card ${focused ? 'card--focused' : ''}`}
                style={hueStyle(title.hue)}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: focused ? 1.08 : 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={SPRING}
              >
                <div className="card__art">
                  <span className="card__index">{index + 1}</span>
                </div>
                <div className="card__name">{title.name}</div>
                <div className="card__meta">
                  {title.year} · {title.kind === 'movie' ? 'Movie' : 'Series'}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </LayoutGroup>
    </div>
  );
}
