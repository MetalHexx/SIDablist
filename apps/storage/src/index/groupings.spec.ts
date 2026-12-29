import { describe, expect, it } from 'vitest';
import {
  BUCKET_ORDER,
  MEMBER_NODES,
  bpmBucket,
  camelotRank,
  groupOf,
  lengthBucket,
  memberBit,
  membershipOf,
  sortKeysOf,
  yearText,
  type Grouping,
  type TuneFacts,
} from './groupings.js';

const facts = (overrides: Partial<TuneFacts> = {}): TuneFacts => ({
  title: 'Title',
  fileName: 'file.sid',
  composer: '',
  released: '',
  clock: 'pal',
  songs: 1,
  startSong: 1,
  chipModel: 'unknown',
  sidCount: 1,
  fm: false,
  stilAuthors: [],
  covers: [],
  scans: [],
  lengthsMs: new Map(),
  folder: '',
  folderId: null,
  ...overrides,
});

/** The leaf paths of one grouping as `a > b` strings. */
const paths = (grouping: Grouping, overrides: Partial<TuneFacts>): string[] =>
  membershipOf(facts(overrides))
    .filter((path) => path.grouping === grouping)
    .map((path) => path.steps.map((step) => step.value).join(' > '))
    .sort();

describe('composers', () => {
  it('takes the header author and every subtune author, once, without splitting on &', () => {
    expect(
      paths('composers', {
        composer: 'Rob Hubbard & Ben Daglish',
        stilAuthors: ['Tamo Köhler', 'Tamo Köhler'],
      }),
    ).toEqual(['Rob Hubbard & Ben Daglish', 'Tamo Köhler']);
  });

  it('leaves out empty and unknown authors', () => {
    expect(paths('composers', { composer: '<?>', stilAuthors: ['', '  '] })).toEqual([]);
  });
});

describe('groups and years', () => {
  it('splits the release after its year token', () => {
    expect(groupOf('1987 Hewson')).toBe('Hewson');
    expect(paths('groups', { released: '1987 Hewson' })).toEqual(['Hewson']);
    expect(paths('years', { released: '1987 Hewson' })).toEqual(['1987']);
  });

  it('keeps an uncertain year out of Years but shows the token as it is', () => {
    expect(paths('years', { released: '198? Ocean' })).toEqual([]);
    expect(paths('groups', { released: '198? Ocean' })).toEqual(['Ocean']);
    expect(yearText('198? Ocean')).toBe('198?');
  });

  it('excludes unknown and empty releases', () => {
    expect(paths('groups', { released: '<?>' })).toEqual([]);
    expect(paths('groups', { released: '1987' })).toEqual([]);
    expect(paths('years', { released: '<?>' })).toEqual([]);
  });
});

describe('covers', () => {
  it('lists the artist and, under it, each song, grouping songs without regard to case', () => {
    const covers = [
      { subtune: 1, artist: 'Depeche Mode', song: 'Flexible' },
      { subtune: 2, artist: 'Depeche Mode', song: 'FLEXIBLE' },
      { subtune: 3, artist: 'Visage', song: '' },
    ];
    expect(paths('covers', { covers })).toEqual([
      'Depeche Mode',
      'Depeche Mode > flexible',
      'Visage',
    ]);
    const song = membershipOf(facts({ covers })).find((path) => path.steps.length === 2);
    expect(song?.steps[1]?.label).toBe('Flexible');
  });
});

