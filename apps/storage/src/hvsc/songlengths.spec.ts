import { decodeWindows1252 } from '@sidablist/core';
import { describe, expect, it } from 'vitest';
import { SONGLENGTHS_EXCERPT_BYTES } from './__fixtures__/documents.js';
import { parseLength, parseSonglengths } from './songlengths.js';

describe('parseSonglengths', () => {
  it('reads each md5 with its HVSC path and per-subtune lengths', () => {
    expect([...parseSonglengths(decodeWindows1252(SONGLENGTHS_EXCERPT_BYTES))]).toEqual([
      {
        md5: 'e523f2fd8daa14fa6ddb00f976316b04',
        path: '/MUSICIANS/B/Bjerregaard_Johannes/Depeche_Mode_Songs.sid',
        lengthsMs: [291_000, 200_000, 194_000, 155_000, 72_000],
      },
      {
        md5: 'c7c299ce06ec5ccffb2261fb11b42a73',
        path: '/DEMOS/0-9/12th_Sector_Music.sid',
        lengthsMs: [273_108],
      },
    ]);
  });

  it('tolerates an attribute suffix, CRLF line ends and an upper-case md5', () => {
    const text = `[Database]\r\n; /A/b.sid\r\n${'AB'.repeat(16)}=1:02(G) 0:05.5(M)\r\n`;
    expect([...parseSonglengths(text)]).toEqual([
      { md5: 'ab'.repeat(16), path: '/A/b.sid', lengthsMs: [62_000, 5500] },
    ]);
  });

  it('passes over an entry with an unreadable length, and a line that is no entry', () => {
    const good = `${'1'.repeat(32)}=0:10`;
    const text = `junk\n; /A/a.sid\n${'2'.repeat(32)}=soon\n; /A/b.sid\n${good}\n${'3'.repeat(32)}=\n`;
    expect([...parseSonglengths(text)].map((entry) => entry.path)).toEqual(['/A/b.sid']);
  });
});

describe('parseLength', () => {
  it.each([
    ['4:51', 291_000],
    ['4:33.108', 273_108],
    ['0:01.5', 1500],
    ['12:00(X)', 720_000],
  ])('%s is %i ms', (token, ms) => {
    expect(parseLength(token)).toBe(ms);
  });

  it('refuses what is not a length', () => {
    expect(parseLength('4')).toBeNull();
    expect(parseLength('a:bc')).toBeNull();
  });
});
