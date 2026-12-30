import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { TuneIndexRecord } from '@sidablist/analysis';
import {
  ALL_NODE,
  COLUMNS,
  type ColumnId,
  type FileRow,
  type NodeRef,
  type RowsQuery,
  type SortDirection,
  type StorageInbound,
  type StorageOutbound,
} from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  DECLINE_FM,
  FOERKLAEDD_GUD_7SID,
  MASTER_AND_SERVANT,
  RSID_12345,
  sidBytes,
  withHeader,
} from '../__fixtures__/sids.js';
import { createCollection, type Collection } from '../collection/collection.js';
import { serveCollection } from '../collection/serve-collection.js';
import { windows1252Bytes } from '../hvsc/__fixtures__/documents.js';
import { openDatabase } from '../store.js';
import { camelotRank } from './groupings.js';
import { createQueries, type Queries } from './queries.js';
import { deriveScan } from './scan-records.js';

const fast = {
  log: { warn: () => undefined, error: () => undefined },
  offlinePollMs: 40,
  watchRetryMs: 40,
  changedIntervalMs: 10,
  progressIntervalMs: 5,
  folderWatch: { debounceMs: 30, rootCheckMs: 40 },
};
const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex');
const waitFor = (check: () => void): Promise<void> =>
  vi.waitFor(check, { timeout: 8000, interval: 15 });

function tune(fields: {
  title: string;
  author: string;
  released: string;
  songs?: number;
  start?: number;
}): Uint8Array {
  const bytes = withHeader(sidBytes(MASTER_AND_SERVANT), fields);
  bytes.set([0, fields.songs ?? 1, 0, fields.start ?? 1], 14);
  return bytes;
}

/**
 * Seven tunes laid out as HVSC is, with its documents beside them. The composers differ in case, so a
 * binary sort and a case-folded one disagree; `alpha` and `charlie` tie on everything but title.
 */
const TUNES = {
  charlie: {
    path: 'MUSICIANS/B/Beta/charlie.sid',
    bytes: tune({ title: 'Charlie', author: 'beta', released: '1989 Zulu Crew' }),
    lengths: '2:00',
  },
  alpha: {
    path: 'MUSICIANS/B/Beta/alpha.sid',
    bytes: tune({ title: 'alpha', author: 'beta', released: '1989 Zulu Crew' }),
    lengths: '2:00',
  },
  bravo: {
    path: 'MUSICIANS/A/Alpha/bravo.sid',
    bytes: tune({
      title: 'Bravo',
      author: 'Alpha Person',
      released: '1991 Yankee Inc',
      songs: 3,
      start: 2,
    }),
    lengths: '7:00 0:45 0:05',
  },
  delta: {
    path: 'MUSICIANS/G/Gamma/delta.sid',
    bytes: tune({ title: 'delta', author: 'Gamma Person', released: '198? Xray' }),
    lengths: '0:10',
  },
  echo: {
    path: 'MUSICIANS/D/delta/echo.sid',
    bytes: tune({ title: 'Echo', author: 'delta person', released: '<?>' }),
    lengths: undefined,
  },
  foxtrot: {
    path: 'MUSICIANS/G/Gamma/foxtrot.sid',
    bytes: tune({ title: 'Foxtrot', author: 'Gamma Person', released: '1991 Yankee Inc' }),
    lengths: '6:00',
  },
  golf: {
    path: 'MUSICIANS/B/abba/golf.sid',
    bytes: tune({ title: 'Golf', author: 'Alpha Person', released: '1991 Yankee Inc' }),
    lengths: '1:00',
  },
} as const;
type TuneName = keyof typeof TUNES;
const NAMES = Object.keys(TUNES) as TuneName[];

const STIL = `/MUSICIANS/A/Alpha/bravo.sid
(#1)
  TITLE: First Song
 ARTIST: Artist One
(#2)
  TITLE: Second Song
 ARTIST: Artist Two
  TITLE: Third Song
 ARTIST: Artist Three

/MUSICIANS/G/Gamma/foxtrot.sid
(#1)
  TITLE: Vogue
 ARTIST: Madonna
  TITLE: Holiday
 ARTIST: Madonna
`;

function record(
  sidHash: string,
  subtune: number,
  fields: { camelot?: string; beatFrames?: number | null; key?: boolean },
): TuneIndexRecord {
  const beatFrames = fields.beatFrames ?? null;
  return {
    sidHash,
    subtune,
    loopStartFrame: 0,
    loopPeriodFrames: 6700,
    endedAtFrame: null,
    sectionBoundaries: [],
    detectedMoments: [],
    tonic: 0,
    mode: 'minor',
    camelot: fields.camelot ?? '5A',
    tuningReferenceHz: 440,
    tuningCents: 0,
    keyConfidence: fields.key === false ? 'none' : 'strong',
    scalePitchClasses: [],
    beatGrid:
      beatFrames === null ? null : { beatFrames, beatOneFrame: 0, startFrame: 0, endFrame: null },
    beatConfidence: beatFrames === null ? 'none' : 'strong',
    callsPerFrame: 1,
    exactCallsPerFrame: 1,
    timingMode: 'exact',
    formatVersion: 7,
    computedAt: '2026-01-01T00:00:00.000Z',
  } as TuneIndexRecord;
}

interface World {
  readonly db: DatabaseSync;
  readonly collection: Collection;
  readonly source: string;
  readonly hash: Readonly<Record<TuneName, string>>;
  readonly close: () => void;
}

