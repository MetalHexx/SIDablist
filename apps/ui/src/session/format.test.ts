import type { TuneFacts } from '@live-sid/core';
import { describe, expect, it } from 'vitest';
import { lapText, tempoText, timeText } from './format.js';

const facts: TuneFacts = { lengthFrames: 1000, repeatFrame: 200, frameMs: 20, bpm: 125 };

describe('timeText', () => {
  it('marks what is left with a minus sign', () => {
    expect(timeText(96, true)).toBe('−1:36');
    expect(timeText(96, false)).toBe('1:36');
  });

  it('rounds to the second and carries into the minute', () => {
    expect(timeText(59.6, false)).toBe('1:00');
    expect(timeText(59.4, true)).toBe('−0:59');
  });

  it('never goes below zero', () => {
    expect(timeText(0, true)).toBe('−0:00');
    expect(timeText(-3, false)).toBe('0:00');
  });

  it('lets minutes pass an hour', () => {
    expect(timeText(3600, false)).toBe('60:00');
  });
});

describe('lapText', () => {
  it('counts turns from one', () => {
    expect(lapText(0, facts)).toBe('×1');
    expect(lapText(2, facts)).toBe('×3');
  });

  it('is blank for a tune that does not repeat', () => {
    expect(lapText(0, { ...facts, repeatFrame: null })).toBe('');
  });
});

describe('tempoText', () => {
  it('writes a tenth, or a dash when the tempo is not known', () => {
    expect(tempoText(138)).toBe('138.0');
    expect(tempoText(124.96)).toBe('125.0');
    expect(tempoText(null)).toBe('–');
  });
});
