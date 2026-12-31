import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  ALL_NODE,
  COLUMNS,
  type NodeRef,
  type RowSort,
  type RowsPage,
  type SortDirection,
  type TreeNodeInfo,
} from '@live-sid/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RSID_12345, sidBytes, withHeader } from '../__fixtures__/sids.js';
import { createCollection } from '../collection/collection.js';
import { createTables } from '../collection/tables.js';
import { windows1252Bytes } from '../hvsc/__fixtures__/documents.js';
import { createIndexStore } from '../index/index-store.js';
import { createQueries, type Queries, type QueriesOptions } from '../index/queries.js';
import { openDatabase } from '../store.js';
import { createSearchIndex } from './search-index.js';
import { ITEMS_PER_ASK, SearchAbandoned } from './searcher.js';

/** Path, title, author, released. File names are searched too, so most say nothing. */
const TUNES = {
  commando1985: ['MUSICIANS/H/Rob/c1.sid', 'Commando', 'Rob Hubbard', '1985 Elite'],
  commando199x: ['MUSICIANS/A/a1.sid', 'Commando', 'Someone Else', '199? Cyberdyne'],
  commando1999: ['MUSICIANS/A/a2.sid', 'Commando', 'Another One', '1999 Newer'],
  commandoUnknown: ['MUSICIANS/A/a3.sid', 'Commando', 'Nobody Known', '???? Nowhere'],
  commandoBlank: ['MUSICIANS/A/a4.sid', 'Commando!', 'Blank Year', ''],
  composerMatch: ['MUSICIANS/B/b1.sid', 'Jingle', 'Commando Frontier', '1987 CF'],
  titleMatch: ['MUSICIANS/B/b2.sid', 'Commando Remix', 'DJ Test', '1990 Mix'],
  coversMatch: ['MUSICIANS/C/medley.sid', 'Medley', 'Cover Maker', '1991 CM'],
  otherMatch: ['MUSICIANS/C/homage.sid', 'Homage', 'Fan Boy', '1992 Commando Group'],
  delta: ['MUSICIANS/H/Rob/d1.sid', 'Delta', 'Rob Hubbard', '1987 Thalamus'],
  monty: ['MUSICIANS/H/Rob/m1.sid', 'Monty on the Run', 'Rob Hubbard', '1985 Gremlin'],
  deltaMix: ['MUSICIANS/D/d2.sid', 'Delta Hubbard Mix', 'DJ Test', '1993 Mix'],
  tribute: ['MUSICIANS/D/d3.sid', 'Hubbard Tribute', 'Fan Boy', '1994 Fans'],
  lastNinja: ['MUSICIANS/N/n1.sid', 'Last Ninja', 'Ben Daglish', '1987 System 3'],
  theLastNinja: ['MUSICIANS/N/n2.sid', 'The Last Ninja', 'Anthony Lees', '1987 System 3'],
  ninjaStand: ['MUSICIANS/N/n3.sid', "Ninja's Last Stand", 'Some Body', '1988 Other'],
  rtype: ['MUSICIANS/R/r1.sid', 'R-Type', 'Chris Huelsbeck', '1988 Rainbow'],
  rtypeDemo: ['MUSICIANS/R/r2.sid', 'RType Demo', 'Some Body', '1989 Demo'],
} as const;
type TuneName = keyof typeof TUNES;
const NAMES = Object.keys(TUNES) as TuneName[];

const STIL = `/MUSICIANS/C/medley.sid
  TITLE: Commando
 ARTIST: Rob Hubbard

/MUSICIANS/C/homage.sid
COMMENT: In the style of Hubbard.
`;

const bytesOf = (name: TuneName): Uint8Array => {
  const [, title, author, released] = TUNES[name];
  return withHeader(sidBytes(RSID_12345), { title, author, released });
};
const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex');
const nameOfHash = new Map(NAMES.map((name) => [md5(bytesOf(name)), name]));

const fast = {
  log: { warn: () => undefined, error: () => undefined },
  changedIntervalMs: 10,
  progressIntervalMs: 5,
  folderWatch: { debounceMs: 30, rootCheckMs: 100 },
};

