import { describe, expect, it } from 'vitest';
import {
  formatBpm,
  formatChip,
  formatClock,
  formatCount,
  formatLength,
  formatMatches,
  formatTunes,
} from './format.js';

describe('formatLength', () => {
  it('writes minutes and zero-padded seconds', () => {
    expect(formatLength(201_000)).toBe('3:21');
    expect(formatLength(65_000)).toBe('1:05');
    expect(formatLength(0)).toBe('0:00');
  });

  it('rounds to the nearest second and carries into the minute', () => {
    expect(formatLength(59_600)).toBe('1:00');
    expect(formatLength(61_400)).toBe('1:01');
  });

  it('lets minutes pass an hour', () => {
    expect(formatLength(75 * 60_000)).toBe('75:00');
  });

  it('is blank when the length is not known', () => {
    expect(formatLength(null)).toBe('');
  });
});

describe('formatBpm', () => {
  it('rounds to an integer', () => {
    expect(formatBpm(124.4)).toBe('124');
    expect(formatBpm(124.5)).toBe('125');
  });

  it('is blank when the tempo is not known', () => {
    expect(formatBpm(null)).toBe('');
  });
});

describe('formatChip and formatClock', () => {
  it('name the chip model and the clock', () => {
    expect(formatChip('6581')).toBe('6581');
    expect(formatChip('8580')).toBe('8580');
    expect(formatChip('any')).toBe('Any');
    expect(formatClock('pal')).toBe('PAL');
    expect(formatClock('ntsc')).toBe('NTSC');
    expect(formatClock('any')).toBe('Any');
  });

  it('are blank when not known', () => {
    expect(formatChip(null)).toBe('');
    expect(formatClock(null)).toBe('');
  });
});

describe('formatCount', () => {
  it('separates thousands', () => {
    expect(formatCount(61722)).toBe('61,722');
    expect(formatCount(1234567)).toBe('1,234,567');
    expect(formatCount(999)).toBe('999');
    expect(formatCount(0)).toBe('0');
  });
});

describe('formatTunes', () => {
  it('counts with a plural except for one', () => {
    expect(formatTunes(1)).toBe('1 tune');
    expect(formatTunes(0)).toBe('0 tunes');
    expect(formatTunes(1234)).toBe('1,234 tunes');
  });
});

describe('formatMatches', () => {
  it('agrees the verb with the count', () => {
    expect(formatMatches(1)).toBe('1 tune matches');
    expect(formatMatches(0)).toBe('0 tunes match');
    expect(formatMatches(1234)).toBe('1,234 tunes match');
  });
});
