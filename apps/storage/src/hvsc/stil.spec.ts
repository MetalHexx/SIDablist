import { decodeWindows1252 } from '@sidablist/core';
import { describe, expect, it } from 'vitest';
import { STIL_EXCERPT_BYTES } from './__fixtures__/documents.js';
import { parseStil, parseTitle, type StilEntry } from './stil.js';

const entries = (text: string): StilEntry[] => [...parseStil(text)];
const excerpt = entries(decodeWindows1252(STIL_EXCERPT_BYTES));
const entryAt = (path: string): StilEntry => excerpt.find((entry) => entry.path === path)!;

describe('parseStil on the HVSC excerpt', () => {
  it('reads each (#n) as a subtune with its cover', () => {
    const depeche = entryAt('/MUSICIANS/B/Bjerregaard_Johannes/Depeche_Mode_Songs.sid');
    expect(depeche.subtunes).toEqual([
      {
        subtune: 0,
        author: null,
        name: null,
        comment: 'See /MUSICIANS/B/Bjerregaard_Johannes/Thunder_Force.sid for more info.',
        covers: [],
      },
      {
        subtune: 1,
        author: null,
        name: null,
        comment: null,
        covers: [
          {
            song: 'Black Celebration',
            album: 'Black Celebration',
            timestamp: null,
            artist: 'Depeche Mode',
          },
        ],
      },
      {
        subtune: 2,
        author: null,
        name: null,
        comment: null,
        covers: [{ song: 'Flexible', album: null, timestamp: null, artist: 'Depeche Mode' }],
      },
    ]);
  });

  it('reads a medley as several covers in order, with the whole-file comment', () => {
    const audiomix = entryAt('/DEMOS/A-F/Audiomix_v2.sid');
    expect(audiomix.subtunes).toHaveLength(1);
    expect(audiomix.subtunes[0]).toMatchObject({
      subtune: 0,
      comment: 'Mixes both tunes during the whole song.',
      covers: [
        {
          song: 'Boys (Summertime Love)',
          album: 'Sabrina',
          timestamp: '0:00',
          artist: 'Sabrina Salerno',
        },
        {
          song: 'Straight Up',
          album: 'Forever Your Girl',
          timestamp: '0:18',
          artist: 'Paula Abdul',
        },
      ],
    });
  });

  it('decodes Windows-1252 text, and keeps a subtune with only an author', () => {
    const wastelands = entryAt('/GAMES/S-Z/Wastelands.sid');
    expect(wastelands.subtunes.map((subtune) => [subtune.subtune, subtune.author])).toEqual([
      [1, 'Andreas Last'],
      [2, 'Tamo Köhler'],
    ]);
    expect(wastelands.subtunes[1]!.covers).toEqual([
      { song: 'Fade to Grey', album: 'Visage', timestamp: null, artist: 'Visage' },
    ]);
  });
});

describe('parseStil on edge lines', () => {
  it('skips comments, and ends an entry at a blank line', () => {
    const [first, second, ...rest] = entries(
      '# a comment\n/A/one.sid\nCOMMENT: one\n\n# another\n/A/two.sid\nCOMMENT: two\n',
    );
    expect([first?.path, second?.path, rest.length]).toEqual(['/A/one.sid', '/A/two.sid', 0]);
  });

  it('passes over a field it does not know together with its continuation lines', () => {
    const [entry] = entries(
      '/A/one.sid\n  BUG: something\n       odd here\n  TITLE: Real\n ARTIST: Someone\n',
    );
    expect(entry!.subtunes).toHaveLength(1);
    expect(entry!.subtunes[0]!.covers).toEqual([
      { song: 'Real', album: null, timestamp: null, artist: 'Someone' },
    ]);
  });

  it('joins continuation lines to their field, in a title, an artist and a comment', () => {
    const [entry] = entries(
      [
        '/A/one.sid',
        'COMMENT: first line',
        '         second line',
        '  TITLE: A long song [from',
        '         An Album] (1:02)',
        ' ARTIST: Some',
        '         Body',
        '',
      ].join('\r\n'),
    );
    const subtune = entry!.subtunes[0]!;
    expect(subtune.comment).toBe('first line second line');
    expect(subtune.covers).toEqual([
      { song: 'A long song', album: 'An Album', timestamp: '1:02', artist: 'Some Body' },
    ]);
  });

  it('reads a folder entry as a comment on the folder', () => {
    const [entry] = entries('/MUSICIANS/B/Somebody/\nCOMMENT: all of these\n');
    expect(entry).toMatchObject({
      path: '/MUSICIANS/B/Somebody/',
      subtunes: [{ subtune: 0, comment: 'all of these' }],
    });
  });

  it('keeps NAME, and starts a cover for an ARTIST with no TITLE', () => {
    const [entry] = entries('/A/one.sid\n   NAME: Nick\n ARTIST: Just Them\n');
    expect(entry!.subtunes[0]).toMatchObject({
      name: 'Nick',
      covers: [{ song: '', artist: 'Just Them' }],
    });
  });

  it('never throws on text that is not STIL', () => {
    expect(entries('\u0000\u0001garbage\n(#\n(#x)\n   : :\n/')).toHaveLength(0);
  });
});

describe('parseTitle', () => {
  it('keeps parentheses that belong to the song', () => {
    expect(parseTitle('Any Second Now (Voices) [from Speak & Spell]')).toEqual({
      song: 'Any Second Now (Voices)',
      album: 'Speak & Spell',
      timestamp: null,
    });
  });

  it('reads a timestamp range, with or without an album', () => {
    expect(parseTitle('Song (Remix) (0:30-1:45)')).toEqual({
      song: 'Song (Remix)',
      album: null,
      timestamp: '0:30-1:45',
    });
  });
});
