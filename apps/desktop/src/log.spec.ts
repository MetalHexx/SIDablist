import { describe, expect, it } from 'vitest';
import { createLineSplitter, withPrefix } from './log.js';

describe('withPrefix', () => {
  it('leaves a line that already carries the process prefix, and prefixes the rest', () => {
    expect(withPrefix('playback', '[playback] error: x')).toBe('[playback] error: x');
    expect(withPrefix('playback', 'Uncaught TypeError')).toBe('[playback] Uncaught TypeError');
    expect(withPrefix('storage', '[playback] x')).toBe('[storage] [playback] x');
  });
});

describe('createLineSplitter', () => {
  it('joins a line split across chunks and drops empty lines', () => {
    const lines: string[] = [];
    const splitter = createLineSplitter((line) => lines.push(line));
    splitter.push('one\r\ntw');
    splitter.push(new TextEncoder().encode('o\n\nthree'));
    expect(lines).toEqual(['one', 'two']);
    splitter.flush();
    expect(lines).toEqual(['one', 'two', 'three']);
  });
});
