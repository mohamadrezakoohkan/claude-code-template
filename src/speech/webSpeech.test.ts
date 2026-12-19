import { describe, expect, it } from 'vitest';
import { joinResults, type RecognitionResultList } from './webSpeech';

const results = (...texts: string[]): RecognitionResultList =>
  Object.assign(
    texts.map((transcript) => Object.assign([{ transcript }], { isFinal: true })),
    { length: texts.length },
  ) as unknown as RecognitionResultList;

describe('joinResults', () => {
  it('puts a space between results that do not start with one', () => {
    // Heard in the first mic test as "Show moviesShow series".
    expect(joinResults('', results('Show movies', 'Show series'))).toBe('Show movies Show series');
  });

  it('keeps the prefix from before a restart and trims extra spaces', () => {
    expect(joinResults('play night ', results(' harbor  '))).toBe('play night harbor');
  });
});