describe('bpm, key and length', () => {
  it('buckets BPM by tens with the open ends', () => {
    expect(bpmBucket(79.9)).toEqual({ value: '<80', label: 'Under 80' });
    expect(bpmBucket(80)).toEqual({ value: '80', label: '80–89' });
    expect(bpmBucket(159.9)).toEqual({ value: '150', label: '150–159' });
    expect(bpmBucket(160)).toEqual({ value: '160+', label: '160 and over' });
  });

  it('puts a tune under the buckets and keys of all its scanned subtunes', () => {
    const scans = [
      { subtune: 1, bpm: 120.4, camelot: '5A' },
      { subtune: 2, bpm: 125, camelot: null },
      { subtune: 3, bpm: null, camelot: '5A' },
    ];
    expect(paths('bpm', { scans })).toEqual(['120']);
    expect(paths('key', { scans })).toEqual(['5A']);
  });

  it('buckets the start subtune length, and none without one', () => {
    expect(lengthBucket(29_999)?.value).toBe('<0:30');
    expect(lengthBucket(30_000)?.value).toBe('0:30');
    expect(lengthBucket(120_000)?.value).toBe('2:00');
    expect(lengthBucket(300_000)).toEqual({ value: '>5:00', label: 'Over 5:00' });
    expect(lengthBucket(null)).toBeNull();
    const lengthsMs = new Map([
      [1, 10_000],
      [2, 400_000],
    ]);
    expect(paths('length', { lengthsMs, startSong: 2 })).toEqual(['>5:00']);
    expect(paths('length', { lengthsMs: new Map([[1, 1000]]), startSong: 2 })).toEqual([]);
  });
});

describe('chip', () => {
  it('maps one SID by its model', () => {
    expect(paths('chip', { chipModel: 'mos6581' })).toEqual(['6581']);
    expect(paths('chip', { chipModel: 'mos8580' })).toEqual(['8580']);
    expect(paths('chip', { chipModel: 'any' })).toEqual(['6581', '8580']);
    expect(paths('chip', { chipModel: 'unknown' })).toEqual([]);
  });

  it('counts several SIDs and adds FM beside the count', () => {
    expect(paths('chip', { sidCount: 2, chipModel: 'mos6581' })).toEqual(['2']);
    expect(paths('chip', { sidCount: 3 })).toEqual(['3']);
    expect(paths('chip', { sidCount: 7 })).toEqual(['4+']);
    expect(paths('chip', { sidCount: 1, chipModel: 'mos8580', fm: true })).toEqual(['8580', 'fm']);
  });
});

describe('sort keys', () => {
  it('orders Camelot keys by number then letter', () => {
    expect(['10A', '2B', '2A', '1B'].map(camelotRank)).toEqual([20, 5, 4, 3]);
    expect(camelotRank('x')).toBeNull();
  });

  it('sorts by the header title, and by the file name when the header has none', () => {
    expect(sortKeysOf(facts({ title: ' Zoids ', fileName: 'A.sid' })).title).toBe('zoids');
    expect(sortKeysOf(facts({ title: '  ', fileName: 'Ärger.SID' })).title).toBe('ärger.sid');
  });

  it('keys a composer of <?> as missing, and keeps one that only contains it', () => {
    expect(sortKeysOf(facts({ composer: ' <?> ' })).composer).toBe('');
    expect(sortKeysOf(facts({ composer: 'D. Ritter <?>' })).composer).toBe('d. ritter <?>');
  });

  it('sorts a header title of <?> by the file name', () => {
    expect(sortKeysOf(facts({ title: ' <?> ', fileName: 'A.sid' })).title).toBe('a.sid');
    expect(sortKeysOf(facts({ title: 'Game <?>' })).title).toBe('game <?>');
  });

  it('takes the first known artist, the start subtune before the rest of the file', () => {
    const covers = [
      { subtune: 1, artist: '<?>', song: 'a' },
      { subtune: 1, artist: 'Third', song: 'b' },
      { subtune: 2, artist: '<?>', song: 'c' },
      { subtune: 2, artist: 'Second', song: 'd' },
    ];
    expect(sortKeysOf(facts({ covers, startSong: 2 })).artist).toBe('second');
    expect(sortKeysOf(facts({ covers, startSong: 3 })).artist).toBe('third');
    expect(sortKeysOf(facts({ covers: [covers[0]!, covers[2]!] })).artist).toBe('');
  });

  it('takes the start subtune artist, falling back to the whole file', () => {
    const covers = [
      { subtune: 1, artist: 'First', song: 'a' },
      { subtune: 2, artist: 'Second', song: 'b' },
    ];
    expect(sortKeysOf(facts({ covers, startSong: 2 })).artist).toBe('second');
    expect(sortKeysOf(facts({ covers, startSong: 3 })).artist).toBe('first');
  });

  it('reads length, BPM and key from the start subtune', () => {
    const keys = sortKeysOf(
      facts({
        startSong: 2,
        released: '198? Ocean',
        lengthsMs: new Map([
          [1, 1000],
          [2, 2000],
        ]),
        scans: [
          { subtune: 1, bpm: 100, camelot: '1A' },
          { subtune: 2, bpm: 140.5, camelot: '3B' },
        ],
      }),
    );
    expect(keys).toMatchObject({ length: 2000, bpm: 140.5, key: 7, year: '198?', group: 'ocean' });
  });
});