const cleanups: (() => void)[] = [];
afterAll(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

/** Every tune read, joined to STIL and in the search index. */
async function expectSettled(db: DatabaseSync, tunes: number): Promise<void> {
  const count = (sql: string): number => Number(db.prepare(sql).get()?.['n']);
  await vi.waitFor(
    () => {
      expect(count('SELECT COUNT(*) AS n FROM tunes')).toBe(tunes);
      expect(count('SELECT COUNT(*) AS n FROM search_tunes')).toBe(tunes);
      expect(count("SELECT COUNT(*) AS n FROM search WHERE search MATCH 'covers : commando'")).toBe(
        1,
      );
    },
    { timeout: 8000, interval: 15 },
  );
}

/** The tunes above as an HVSC folder, `delta` in two places. */
async function buildWorld() {
  const dir = mkdtempSync(join(tmpdir(), 'storage-searcher-'));
  const root = join(dir, 'C64Music');
  const put = (path: string, bytes: Uint8Array | string): void => {
    const file = join(root, ...path.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  };
  for (const name of NAMES) put(TUNES[name][0], bytesOf(name));
  put('GAMES/d1.sid', bytesOf('delta'));
  put('DOCUMENTS/HVSC.txt', 'High Voltage SID Collection\nRelease 86\n');
  put('DOCUMENTS/STIL.txt', windows1252Bytes(STIL));
  put('DOCUMENTS/Songlengths.md5', '[Database]\n');

  const db = openDatabase(':memory:');
  const collection = createCollection(db, fast);
  cleanups.push(() => {
    collection.close();
    db.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const source = (await collection.addFolder(root)).id;
  await expectSettled(db, NAMES.length);
  return { db, source, put };
}

let world: Awaited<ReturnType<typeof buildWorld>>;
let sourceNode: NodeRef;
beforeAll(async () => {
  world = await buildWorld();
  sourceNode = { grouping: 'sources', path: [world.source] };
}, 30_000);

const rowsOf = (
  queries: Queries,
  search: string | null,
  node: NodeRef = ALL_NODE,
  sort: RowSort | null = null,
  offset = 0,
  limit = 100,
): RowsPage => queries.rows({ node, search, sort, offset, limit });

const by = (column: RowSort['column'], direction: SortDirection = 'ascending'): RowSort => ({
  column,
  direction,
});

/** A state of the collection no result has been worked out from. */
const moveOn = (db: DatabaseSync): void => {
  db.exec('UPDATE sources SET name = name');
};

describe.each<[string, QueriesOptions]>([
  ['a small result read from its own rows', {}],
  ['a result picked out of a pass over every tune', { smallResult: 0 }],
])('a search, %s', (_how, options) => {
  let queries: Queries;
  beforeAll(() => {
    moveOn(world.db);
    queries = createQueries(world.db, options);
  });

  const names = (search: string, node?: NodeRef, sort?: RowSort | null): TuneName[] =>
    rowsOf(queries, search, node, sort).rows.map((row) => nameOfHash.get(row.sidHash)!);
  const isPartial = (search: string): boolean => rowsOf(queries, search).partial;

  it('puts exact titles first, oldest first, then composer, title, covers and other', () => {
    expect(names('commando')).toEqual([
      'commando1985',
      'commando199x',
      'commando1999',
      'commandoUnknown',
      'commandoBlank',
      'composerMatch',
      'titleMatch',
      'coversMatch',
      'otherMatch',
    ]);
    expect(isPartial('commando')).toBe(false);
  });

  it('puts the composer ahead of a title, a cover and other text, by title within each', () => {
    expect(names('hubbard')).toEqual([
      'commando1985',
      'delta',
      'monty',
      'deltaMix',
      'tribute',
      'coversMatch',
      'otherMatch',
    ]);
  });

  it('takes several words from different columns, at the best place of any of them', () => {
    expect(names('delta hubbard')).toEqual(['delta', 'deltaMix']);
    expect(isPartial('delta hubbard')).toBe(false);
  });

  it('finds a phrase only as words side by side, and a closed one only as whole words', () => {
    expect(names('last ninja')).toEqual(['lastNinja', 'ninjaStand', 'theLastNinja']);
    expect(names('"last ninja"')).toEqual(['lastNinja', 'theLastNinja']);
    expect(names('"last nin')).toEqual(['lastNinja', 'theLastNinja']);
    expect(names('"last nin"')).toEqual([]);
    expect(isPartial('"last nin"')).toBe(false);
  });

  it('leaves small words to the exact title unless there is nothing else', () => {
    expect(names('the last ninja')).toEqual(['theLastNinja', 'lastNinja', 'ninjaStand']);
    expect(new Set(names('the'))).toEqual(new Set(['theLastNinja', 'monty', 'otherMatch']));
  });

  it('matches either reading of a word with punctuation in it', () => {
    expect(names('r-type')).toEqual(['rtype', 'rtypeDemo']);
    expect(names('rtype')).toEqual(['rtype', 'rtypeDemo']);
  });

  it('falls back to some of the words, the most first, when no tune has them all', () => {
    expect(names('monty delta')).toEqual(['delta', 'deltaMix', 'monty']);
    expect(isPartial('monty delta')).toBe(true);
    expect(names('hubbard delta zzz')).toEqual([
      'delta',
      'deltaMix',
      'commando1985',
      'monty',
      'tribute',
      'coversMatch',
      'otherMatch',
    ]);
    expect(names('zzz')).toEqual([]);
    expect(isPartial('zzz')).toBe(false);
  });

  it('holds required and excluded words in the fallback too', () => {
    expect(names('+hubbard monty delta -tribute')).toEqual([
      'delta',
      'monty',
      'deltaMix',
      'commando1985',
      'coversMatch',
      'otherMatch',
    ]);
    expect(isPartial('+hubbard monty delta -tribute')).toBe(true);
    // Excluding the only tune with one of the words leaves the fallback without it.
    expect(names('monty delta -run')).toEqual(['delta', 'deltaMix']);
    expect(isPartial('monty delta -run')).toBe(true);
    expect(names('delta hubbard -mix')).toEqual(['delta']);
    expect(isPartial('delta hubbard -mix')).toBe(false);
  });

  it('finds every tune without them when words are only excluded, in title order', () => {
    expect(names('-hubbard -commando -ninja -type')).toEqual(['rtypeDemo']);
    expect(names('-hubbard -commando')).toEqual([
      'lastNinja',
      'ninjaStand',
      'rtype',
      'rtypeDemo',
      'theLastNinja',
    ]);
  });

  it('lists a tune with two places once in All, and once for each place under Sources', () => {
    expect(rowsOf(queries, 'delta hubbard').total).toBe(2);
    const { total, rows } = rowsOf(queries, 'delta hubbard', sourceNode);
    expect(total).toBe(3);
    expect(rows.map((row) => nameOfHash.get(row.sidHash))).toEqual(['delta', 'delta', 'deltaMix']);
    expect(rows[0]!.place).toBeLessThan(rows[1]!.place);
    expect(rows.map((row) => row.rowKey)).toEqual(rows.map((row) => String(row.place)));
    const games: NodeRef = { grouping: 'sources', path: [world.source, 'GAMES'] };
    expect(rowsOf(queries, 'delta', games)).toMatchObject({
      total: 1,
      rows: [{ fileName: 'd1.sid', folder: 'C64Music/GAMES' }],
    });
  });

  it('orders the matches by a column exactly as browsing would, under All and under a node', () => {
    for (const node of [ALL_NODE, sourceNode]) {
      const matched = new Set(rowsOf(queries, 'hubbard', node).rows.map((row) => row.sidHash));
      for (const column of COLUMNS) {
        for (const direction of ['ascending', 'descending'] as const) {
          const sort = by(column, direction);
          const browsed = rowsOf(queries, null, node, sort).rows.filter((row) =>
            matched.has(row.sidHash),
          );
          expect(
            rowsOf(queries, 'hubbard', node, sort).rows.map((row) => row.rowKey),
            `${node.grouping} ${column} ${direction}`,
          ).toEqual(browsed.map((row) => row.rowKey));
        }
      }
    }
  });

  it('pages a result without a gap or a repeat, by best match and by a column', () => {
    for (const node of [ALL_NODE, sourceNode]) {
      for (const sort of [null, by('year', 'descending')]) {
        const whole = rowsOf(queries, 'hubbard', node, sort);
        const paged = [0, 2, 4, 6, 8].flatMap(
          (offset) => rowsOf(queries, 'hubbard', node, sort, offset, 2).rows,
        );
        expect(paged).toEqual(whole.rows);
        expect(rowsOf(queries, 'hubbard', node, sort, 50, 2)).toEqual({
          total: whole.total,
          rows: [],
          partial: false,
        });
      }
    }
  });

  it('answers a node with no match with a total of 0, still saying whether the search is partial', () => {
    const daglish: NodeRef = { grouping: 'composers', path: ['Ben Daglish'] };
    expect(rowsOf(queries, 'hubbard', daglish)).toEqual({ total: 0, rows: [], partial: false });
    expect(rowsOf(queries, 'monty delta', daglish)).toEqual({ total: 0, rows: [], partial: true });
    expect(queries.tree(daglish, 'hubbard')).toEqual([]);
    expect(() => rowsOf(queries, 'hubbard', { grouping: 'composers', path: ['nobody'] })).toThrow(
      /no such node/,
    );
  });

  it('counts the roots and every source in the tree, at 0 too, with no children there', () => {
    const [all, ...nodes] = queries.tree(null, 'ninja');
    expect(all).toMatchObject({ ref: ALL_NODE, count: 3, hasChildren: false });
    expect(nodes.map((node) => [node.ref.grouping, node.count, node.hasChildren])).toEqual([
      ['composers', 3, true],
      ['groups', 3, true],
      ['years', 3, true],
      ['covers', 0, false],
      ['bpm', 0, false],
      ['key', 0, false],
      ['length', 0, false],
      ['chip', 3, true],
      ['sources', 3, true],
    ]);
    expect(queries.tree(null, 'zzz').map((node) => [node.count, node.hasChildren])).toEqual(
      Array.from({ length: 10 }, () => [0, false]),
    );
  });

  it('lists under a node only the children with a match, counting places under Sources', () => {
    const labels = (node: NodeRef, search: string) =>
      queries.tree(node, search).map((child) => [child.label, child.count, child.hasChildren]);
    expect(labels({ grouping: 'composers', path: [] }, 'delta')).toEqual([
      ['DJ Test', 1, false],
      ['Rob Hubbard', 1, false],
    ]);
    expect(labels({ grouping: 'covers', path: [] }, 'commando')).toEqual([
      ['Rob Hubbard', 1, true],
    ]);
    expect(labels(sourceNode, 'delta')).toEqual([
      ['GAMES', 1, false],
      ['MUSICIANS', 2, true],
    ]);
  });

  it('counts for every node what its rows total, at any sort', () => {
    for (const search of ['hubbard', 'commando', 'monty delta', 'ninja', '-hubbard', 'delta']) {
      const visit = (node: TreeNodeInfo): void => {
        for (const sort of [null, by('composer'), by('year', 'descending')]) {
          expect(rowsOf(queries, search, node.ref, sort).total, `${search} ${node.label}`).toBe(
            node.count,
          );
        }
        const children = queries.tree(node.ref, search);
        // Every child that browsing lists and the search has rows in, and no other.
        const withRows = queries
          .tree(node.ref, null)
          .filter((child) => rowsOf(queries, search, child.ref).total > 0);
        expect(children.map((child) => child.ref)).toEqual(withRows.map((child) => child.ref));
        expect(node.hasChildren, `${search} ${node.label}`).toBe(children.length > 0);
        children.forEach(visit);
      };
      queries.tree(null, search).forEach(visit);
    }
  });

  it('takes any odd text as words and marks, never as the syntax of the index', () => {
    const odd = [
      '"',
      '""',
      '*',
      '(',
      ':',
      '-',
      '+"',
      'commando*',
      'commando"',
      '"delta" OR "monty"',
      'NEAR(commando delta, 2)',
      'delta AND monty NOT run',
      'composer:hubbard',
      'title : (delta)',
      "o'hara ^x -y*",
    ];
    for (const search of odd) {
      expect(() => queries.tree(null, search), search).not.toThrow();
      expect(() => rowsOf(queries, search, ALL_NODE, by('title')), search).not.toThrow();
    }
    expect(names('commando*', ALL_NODE, by('title'))).toHaveLength(9);
    // AND is a word to find like any other, and no tune has it.
    expect(isPartial('delta AND monty')).toBe(true);
  });
});

describe('abandoning a search', () => {
  it('stops one whose matches are already in order while it builds the rows of a page', () => {
    let replaced = false;
    const queries = createQueries(world.db, { abandoned: () => replaced });
    rowsOf(queries, 'hubbard');
    replaced = true;
    expect(() => rowsOf(queries, 'hubbard')).toThrow(SearchAbandoned);
  });

  it('stops it at any step, and keeps nothing half-made', () => {
    const composers: NodeRef = { grouping: 'composers', path: ['Rob Hubbard'] };
    const questions: ((queries: Queries) => unknown)[] = [
      (queries) => rowsOf(queries, 'hubbard'),
      (queries) => rowsOf(queries, 'commando', sourceNode, by('year')),
      (queries) => rowsOf(queries, '+hubbard monty delta', composers, by('composer')),
      (queries) => queries.tree(null, 'delta'),
      (queries) => queries.tree({ grouping: 'covers', path: [] }, 'commando'),
    ];
    for (const options of [{}, { smallResult: 0 }]) {
      let asksLeft = Infinity;
      const queries = createQueries(world.db, { ...options, abandoned: () => asksLeft-- <= 0 });
      for (const question of questions) {
        const answer = question(createQueries(world.db));
        let abandoned = 0;
        for (let step = 0; ; step++) {
          moveOn(world.db);
          asksLeft = step;
          let finished = false;
          try {
            question(queries);
            finished = true;
          } catch (error) {
            expect(error).toBeInstanceOf(SearchAbandoned);
            abandoned++;
          }
          asksLeft = Infinity;
          expect(question(queries), `after step ${step}`).toEqual(answer);
          if (finished) break;
        }
        expect(abandoned).toBeGreaterThan(10);
      }
    }
  }, 30_000);
});

describe('a change to the collection', () => {
  it('shows in the next answer to the same text, on the connection that wrote it', async () => {
    const changing = await buildWorld();
    const queries = createQueries(changing.db);
    expect(rowsOf(queries, 'ninja').total).toBe(3);

    changing.put(
      'MUSICIANS/N/n4.sid',
      withHeader(sidBytes(RSID_12345), { title: 'Ninja Again', released: '1995 Late' }),
    );
    await expectSettled(changing.db, NAMES.length + 1);

    expect(rowsOf(queries, 'ninja').total).toBe(4);
    expect(queries.tree(null, 'ninja')[0]).toMatchObject({ count: 4 });
  }, 15_000);
});

/**
 * A collection written through `Tables` alone, its index and search kept in step, in one source `s`.
 * With no files to read, which tune, place and node take which id is known.
 */
function tablesWorld() {
  const db = openDatabase(':memory:');
  cleanups.push(() => db.close());
  const tables = createTables(db);
  const index = createIndexStore(db);
  const search = createSearchIndex(db);
  tables.onTunesChanged((hashes) => index.reindex(hashes));
  tables.onTunesChanged((hashes, tx) => search.drop(hashes, tx));
  tables.insertSource({
    id: 's',
    kind: 'folder',
    path: 'unused',
    name: 'Music',
    status: 'watching',
    lastCaughtUp: null,
  });

  /** A place at `path` read as the tune `hash`; returns the place's id. */
  const add = (path: string, hash: string, title: string, composer = ''): number => {
    tables.upsertFiles('s', [{ path, size: 1, modifiedMs: 1 }]);
    const place = tables.place('s', path)!.id;
    tables.commitReads([
      {
        place,
        hash,
        tune: {
          readable: true,
          format: 'PSID',
          version: 2,
          title,
          composer,
          released: '',
          songs: 1,
          startSong: 1,
          clock: 'pal',
          chipModel: 'mos6581',
          sidCount: 1,
          fm: false,
        },
        lengthsMs: [null],
      },
    ]);
    return place;
  };
  const remove = (path: string): void => tables.removePlaces([tables.place('s', path)!.id]);
  const fill = (): Promise<void> =>
    search.fill({
      turn: () => Promise.resolve(),
      stopped: () => false,
      onBatch: () => undefined,
    });
  const rowid = (hash: string): number =>
    Number(db.prepare('SELECT rowid AS id FROM tunes WHERE sid_hash = ?').get(hash)?.['id']);
  return { db, index, add, remove, fill, rowid };
}

const SOURCE: NodeRef = { grouping: 'sources', path: ['s'] };
const composer = (name: string): NodeRef => ({ grouping: 'composers', path: [name] });
const titlesOf = (page: RowsPage): string[] => page.rows.map((row) => row.title);

describe.each<[string, QueriesOptions]>([
  ['a small result read from its own rows', {}],
  ['a result picked out of a pass over every tune', { smallResult: 0 }],
])('a result kept while the collection changes, %s', (_how, options) => {
  /** The result's state never moves, as in the query worker before a change is announced. */
  const kept = { ...options, resultState: () => 'unannounced' };

  it('lists no tune removed since it was made, under any node or order', async () => {
    const { db, add, remove, fill } = tablesWorld();
    add('a.sid', 'a', 'tune a', 'Ann');
    add('b.sid', 'b', 'tune b', 'Ann');
    await fill();
    const queries = createQueries(db, kept);
    const nodes = [ALL_NODE, SOURCE, composer('Ann')];
    const sorts = [null, by('title'), by('title', 'descending'), by('composer')];
    for (const node of nodes) {
      for (const sort of sorts) expect(rowsOf(queries, 'tune', node, sort).total).toBe(2);
    }

    remove('a.sid');

    for (const node of nodes) {
      for (const sort of sorts) {
        expect(titlesOf(rowsOf(queries, 'tune', node, sort))).toEqual(['tune b']);
      }
    }
  });

  it('never shows a tune where another now has the rowid it had', async () => {
    const { db, add, remove, fill, rowid } = tablesWorld();
    add('m.sid', 'm', 'tune m', 'Mo');
    add('a.sid', 'a', 'tune a', 'Ann');
    await fill();
    const queries = createQueries(db, kept);
    expect(rowsOf(queries, 'tune').total).toBe(2);
    const had = rowid('a');

    // As a rename does, with a new file read between the two.
    remove('a.sid');
    add('b.sid', 'b', 'other', 'Bo');
    expect(rowid('b')).toBe(had);
    add('a2.sid', 'a', 'tune a', 'Ann');

    expect(titlesOf(rowsOf(queries, 'tune', composer('Bo')))).toEqual([]);
    expect(titlesOf(rowsOf(queries, 'tune', ALL_NODE, by('composer')))).toEqual(['tune m']);
  });

  it('drops a row under Sources whose place now holds another tune', async () => {
    const { db, add, remove, fill } = tablesWorld();
    add('a.sid', 'a', 'tune a');
    const second = add('again/a.sid', 'a', 'tune a');
    await fill();
    const queries = createQueries(db, kept);
    const files = (): string[] => rowsOf(queries, 'tune', SOURCE).rows.map((row) => row.fileName);
    expect(files()).toEqual(['a.sid', 'a.sid']);

    remove('again/a.sid');
    expect(add('b.sid', 'b', 'other')).toBe(second);

    expect(files()).toEqual(['a.sid']);
  });

  it('never lists the tunes of one node under another that took its id', async () => {
    const { db, index, add, fill } = tablesWorld();
    add('z.sid', 'z', 'other', 'Zed');
    add('a.sid', 'a', 'tune a');
    add('b.sid', 'b', 'tune b');
    const recompose = (hash: string, name: string): void => {
      db.prepare('UPDATE tunes SET composer = ? WHERE sid_hash = ?').run(name, hash);
      index.reindex([hash]);
    };
    const idOf = (name: string): number =>
      Number(
        db
          .prepare("SELECT id FROM index_nodes WHERE grouping = 'composers' AND value = ?")
          .get(name)?.['id'],
      );
    // The newest node, so the next one made takes its id.
    recompose('a', 'Xa');
    await fill();
    const queries = createQueries(db, kept);
    expect(titlesOf(rowsOf(queries, 'tune', composer('Xa')))).toEqual(['tune a']);
    const had = idOf('Xa');

    recompose('a', '');
    recompose('b', 'Yb');
    expect(idOf('Yb')).toBe(had);

    expect(titlesOf(rowsOf(queries, 'tune', composer('Yb')))).toEqual(['tune b']);
  });
});

describe('the state a result is kept under', () => {
  it('is the one asked before it was made, so a change during it shows in the next', async () => {
    const { db, add, fill } = tablesWorld();
    add('a.sid', 'a', 'tune a');
    await fill();
    let revision = 0;
    let announced = false;
    const queries = createQueries(db, {
      resultState: () => revision,
      abandoned: () => {
        if (!announced) revision++;
        announced = true;
        return false;
      },
    });
    expect(rowsOf(queries, 'tune').total).toBe(1);
    expect(revision).toBe(1);

    add('b.sid', 'b', 'tune b');
    await fill();

    expect(rowsOf(queries, 'tune').total).toBe(2);
  });
});

describe('the long stretches of a search between two statements', () => {
  /** More than are gone through between two asks. */
  const MANY = 600;
  let many: ReturnType<typeof tablesWorld>;
  beforeAll(async () => {
    many = tablesWorld();
    for (let i = 0; i < MANY; i++) many.add(`f${i}/t.sid`, `h${i}`, `tune ${i}`, 'One');
    await many.fill();
  }, 30_000);

  it('asks while it lists the children of a node, and lists them whole the next time', () => {
    let replaced = false;
    let asks = 0;
    const queries = createQueries(many.db, {
      abandoned: () => {
        asks++;
        return replaced;
      },
    });
    const whole = queries.tree(SOURCE, 'tune');
    expect(whole).toHaveLength(MANY);

    // Every count the children are given has been worked out, so only the listing is left.
    asks = 0;
    expect(queries.tree(SOURCE, 'tune')).toEqual(whole);
    // Once for each full run of items on the way, and once before they are sorted.
    expect(asks).toBe(Math.floor(MANY / ITEMS_PER_ASK) + 1);
    replaced = true;
    expect(() => queries.tree(SOURCE, 'tune')).toThrow(SearchAbandoned);
    replaced = false;
    expect(queries.tree(SOURCE, 'tune')).toEqual(whole);
  });

  it('asks while it gives each place under Sources its row, and keeps nothing half-made', () => {
    let asks = 0;
    let after = Infinity;
    const queries = createQueries(many.db, { abandoned: () => ++asks > after });
    const listed = (node: NodeRef, limit = 0): RowsPage =>
      rowsOf(queries, 'tune', node, by('title'), 0, limit);
    /** Asks for another order first, so the next listing by title is made anew. */
    const forget = (node: NodeRef): void => {
      rowsOf(queries, 'tune', node, null, 0, 0);
      asks = 0;
    };

    // The same tunes under a node that lists each once: what reading its members alone asks.
    forget(composer('One'));
    listed(composer('One'));
    const readingMembers = asks;

    forget(SOURCE);
    after = readingMembers;
    expect(() => listed(SOURCE)).toThrow(SearchAbandoned);
    after = Infinity;
    expect(listed(SOURCE, MANY)).toEqual(
      rowsOf(createQueries(many.db), 'tune', SOURCE, by('title'), 0, MANY),
    );
  });
});
