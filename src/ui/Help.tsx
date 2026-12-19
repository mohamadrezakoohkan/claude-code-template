import { motion } from 'motion/react';

const GROUPS: Array<[string, string[]]> = [
  ['Find', ['show comedies', 'from the nineties', 'movies with Ana Ruiz', 'show everything']],
  ['Pick', ['the second one', 'that one', 'next', 'the last one']],
  ['Play', ['play', 'play Night Harbor', 'stop']],
  [
    'While playing',
    ['louder… louder… ok', 'pause', 'skip 30 seconds', 'subtitles on, Spanish', 'next episode'],
  ],
  ['Fix', ['no', 'no, the other one', 'back']],
  ['Go', ['home', 'help']],
];

/** What the user can say. Opened by "help"; any other action or key closes it. */
export function Help() {
  return (
    <motion.div
      className="help"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
    >
      <div className="help__panel">
        <h1 className="help__title">What you can say</h1>
        <div className="help__groups">
          {GROUPS.map(([name, examples]) => (
            <div key={name} className="help__group">
              <h2>{name}</h2>
              {examples.map((e) => (
                <p key={e}>“{e}”</p>
              ))}
            </div>
          ))}
        </div>
        <div className="help__foot">
          Hold Space while you speak, and release to confirm. Any key closes this.
        </div>
      </div>
    </motion.div>
  );
}