describe('bucket order and member bits', () => {
  const buckets = (grouping: Grouping, overrides: Partial<TuneFacts>): string[] =>
    membershipOf(facts(overrides))
      .filter((path) => path.grouping === grouping)
      .map((path) => path.steps[0]!.value);

  it('lists every bucket the rules can make, and the Camelot keys in their order', () => {
    const made = new Set<string>();
    for (let bpm = 0; bpm <= 400; bpm += 0.5) made.add(bpmBucket(bpm).value);
    expect([...made].sort()).toEqual([...BUCKET_ORDER.bpm!].sort());
    const lengths = new Set(
      [0, 29_999, 30_000, 119_999, 120_000, 299_999, 300_000].map((ms) => lengthBucket(ms)!.value),
    );
    expect([...lengths].sort()).toEqual([...BUCKET_ORDER.length!].sort());
    const chips = new Set([
      ...['mos6581', 'mos8580', 'any'].flatMap((chipModel) => buckets('chip', { chipModel })),
      ...[2, 3, 4, 7].flatMap((sidCount) => buckets('chip', { sidCount })),
      ...buckets('chip', { fm: true }),
    ]);
    expect([...chips].sort()).toEqual([...BUCKET_ORDER.chip!].sort());
    expect(BUCKET_ORDER.key!.map(camelotRank)).toEqual(
      Array.from({ length: 24 }, (_, index) => index + 2),
    );
  });

  it('gives each root and bucket a bit of its own, below the 53 a number holds exactly', () => {
    expect(MEMBER_NODES).toHaveLength(52);
    expect(MEMBER_NODES.map((node) => node.bit)).toEqual(
      Array.from({ length: 52 }, (_, index) => 2 ** index),
    );
    expect(memberBit('composers', [])).toBe(1);
    expect(memberBit('bpm', ['<80'])).toBe(2 ** 8);
    expect(memberBit('sources', [])).toBeNull();
    expect(memberBit('composers', ['someone'])).toBeNull();
    expect(memberBit('covers', ['Madonna', 'vogue'])).toBeNull();
    expect(memberBit('years', ['1990'])).toBeNull();
  });

  it('sums the bits of the roots and buckets a tune is in into its sort keys', () => {
    const keys = sortKeysOf(
      facts({
        composer: 'Someone',
        released: '1990 Group',
        scans: [{ subtune: 1, bpm: 100, camelot: '5A' }],
        lengthsMs: new Map([[1, 100_000]]),
        folderId: 9,
      }),
    );
    const bits = [
      memberBit('composers', []),
      memberBit('groups', []),
      memberBit('years', []),
      memberBit('bpm', []),
      memberBit('bpm', ['100']),
      memberBit('key', []),
      memberBit('key', ['5A']),
      memberBit('length', []),
      memberBit('length', ['0:30']),
    ];
    expect(keys.members).toBe(bits.reduce((sum: number, bit) => sum + bit!, 0));
    expect(keys.folderId).toBe(9);
    expect(sortKeysOf(facts()).members).toBe(0);
  });
});