const worlds: World[] = [];
afterAll(() => {
  for (const world of worlds) world.close();
});

/** The tunes above, indexed and scanned; `duplicate` adds a second place for `charlie`. */
async function buildWorld(options: { duplicate: boolean }): Promise<World> {
  const dir = mkdtempSync(join(tmpdir(), 'storage-queries-'));
  const root = join(dir, 'C64Music');
  const put = (path: string, bytes: Uint8Array | string): void => {
    const file = join(root, ...path.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  };
  for (const name of NAMES) put(TUNES[name].path, TUNES[name].bytes);
  put('MUSICIANS/B/abba/broken.sid', sidBytes(MASTER_AND_SERVANT).slice(0, 30));
  if (options.duplicate) put('GAMES/Copies/charlie_copy.sid', TUNES.charlie.bytes);
  put('DOCUMENTS/HVSC.txt', 'High Voltage SID Collection\nRelease 86\n');
  put('DOCUMENTS/STIL.txt', windows1252Bytes(STIL));
  const lengths = NAMES.flatMap((name) =>
    TUNES[name].lengths === undefined
      ? []
      : [`; /${TUNES[name].path}`, `${md5(TUNES[name].bytes)}=${TUNES[name].lengths}`],
  );
  put('DOCUMENTS/Songlengths.md5', ['[Database]', ...lengths, ''].join('\n'));

  const db = openDatabase(':memory:');
  const collection = createCollection(db, fast);
  const close = (): void => {
    collection.close();
    if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  };
  const hash = Object.fromEntries(NAMES.map((name) => [name, md5(TUNES[name].bytes)])) as Record<
    TuneName,
    string
  >;
  try {
    const info = await collection.addFolder(root);
    await waitFor(() => {
      const source = collection.sources()[0];
      expect(source?.status).toBe('watching');
      expect(source?.read).toBe(source?.total);
      expect(source?.tunes).toBe(options.duplicate ? 9 : 8);
    });
    for (const [name, subtune, fields] of [
      ['charlie', 1, { beatFrames: 20, camelot: '5A' }],
      ['bravo', 1, { beatFrames: 30, camelot: '1A' }],
      ['bravo', 2, { beatFrames: 25, camelot: '12B' }],
      ['delta', 1, { beatFrames: null, camelot: '3B' }],
      ['golf', 1, { beatFrames: 40, camelot: '10A' }],
      ['foxtrot', 1, { beatFrames: 15, key: false }],
    ] as const) {
      collection.putScanRecord(record(hash[name], subtune, fields));
    }
    const world = { db, collection, source: info.id, hash, close };
    worlds.push(world);
    return world;
  } catch (error) {
    close();
    throw error;
  }
}

const root = (grouping: NodeRef['grouping']): NodeRef => ({ grouping, path: [] });
const page = (
  q: Queries,
  node: NodeRef,
  column: ColumnId,
  direction: SortDirection,
  offset = 0,
  limit = 100,
) => q.rows({ node, search: null, sort: { column, direction }, offset, limit });
const titles = (rows: readonly FileRow[]): string[] => rows.map((row) => row.title);
const values = (nodes: readonly { ref: NodeRef }[]): string[] =>
  nodes.map((node) => node.ref.path.at(-1)!);

let world: World;
let flat: World;
let q: Queries;
beforeAll(async () => {
  world = await buildWorld({ duplicate: true });
  flat = await buildWorld({ duplicate: false });
  q = createQueries(world.db);
}, 30_000);

describe('tree', () => {
  it('lists All, the grouping roots in browse order with their tunes, then each source with its places', () => {
    const [all, ...nodes] = q.tree(null, null);
    expect(all).toEqual({
      ref: ALL_NODE,
      label: 'All',
      count: 8,
      hasChildren: false,
      offline: false,
    });
    expect(q.tree(ALL_NODE, null)).toEqual([]);
    expect(nodes.slice(0, 8).map((n) => [n.ref.grouping, n.label])).toEqual([
      ['composers', 'Composers'],
      ['groups', 'Groups'],
      ['years', 'Years'],
      ['covers', 'Covers'],
      ['bpm', 'BPM'],
      ['key', 'Key'],
      ['length', 'Length'],
      ['chip', 'Chip'],
    ]);
    const counts = Object.fromEntries(nodes.slice(0, 8).map((n) => [n.ref.grouping, n.count]));
    expect(counts).toMatchObject({
      composers: 7,
      groups: 6,
      years: 5,
      covers: 2,
      bpm: 4,
      key: 4,
      length: 6,
    });
    expect(nodes.slice(0, 8).every((n) => n.hasChildren === n.count > 0)).toBe(true);
    expect(nodes.slice(0, 8).every((n) => n.ref.path.length === 0 && !n.offline)).toBe(true);
    expect(nodes.slice(8)).toEqual([
      {
        ref: { grouping: 'sources', path: [world.source] },
        label: 'C64Music',
        count: 9,
        hasChildren: true,
        offline: false,
      },
    ]);
  });

  it('orders composers, groups and covers without regard to case, years and buckets as their kind', () => {
    const labels = (node: NodeRef): string[] => q.tree(node, null).map((n) => n.label);
    expect(labels(root('composers'))).toEqual([
      'Alpha Person',
      'beta',
      'delta person',
      'Gamma Person',
    ]);
    expect(labels(root('groups'))).toEqual(['Xray', 'Yankee Inc', 'Zulu Crew']);
    expect(values(q.tree(root('years'), null))).toEqual(['1989', '1991']);
    expect(labels(root('covers'))).toEqual(['Artist One', 'Artist Three', 'Artist Two', 'Madonna']);
    expect(labels({ grouping: 'covers', path: ['Madonna'] })).toEqual(['Holiday', 'Vogue']);
    expect(values(q.tree(root('bpm'), null))).toEqual(['<80', '100', '120', '150', '160+']);
    expect(values(q.tree(root('key'), null))).toEqual(['1A', '3B', '5A', '10A', '12B']);
    expect(values(q.tree(root('length'), null))).toEqual(['<0:30', '0:30', '2:00', '>5:00']);
  });

  it('echoes each child as a path under its parent, with its tunes and whether it has children', () => {
    expect(q.tree(root('composers'), null)[1]).toEqual({
      ref: { grouping: 'composers', path: ['beta'] },
      label: 'beta',
      count: 2,
      hasChildren: false,
      offline: false,
    });
    const madonna = q.tree(root('covers'), null).find((n) => n.label === 'Madonna');
    expect(madonna).toMatchObject({ count: 1, hasChildren: true });
    expect(q.tree(madonna!.ref, null)[0]).toEqual({
      ref: { grouping: 'covers', path: ['Madonna', 'holiday'] },
      label: 'Holiday',
      count: 1,
      hasChildren: false,
      offline: false,
    });
  });

  it('orders folders without regard to case and counts each place beneath them', () => {
    const top = { grouping: 'sources', path: [world.source] } as const;
    expect(q.tree(top, null).map((n) => [n.label, n.count])).toEqual([
      ['GAMES', 1],
      ['MUSICIANS', 8],
    ]);
    const musicians = { grouping: 'sources', path: [world.source, 'MUSICIANS'] } as const;
    expect(q.tree(musicians, null).map((n) => n.label)).toEqual(['A', 'B', 'D', 'G']);
    const b = { grouping: 'sources', path: [world.source, 'MUSICIANS', 'B'] } as const;
    expect(q.tree(b, null).map((n) => [n.label, n.count, n.hasChildren])).toEqual([
      ['abba', 2, false],
      ['Beta', 2, false],
    ]);
  });

  it('marks an offline source, and the folders beneath it, offline', async () => {
    const other = await buildWorld({ duplicate: false });
    const queries = createQueries(other.db);
    other.db.prepare("UPDATE sources SET status = 'offline'").run();
    const [node] = queries.tree(null, null).slice(9);
    expect(node).toMatchObject({ offline: true, count: 8 });
    expect(queries.tree(node!.ref, null).every((child) => child.offline)).toBe(true);
  }, 15_000);

  it('hides a source that is being removed', async () => {
    const other = await buildWorld({ duplicate: false });
    const queries = createQueries(other.db);
    await other.collection.removeSource(other.source);
    expect(queries.tree(null, null).slice(9)).toEqual([]);
  }, 15_000);

  it('throws for a node that is not there', () => {
    const bad: unknown[] = [
      { grouping: 'composers', path: ['nobody'] },
      { grouping: 'covers', path: ['Madonna', 'no song'] },
      { grouping: 'sources', path: [] },
      { grouping: 'sources', path: ['no-such-source'] },
      { grouping: 'bogus', path: [] },
      { grouping: 'composers', path: [7] },
      { grouping: 'composers' },
      { grouping: 'all', path: ['x'] },
    ];
    for (const node of bad) {
      expect(() => q.tree(node as NodeRef, null)).toThrow(/no such node/);
      expect(() => page(q, node as NodeRef, 'title', 'ascending')).toThrow(/no such node/);
    }
  });
});

/** A collection for one test over folders of `files`, one source each, read and watching. */
async function collectionOf(
  ...folders: Readonly<Record<string, Uint8Array>>[]
): Promise<{ db: DatabaseSync; queries: Queries; sources: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'storage-queries-small-'));
  const db = openDatabase(':memory:');
  const collection = createCollection(db, fast);
  onTestFinished(() => {
    collection.close();
    db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const sources: string[] = [];
  for (const [index, files] of folders.entries()) {
    const root = join(dir, `source-${index}`);
    mkdirSync(root);
    for (const [name, bytes] of Object.entries(files)) {
      const file = join(root, ...name.split('/'));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
    sources.push((await collection.addFolder(root)).id);
  }
  await waitFor(() => {
    for (const source of collection.sources()) {
      expect(source.status).toBe('watching');
      expect(source.read).toBe(source.total);
    }
  });
  return { db, queries: createQueries(db), sources };
}

describe('a source with nothing indexed under it', () => {
  it('is an empty node, listed with no tunes, and it has no children and no rows', async () => {
    const { db, queries, sources } = await collectionOf({ 'a.sid': sidBytes(RSID_12345) }, {});
    const ref: NodeRef = { grouping: 'sources', path: [sources[1]!] };
    expect(queries.tree(null, null).at(-1)).toMatchObject({ ref, count: 0, hasChildren: false });

    expect(queries.tree(ref, null)).toEqual([]);
    expect(page(queries, ref, 'title', 'ascending')).toEqual({
      total: 0,
      rows: [],
      partial: false,
    });
    const beneath: NodeRef = { grouping: 'sources', path: [sources[1]!, 'nothing'] };
    expect(() => queries.tree(beneath, null)).toThrow(/no such node/);

    db.prepare("UPDATE sources SET status = 'removing' WHERE id = ?").run(sources[1]!);
    expect(() => queries.tree(ref, null)).toThrow(/no such node/);
    expect(() => page(queries, ref, 'title', 'ascending')).toThrow(/no such node/);
  });
});

describe('a tune whose header has no title', () => {
  it('sorts by its file name among the titled ones, both ways', async () => {
    const titled = (title: string): Uint8Array => withHeader(sidBytes(RSID_12345), { title });
    const { queries, sources } = await collectionOf({
      'zz.sid': titled('Alpha'),
      'Mike.sid': titled(''),
      'aa.sid': titled('Zulu'),
    });
    const ref: NodeRef = { grouping: 'sources', path: [sources[0]!] };
    expect(titles(page(queries, ref, 'title', 'ascending').rows)).toEqual([
      'Alpha',
      'Mike.sid',
      'Zulu',
    ]);
    expect(titles(page(queries, ref, 'title', 'descending').rows)).toEqual([
      'Zulu',
      'Mike.sid',
      'Alpha',
    ]);
  });
});

describe('files with the same content and no title to show', () => {
  it('each show their own file name, whether the content parses or not', async () => {
    const unreadable = sidBytes(MASTER_AND_SERVANT).slice(0, 30);
    const untitled = withHeader(sidBytes(RSID_12345), { title: '' });
    const { queries, sources } = await collectionOf({
      'broken one.sid': unreadable,
      'broken two.sid': unreadable,
      'untitled one.sid': untitled,
      'untitled two.sid': untitled,
    });
    const ref: NodeRef = { grouping: 'sources', path: [sources[0]!] };
    const rows = page(queries, ref, 'title', 'ascending').rows;
    expect(rows.map((row) => [row.fileName, row.title]).sort()).toEqual(
      ['broken one.sid', 'broken two.sid', 'untitled one.sid', 'untitled two.sid'].map((name) => [
        name,
        name,
      ]),
    );
  });
});

describe('values HVSC writes as <?>', () => {
  const file = (title: string, author: string, songs = 1, start = 1): Uint8Array =>
    tune({ title, author, released: '1990 Group', songs, start });
  const files = {
    'MUSICIANS/A/mixed.sid': file('<?>', '<?>', 3, 2),
    'MUSICIANS/A/nobody.sid': file('Nobody', 'Zed Composer'),
    'MUSICIANS/A/partly.sid': file('Partly <?>', 'D. Ritter <?>'),
    'MUSICIANS/A/anon.sid': file('Anon', ''),
  };
  const STIL_UNKNOWNS = `/MUSICIANS/A/mixed.sid
(#1)
  TITLE: One
 ARTIST: <?>
  TITLE: Two
 ARTIST: Zulu
(#2)
  TITLE: Three
 ARTIST: <?>
  TITLE: Four
 ARTIST: Mike
  TITLE: Five
(#3)
  TITLE: Six
 ARTIST: Alpha
  TITLE: Seven
 ARTIST: Mike

/MUSICIANS/A/nobody.sid
(#1)
  TITLE: Eight
 ARTIST: <?>
  TITLE: <?>
 ARTIST: <?>

/MUSICIANS/A/partly.sid
(#1)
  NAME: <?>

/MUSICIANS/A/anon.sid
(#1)
  TITLE: Ten
 ARTIST: November
`;

  let queries: Queries;
  let source: NodeRef;
  const sorted = (column: ColumnId, direction: SortDirection): string[] =>
    page(queries, source, column, direction).rows.map((row) => row.fileName);
  const rowOf = (fileName: string): FileRow =>
    page(queries, source, 'title', 'ascending').rows.find((row) => row.fileName === fileName)!;

  beforeEach(async () => {
    const built = await collectionOf({
      ...files,
      'DOCUMENTS/STIL.txt': windows1252Bytes(STIL_UNKNOWNS),
      'DOCUMENTS/Songlengths.md5': windows1252Bytes('[Database]\n'),
    });
    queries = built.queries;
    source = { grouping: 'sources', path: [built.sources[0]!] };
    await waitFor(() => expect(rowOf('anon.sid').artist).toBe('November'));
  }, 15_000);

  it('reads an unknown or blank composer as Unknown and sorts it last both ways', () => {
    expect(rowOf('mixed.sid').composer).toBe('Unknown');
    expect(rowOf('anon.sid').composer).toBe('Unknown');
    expect(rowOf('partly.sid').composer).toBe('D. Ritter <?>');
    expect(sorted('composer', 'ascending').slice(0, 2)).toEqual(['partly.sid', 'nobody.sid']);
    expect(sorted('composer', 'descending').slice(0, 2)).toEqual(['nobody.sid', 'partly.sid']);
  });

  it('shows and sorts a title of <?> by the file name', () => {
    expect(rowOf('mixed.sid').title).toBe('mixed.sid');
    expect(rowOf('partly.sid').title).toBe('Partly <?>');
    expect(sorted('title', 'ascending')).toEqual([
      'anon.sid',
      'mixed.sid',
      'nobody.sid',
      'partly.sid',
    ]);
  });

  it('lists every artist of a file, the start subtune first and Unknown once at the end', () => {
    expect(rowOf('mixed.sid').artist).toBe('Mike / Zulu / Alpha / Unknown');
    expect(rowOf('nobody.sid').artist).toBe('Unknown');
    expect(rowOf('partly.sid').artist).toBe('');
  });

  it('sorts by the first known artist, and a file with none as missing', () => {
    expect(sorted('artist', 'ascending').slice(0, 2)).toEqual(['mixed.sid', 'anon.sid']);
    expect(sorted('artist', 'descending').slice(0, 2)).toEqual(['anon.sid', 'mixed.sid']);
    // By title between themselves, in both directions.
    for (const direction of ['ascending', 'descending'] as const) {
      expect(sorted('artist', direction).slice(2)).toEqual(['nobody.sid', 'partly.sid']);
    }
  });

  it('reads a song title or subtune name of <?> as Unknown', () => {
    const nobody = rowOf('nobody.sid').sidHash;
    expect(queries.subtunes(nobody).map((row) => row.title)).toEqual(['Eight / Unknown']);
    const partly = rowOf('partly.sid').sidHash;
    expect(queries.subtunes(partly).map((row) => row.title)).toEqual(['Unknown']);
  });

  it('puts Unknown at the end of a subtune row artist too', () => {
    const mixed = rowOf('mixed.sid').sidHash;
    expect(queries.subtunes(mixed).map((row) => row.artist)).toEqual([
      'Zulu / Unknown',
      'Mike / Unknown',
      'Alpha / Mike',
    ]);
  });
});

/** What sorting by `column` should see of a row: the start subtune's values, and null where missing. */
const CHIP_RANK = { any: 0, '6581': 1, '8580': 2 } as const;
const blank = (text: string): string | null => (text === '' ? null : text);
const known = (text: string): string | null =>
  text === 'Unknown' ? null : blank(text.toLowerCase());
const KEYS: Record<ColumnId, (row: FileRow) => string | number | null> = {
  title: (row) => row.title.toLowerCase(),
  composer: (row) => known(row.composer),
  // The column sorts by the first of the artists it lists.
  artist: (row) => known(row.artist.split(' / ')[0]!),
  year: (row) => blank(row.year),
  length: (row) => row.lengthMs,
  bpm: (row) => row.bpm,
  key: (row) => camelotRank(row.musicalKey),
  chip: (row) => (row.chipModel === null ? null : CHIP_RANK[row.chipModel]),
  clock: (row) => row.clock,
  subtunes: (row) => (row.readable ? row.subtunes : null),
  sids: (row) => (row.readable ? row.sids : null),
  group: (row) => blank(row.group.toLowerCase()),
  folder: (row) => blank(row.folder.toLowerCase()),
};
const order = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The rows in the order the contract gives: missing last either way, then title, then hash, then
 * place. Folder is a key of the tune, not of the place: a duplicate sorts with its tune's first place.
 */
function expectedOrder(
  rows: readonly FileRow[],
  column: ColumnId,
  direction: SortDirection,
): FileRow[] {
  const sign = direction === 'ascending' ? 1 : -1;
  const first = new Map<string, FileRow>();
  for (const row of rows) {
    const known = first.get(row.sidHash);
    if (known === undefined || row.place < known.place) first.set(row.sidHash, row);
  }
  const key = (row: FileRow) => KEYS[column](column === 'folder' ? first.get(row.sidHash)! : row);
  return [...rows].sort((a, b) => {
    const [ka, kb] = [key(a), key(b)];
    if (ka === null && kb !== null) return 1;
    if (ka !== null && kb === null) return -1;
    const byKey = ka === null || kb === null ? 0 : sign * order(ka, kb);
    return (
      byKey ||
      order(a.title.toLowerCase(), b.title.toLowerCase()) ||
      order(a.sidHash, b.sidHash) ||
      a.place - b.place
    );
  });
}

describe('rows', () => {
  it('returns each tune with its text, its start subtune and its scan', () => {
    const { total, rows } = page(q, root('composers'), 'title', 'ascending');
    expect(total).toBe(7);
    expect(titles(rows)).toEqual(['alpha', 'Bravo', 'Charlie', 'delta', 'Echo', 'Foxtrot', 'Golf']);
    const bravo = rows.find((row) => row.title === 'Bravo');
    expect(bravo).toMatchObject({
      rowKey: world.hash.bravo,
      sidHash: world.hash.bravo,
      fileName: 'bravo.sid',
      composer: 'Alpha Person',
      artist: 'Artist Two / Artist Three / Artist One',
      year: '1991',
      group: 'Yankee Inc',
      folder: 'C64Music/MUSICIANS/A/Alpha',
      lengthMs: 45_000,
      bpm: deriveScan(record('', 2, { beatFrames: 25 }), false).bpm,
      musicalKey: '12B',
      subtunes: 3,
      startSubtune: 2,
      sids: 1,
      fm: false,
      readable: true,
    });
    expect(bravo!.place).toBeGreaterThan(0);
    expect(rows.find((row) => row.title === 'Echo')).toMatchObject({
      year: '',
      group: '',
      artist: '',
      lengthMs: null,
      bpm: null,
      musicalKey: null,
    });
    expect(rows.find((row) => row.title === 'delta')).toMatchObject({
      year: '198?',
      group: 'Xray',
    });
  });

  it('sorts by every column both ways, missing values last and ties by title then hash', () => {
    const every = (node: NodeRef) => page(q, node, 'title', 'ascending').rows;
    for (const node of [
      root('composers'),
      { grouping: 'sources', path: [world.source] } as const,
    ]) {
      const rows = every(node);
      for (const column of COLUMNS) {
        for (const direction of ['ascending', 'descending'] as const) {
          const got = page(q, node, column, direction).rows.map((row) => row.rowKey);
          expect(got, `${node.grouping} ${column} ${direction}`).toEqual(
            expectedOrder(rows, column, direction).map((row) => row.rowKey),
          );
        }
      }
    }
  });

  it('sorts a per-subtune column by the start subtune, and puts the tunes without a value last either way', () => {
    const length = (direction: SortDirection) =>
      titles(page(q, root('composers'), 'length', direction).rows);
    expect(length('ascending')).toEqual([
      'delta',
      'Bravo',
      'Golf',
      'alpha',
      'Charlie',
      'Foxtrot',
      'Echo',
    ]);
    expect(length('descending')).toEqual([
      'Foxtrot',
      'alpha',
      'Charlie',
      'Golf',
      'Bravo',
      'delta',
      'Echo',
    ]);
    const bpm = (direction: SortDirection) =>
      titles(page(q, root('composers'), 'bpm', direction).rows);
    expect(bpm('ascending')).toEqual([
      'Golf',
      'Bravo',
      'Charlie',
      'Foxtrot',
      'alpha',
      'delta',
      'Echo',
    ]);
    expect(bpm('descending')).toEqual([
      'Foxtrot',
      'Charlie',
      'Bravo',
      'Golf',
      'alpha',
      'delta',
      'Echo',
    ]);
    const key = (direction: SortDirection) =>
      titles(page(q, root('composers'), 'key', direction).rows);
    // Bravo's start subtune is 2, whose key is 12B; its first subtune's 1A does not count.
    expect(key('ascending')).toEqual([
      'delta',
      'Charlie',
      'Golf',
      'Bravo',
      'alpha',
      'Echo',
      'Foxtrot',
    ]);
    expect(key('descending')).toEqual([
      'Bravo',
      'Golf',
      'Charlie',
      'delta',
      'alpha',
      'Echo',
      'Foxtrot',
    ]);
  });

  it('pages a node with its total, and answers a page past the end with the total alone', () => {
    const all = page(q, root('years'), 'title', 'descending').rows;
    expect(all).toHaveLength(5);
    const paged = [0, 2, 4].flatMap(
      (offset) => page(q, root('years'), 'title', 'descending', offset, 2).rows,
    );
    expect(paged).toEqual(all);
    expect(page(q, root('years'), 'title', 'descending', 4, 2)).toMatchObject({ total: 5 });
    expect(page(q, root('years'), 'title', 'descending', 4, 2).rows).toHaveLength(1);
    expect(page(q, root('years'), 'title', 'descending', 5, 2)).toEqual({
      total: 5,
      rows: [],
      partial: false,
    });
    expect(page(q, root('years'), 'title', 'descending', 0, 0)).toEqual({
      total: 5,
      rows: [],
      partial: false,
    });
    expect(page(q, { grouping: 'years', path: ['1989'] }, 'title', 'ascending')).toMatchObject({
      total: 2,
    });
  });

  it('returns an empty page for a grouping with nothing in it, and throws for a malformed query', () => {
    const empty = createQueries(openDatabase(':memory:'));
    const nothing = { total: 0, rows: [], partial: false };
    expect(page(empty, root('bpm'), 'title', 'ascending')).toEqual(nothing);
    expect(page(empty, ALL_NODE, 'title', 'ascending')).toEqual(nothing);
    expect(empty.tree(null, null)[0]).toMatchObject({ ref: ALL_NODE, count: 0 });
    expect(
      empty
        .tree(null, null)
        .slice(1, 9)
        .every((n) => n.count === 0 && !n.hasChildren),
    ).toBe(true);
    const query = {
      node: root('years'),
      search: null,
      sort: { column: 'title', direction: 'ascending' },
    };
    const bad: unknown[] = [
      { ...query, offset: -1, limit: 5 },
      { ...query, offset: 0, limit: 1.5 },
      { ...query, offset: 0 },
      { ...query, sort: { column: 'nope', direction: 'ascending' }, offset: 0, limit: 5 },
      { ...query, sort: { column: 'title', direction: 'sideways' }, offset: 0, limit: 5 },
      null,
    ];
    for (const one of bad) expect(() => q.rows(one as RowsQuery)).toThrow(/not a rows query/);
  });

  it('refuses a search that is not text, and best match while browsing', () => {
    const query = { node: ALL_NODE, offset: 0, limit: 5 };
    const sort = { column: 'title', direction: 'ascending' };
    for (const search of [5, undefined, ['delta']]) {
      expect(() => q.tree(null, search as unknown as string)).toThrow(/not a search/);
      expect(() => q.tree(ALL_NODE, search as unknown as string)).toThrow(/not a search/);
      expect(() => q.rows({ ...query, search, sort } as unknown as RowsQuery)).toThrow(
        /not a rows query/,
      );
    }
    for (const search of [null, '', '  ']) {
      expect(() => q.rows({ ...query, search, sort: null })).toThrow(/not a rows query/);
    }
    expect(q.rows({ ...query, search: 'delta', sort: null })).toEqual(
      page(q, ALL_NODE, 'title', 'ascending', 0, 5),
    );
  });

  it('pages All at every column both ways, each tune once, with no gap or repeat', () => {
    const count = q.tree(null, null)[0]!.count;
    for (const column of COLUMNS) {
      for (const direction of ['ascending', 'descending'] as const) {
        const label = `${column} ${direction}`;
        const whole = page(q, ALL_NODE, column, direction);
        expect(whole.total, label).toBe(count);
        expect(new Set(whole.rows.map((row) => row.sidHash)).size, label).toBe(count);
        // The first, a middle and the last page: the last two are read from the far end.
        const paged = [0, 3, 6].flatMap(
          (offset) => page(q, ALL_NODE, column, direction, offset, 3).rows,
        );
        expect(paged, label).toEqual(whole.rows);
      }
    }
  });

  it('shows a tune with two places once in All, at its first, and an unreadable one by its name', () => {
    const { rows } = page(q, ALL_NODE, 'title', 'ascending');
    const sourceNode = { grouping: 'sources', path: [world.source] } as const;
    const places = page(q, sourceNode, 'title', 'ascending')
      .rows.filter((row) => row.sidHash === world.hash.charlie)
      .map((row) => row.place);
    expect(rows.filter((row) => row.sidHash === world.hash.charlie)).toMatchObject([
      { rowKey: world.hash.charlie, place: Math.min(...places) },
    ]);
    expect(rows.find((row) => !row.readable)).toMatchObject({
      fileName: 'broken.sid',
      title: 'broken.sid',
    });
  });

  it('shows a duplicate once under a grouping and once per folder under Sources', () => {
    const grouped = page(q, root('composers'), 'title', 'ascending').rows;
    const charlie = grouped.filter((row) => row.sidHash === world.hash.charlie);
    expect(charlie).toHaveLength(1);
    expect(charlie[0]!.rowKey).toBe(world.hash.charlie);

    const sourceNode = { grouping: 'sources', path: [world.source] } as const;
    const sourced = page(q, sourceNode, 'title', 'ascending');
    expect(sourced.total).toBe(9);
    const copies = sourced.rows.filter((row) => row.sidHash === world.hash.charlie);
    expect(copies.map((row) => [row.fileName, row.folder])).toEqual([
      expect.arrayContaining([expect.stringMatching(/^charlie/)]),
      expect.arrayContaining([expect.stringMatching(/^charlie/)]),
    ]);
    expect(copies.map((row) => row.folder).sort()).toEqual([
      'C64Music/GAMES/Copies',
      'C64Music/MUSICIANS/B/Beta',
    ]);
    expect(copies.map((row) => row.rowKey)).toEqual(copies.map((row) => String(row.place)));
    expect(copies[0]!.place).toBeLessThan(copies[1]!.place);
    expect(new Set(sourced.rows.map((row) => row.rowKey)).size).toBe(9);

    const folder = { grouping: 'sources', path: [world.source, 'GAMES'] } as const;
    expect(page(q, folder, 'title', 'ascending').rows.map((row) => row.fileName)).toEqual([
      'charlie_copy.sid',
    ]);
  });

  it('lists a file that could not be read under Sources by its file name', () => {
    const rows = page(q, { grouping: 'sources', path: [world.source] }, 'title', 'ascending').rows;
    expect(rows.find((row) => row.fileName === 'broken.sid')).toMatchObject({
      title: 'broken.sid',
      readable: false,
      composer: 'Unknown',
      subtunes: 0,
      lengthMs: null,
    });
  });

  it('reads a page the same off the sort index as from the node sorted whole', () => {
    const windows = [
      [0, 3],
      [2, 3],
      [5, 2],
      [0, 100],
      [6, 100],
      [3, 0],
    ] as const;
    const nodes = (w: World): NodeRef[] => [
      root('composers'),
      root('years'),
      { grouping: 'composers', path: ['beta'] },
      { grouping: 'length', path: ['0:30'] },
      { grouping: 'bpm', path: ['100'] },
      { grouping: 'key', path: ['10A'] },
      root('bpm'),
      root('covers'),
      { grouping: 'sources', path: [w.source] },
      { grouping: 'sources', path: [w.source, 'MUSICIANS', 'B'] },
    ];
    for (const w of [world, flat]) {
      const whole = createQueries(w.db, { scanFrom: Infinity, cheapScanFrom: Infinity });
      // `nearEnd: 0` sends a middle page of a Sources node down the path that finds each tune's
      // place afterwards, which is right only where no tune has two places in the node.
      const scanned = createQueries(w.db, { scanFrom: 0, cheapScanFrom: 0, nearEnd: 0 });
      for (const node of nodes(w)) {
        for (const column of COLUMNS) {
          for (const direction of ['ascending', 'descending'] as const) {
            for (const [offset, limit] of windows) {
              const label = `${node.grouping}/${node.path.length} ${column} ${direction} ${offset}+${limit}`;
              const expected = page(whole, node, column, direction, offset, limit);
              expect(page(scanned, node, column, direction, offset, limit), label).toEqual(
                expected,
              );
            }
          }
        }
      }
    }
  });
});

describe('subtunes', () => {
  it('returns one row per subtune with its own length, scan and cover, a medley joined', () => {
    const rows = q.subtunes(world.hash.bravo);
    expect(rows).toEqual([
      {
        subtune: 1,
        title: 'First Song',
        artist: 'Artist One',
        lengthMs: 420_000,
        bpm: deriveScan(record('', 1, { beatFrames: 30 }), false).bpm,
        musicalKey: '1A',
      },
      {
        subtune: 2,
        title: 'Second Song / Third Song',
        artist: 'Artist Two / Artist Three',
        lengthMs: 45_000,
        bpm: deriveScan(record('', 2, { beatFrames: 25 }), false).bpm,
        musicalKey: '12B',
      },
      { subtune: 3, title: '', artist: '', lengthMs: 5000, bpm: null, musicalKey: null },
    ]);
  });

  it('names a medley by every cover and its artist once, and a tune with none by nothing', () => {
    expect(q.subtunes(world.hash.foxtrot)).toEqual([
      expect.objectContaining({ subtune: 1, title: 'Vogue / Holiday', artist: 'Madonna' }),
    ]);
    expect(q.subtunes(world.hash.echo)).toEqual([
      { subtune: 1, title: '', artist: '', lengthMs: null, bpm: null, musicalKey: null },
    ]);
  });

  it('is empty for a hash that is not a tune, and for a file that could not be read', () => {
    expect(q.subtunes('0'.repeat(32))).toEqual([]);
    const hash = world.db.prepare('SELECT sid_hash FROM tunes WHERE readable = 0').get()?.[
      'sid_hash'
    ] as string;
    expect(q.subtunes(hash)).toEqual([]);
  });
});

describe('chip buckets', () => {
  it('orders them as the chips, then the SID counts, then FM', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'storage-queries-chip-'));
    const db = openDatabase(':memory:');
    const collection = createCollection(db, fast);
    try {
      for (const [name, fixture] of [
        ['a.sid', MASTER_AND_SERVANT],
        ['b.sid', FOERKLAEDD_GUD_7SID],
        ['c.sid', DECLINE_FM],
        ['d.sid', RSID_12345],
      ] as const) {
        writeFileSync(join(dir, name), sidBytes(fixture));
      }
      await collection.addFolder(dir);
      await waitFor(() => expect(collection.sources()[0]?.tunes).toBe(4));
      await waitFor(() => expect(collection.sources()[0]?.status).toBe('watching'));
      const queries = createQueries(db);
      const chips = values(queries.tree(root('chip'), null));
      expect(chips).toContain('4+');
      expect(chips).toContain('fm');
      const fixed = ['6581', '8580', '2', '3', '4+', 'fm'];
      expect(chips).toEqual(fixed.filter((chip) => chips.includes(chip)));
      const rows = page(queries, { grouping: 'chip', path: ['4+'] }, 'title', 'ascending').rows;
      expect(rows).toMatchObject([{ sids: 7, readable: true }]);
      expect(page(queries, root('chip'), 'title', 'ascending').rows.some((row) => row.fm)).toBe(
        true,
      );
    } finally {
      collection.close();
      db.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  }, 15_000);
});

