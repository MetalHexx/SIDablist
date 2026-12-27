import { describe, expect, it } from 'vitest';
import { filterLog } from './log-filter.mjs';

const LOG = [
  '[main] started',
  '[playback] started (pid 11)',
  '[ui] clicked play',
  '',
  '[playback] warn: late frame',
  '[storage] saved',
].join('\n');

describe('filterLog', () => {
  it('keeps only the lines of one source', () => {
    expect(filterLog(LOG, { source: 'playback' })).toEqual([
      '[playback] started (pid 11)',
      '[playback] warn: late frame',
    ]);
  });

  it('matches a pattern over what the source filter left', () => {
    expect(filterLog(LOG, { source: 'playback', grep: 'late' })).toEqual([
      '[playback] warn: late frame',
    ]);
  });

  it('counts the limit over the matches, newest last', () => {
    expect(filterLog(LOG, { lines: 2 })).toEqual([
      '[playback] warn: late frame',
      '[storage] saved',
    ]);
  });
});
