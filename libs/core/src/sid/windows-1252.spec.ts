import { describe, it, expect } from 'vitest';
import { decodeWindows1252 } from './windows-1252.js';

describe('decodeWindows1252', () => {
  it('decodes ASCII and the Latin-1 range as the same code points', () => {
    const bytes = Uint8Array.from([0x41, 0x7e, 0xa0, 0xe5, 0xf6, 0xff]);

    expect(decodeWindows1252(bytes)).toBe('A~\u00a0åöÿ');
  });

  it.each([
    [0x80, '\u20ac'],
    [0x85, '\u2026'],
    [0x91, '\u2018'],
    [0x92, '\u2019'],
    [0x96, '\u2013'],
    [0x99, '\u2122'],
    [0x9f, '\u0178'],
  ])('maps byte %i through the Windows-1252 table', (byte, expected) => {
    expect(decodeWindows1252(Uint8Array.of(byte))).toBe(expected);
  });

  it.each([0x81, 0x8d, 0x8f, 0x90, 0x9d])('maps the undefined byte %i to U+FFFD', (byte) => {
    expect(decodeWindows1252(Uint8Array.of(byte))).toBe('\ufffd');
  });

  it('decodes an empty input to an empty string', () => {
    expect(decodeWindows1252(new Uint8Array(0))).toBe('');
  });

  it('decodes multi-megabyte input, the size of HVSC STIL.txt and Songlengths.md5, without overflowing the stack', () => {
    const length = 6 * 1024 * 1024 + 123;
    const bytes = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      bytes[i] = 0x41 + (i % 26);
    }
    bytes[length - 1] = 0x80;

    const text = decodeWindows1252(bytes);

    expect(text).toHaveLength(length);
    expect(text.slice(0, 30)).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZABCD');
    expect(text.charAt(length - 1)).toBe('\u20ac');
    expect(text.charAt(8192)).toBe(String.fromCharCode(0x41 + (8192 % 26)));
  });
});