describe('over a link', () => {
  function connect() {
    const [coreEnd, storageEnd] = createLinkPair<StorageOutbound, StorageInbound>();
    const stop = serveCollection(world.collection, storageEnd);
    const received: StorageOutbound[] = [];
    coreEnd.onMessage((message) => received.push(message));
    const reply = async (id: number): Promise<StorageOutbound> => {
      await waitFor(() => expect(received.some((m) => 'id' in m && m.id === id)).toBe(true));
      return received.find((m) => 'id' in m && m.id === id)!;
    };
    return { coreEnd, reply, stop };
  }

  it('answers tree, rows and subtunes with their results', async () => {
    const { coreEnd, reply, stop } = connect();
    coreEnd.send({ kind: 'tree', id: 1, node: null, search: null });
    coreEnd.send({ kind: 'tree', id: 2, node: root('years'), search: null });
    const query: RowsQuery = {
      node: root('composers'),
      search: null,
      sort: { column: 'length', direction: 'descending' },
      offset: 1,
      limit: 3,
    };
    coreEnd.send({ kind: 'rows', id: 3, query });
    coreEnd.send({ kind: 'subtunes', id: 4, sidHash: world.hash.bravo });

    expect(await reply(1)).toEqual({ kind: 'tree-result', id: 1, nodes: q.tree(null, null) });
    expect(await reply(2)).toEqual({
      kind: 'tree-result',
      id: 2,
      nodes: q.tree(root('years'), null),
    });
    expect(await reply(3)).toEqual({ kind: 'rows-result', id: 3, page: q.rows(query) });
    expect(await reply(4)).toEqual({
      kind: 'subtunes-result',
      id: 4,
      subtunes: q.subtunes(world.hash.bravo),
    });
    stop();
  });

  it('answers failed for a node that is not there and for a query that is malformed', async () => {
    const { coreEnd, reply, stop } = connect();
    const nobody: NodeRef = { grouping: 'composers', path: ['nobody'] };
    coreEnd.send({ kind: 'tree', id: 1, node: nobody, search: null });
    coreEnd.send({
      kind: 'rows',
      id: 2,
      query: {
        node: nobody,
        search: null,
        sort: { column: 'title', direction: 'ascending' },
        offset: 0,
        limit: 5,
      },
    });
    coreEnd.send({
      kind: 'rows',
      id: 3,
      query: {
        node: root('years'),
        search: null,
        sort: { column: 'title', direction: 'ascending' },
        offset: -4,
        limit: 5,
      },
    });
    for (const id of [1, 2, 3]) {
      expect(await reply(id)).toEqual({ kind: 'failed', id, reason: expect.any(String) });
    }
    stop();
  });
});
