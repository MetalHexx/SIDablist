import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DECLINE_FM,
  FOERKLAEDD_GUD_7SID,
  MASTER_AND_SERVANT,
  RSID_12345,
  sidBytes,
  withHeader,
  withTitle,
} from '../__fixtures__/sids.js';
import { createCollection, type CollectionOptions } from '../collection/collection.js';
import { removeAtOnce } from '../collection/remove-at-once.js';
import { createTables } from '../collection/tables.js';
import {
  SONGLENGTHS_EXCERPT_BYTES,
  STIL_EXCERPT,
  windows1252Bytes,
} from '../hvsc/__fixtures__/documents.js';
import { openDatabase } from '../store.js';
import { createSearchIndex } from './search-index.js';

const log = { warn: () => undefined, error: () => undefined };
const fast = {
  log,
  offlinePollMs: 40,
  changedIntervalMs: 10,
  progressIntervalMs: 5,
  folderWatch: { debounceMs: 30, rootCheckMs: 100 },
};
const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex');

/** The excerpt has no NAME field, so one entry is added for it. */
const STIL = windows1252Bytes(`${STIL_EXCERPT}
/MUSICIANS/N/named.sid
   NAME: Title Screen
`);

let dir: string;
let root: string;
const cleanups: (() => void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-search-'));
  root = join(dir, 'music');
  mkdirSync(root);
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function put(relative: string, bytes: Uint8Array | string, base = root): void {
  const target = join(base, relative);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
}

function putDocuments(base: string): void {
  put('DOCUMENTS/HVSC.txt', 'High Voltage SID Collection\nRelease 86\n', base);
  put('DOCUMENTS/STIL.txt', STIL, base);
  put('DOCUMENTS/Songlengths.md5', SONGLENGTHS_EXCERPT_BYTES, base);
}

/**
 * A STIL entry with a whole-file part and a first subtune that has every field of its own. Its path
 * is in another case than the file's, as a copy of HVSC may be.
 */
const wholeFileStil = (path: string, comment: string, own = true): Uint8Array =>
  windows1252Bytes(`${path}
   NAME: Wholename
 AUTHOR: Wholeauthor
  TITLE: Wholesong
 ARTIST: Wholeartist
COMMENT: ${comment}
${
  own
    ? `(#1)
   NAME: Ownname
 AUTHOR: Ownauthor
  TITLE: Ownsong
 ARTIST: Ownartist
COMMENT: Owncomment
`
    : ''
}`);

function putHvsc(base: string, stil: Uint8Array, release = 86): void {
  put('DOCUMENTS/HVSC.txt', `High Voltage SID Collection\nRelease ${release}\n`, base);
  put('DOCUMENTS/STIL.txt', stil, base);
  put('DOCUMENTS/Songlengths.md5', '[Database]\n', base);
}

function open(dbPath = ':memory:', options: Partial<CollectionOptions> = {}) {
  const db = openDatabase(dbPath);
  const collection = createCollection(db, { ...fast, ...options });
  const close = (): void => {
    collection.close();
    if (db.isOpen) db.close();
  };
  cleanups.push(close);
  return { db, collection, close };
}

const waitFor = (check: () => void): Promise<void> =>
  vi.waitFor(check, { timeout: 8000, interval: 15 });

/** The hashes of the tunes `query` matches. */
const matches = (db: DatabaseSync, query: string): string[] =>
  db
    .prepare(
      `SELECT s.sid_hash AS hash FROM search JOIN search_tunes s ON s.id = search.rowid
       WHERE search MATCH ? ORDER BY hash`,
    )
    .all(query)
    .map((row) => String(row['hash']));
const hashes = (...files: Uint8Array[]): string[] => files.map(md5).sort();
const titleKey = (db: DatabaseSync, bytes: Uint8Array): unknown =>
  db.prepare('SELECT title_key FROM search_tunes WHERE sid_hash = ?').get(md5(bytes))?.[
    'title_key'
  ];

/** Every tune has a row under its own rowid, and no row is left over. */
function expectCurrent(db: DatabaseSync): void {
  const all = (sql: string) => db.prepare(sql).all();
  const tunes = all('SELECT rowid AS id, sid_hash FROM tunes ORDER BY rowid');
  expect(all('SELECT id, sid_hash FROM search_tunes ORDER BY id')).toEqual(tunes);
  expect(all('SELECT rowid AS id FROM search ORDER BY rowid')).toEqual(
    tunes.map((tune) => ({ id: tune['id'] })),
  );
}

describe('what a tune is found by', () => {
  it('indexes each column from its sources, both readings, and no phrase across two pieces', async () => {
    const depeche = withHeader(sidBytes(RSID_12345), {
      title: 'R-Type',
      author: "Jöhn O'Hara",
      released: '1987 Somebody',
    });
    const wastelands = withTitle(sidBytes(DECLINE_FM), 'Wasted');
    wastelands[0x0f] = 2;
    const named = withTitle(sidBytes(FOERKLAEDD_GUD_7SID), 'Menu');
    putDocuments(root);
    put('MUSICIANS/B/Bjerregaard_Johannes/Depeche_Mode_Songs.sid', depeche);
    put('GAMES/S-Z/Wastelands.sid', wastelands);
    put('MUSICIANS/N/named.sid', named);
    const { db, collection } = open();
    await collection.addFolder(root);

    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'composer : "john o hara"')).toEqual(hashes(depeche));
      expect(matches(db, 'composer : "john ohara"')).toEqual(hashes(depeche));
      expect(matches(db, 'composer : "andreas last"')).toEqual(hashes(wastelands));
      expect(matches(db, 'composer : "tamo kohler"')).toEqual(hashes(wastelands));
      expect(matches(db, 'title : "r type"')).toEqual(hashes(depeche));
      expect(matches(db, 'title : rtype')).toEqual(hashes(depeche));
      expect(matches(db, 'title : "depeche mode songs"')).toEqual(hashes(depeche));
      expect(matches(db, 'covers : "black celebration"')).toEqual(hashes(depeche));
      expect(matches(db, 'covers : visage')).toEqual(hashes(wastelands));
      expect(matches(db, 'other : "1987 somebody"')).toEqual(hashes(depeche));
      expect(matches(db, 'other : "thunder force"')).toEqual(hashes(depeche));
      expect(matches(db, 'other : "title screen"')).toEqual(hashes(named));
    });
    expect(titleKey(db, depeche)).toBe('rtype');
    // Between two readings, between two pieces, and between a cover's song and its artist.
    expect(matches(db, '"hara john"')).toEqual([]);
    expect(matches(db, '"rtype depeche"')).toEqual([]);
    expect(matches(db, '"celebration depeche"')).toEqual([]);
  });

  it('takes nothing from <?>, and titles by the file name what names no title', async () => {
    const unknown = withHeader(sidBytes(RSID_12345), {
      title: '<?>',
      author: '<?>',
      released: '<?>',
    });
    const broken = sidBytes(MASTER_AND_SERVANT).slice(0, 30);
    put('Unnamed Thing.sid', unknown);
    put('Broken_One.SID', broken);
    const { db, collection } = open();
    await collection.addFolder(root);
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'title : "unnamed thing"')).toEqual(hashes(unknown));
      expect(matches(db, 'title : "broken one"')).toEqual(hashes(broken));
    });

    expect(titleKey(db, unknown)).toBe('unnamedthing');
    expect(titleKey(db, broken)).toBe('brokenone');
    expect(matches(db, 'sid')).toEqual([]);
  });

  it('keeps both file names of a tune in two places', async () => {
    put('a/First Name.sid', sidBytes(RSID_12345));
    put('b/Other Name.sid', sidBytes(RSID_12345));
    const { db, collection } = open();
    await collection.addFolder(root);
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'title : "first name"')).toEqual(hashes(sidBytes(RSID_12345)));
      expect(matches(db, 'title : "other name"')).toEqual(hashes(sidBytes(RSID_12345)));
    });
  });
});

describe("STIL's whole-file entry", () => {
  const quoted = withTitle(sidBytes(RSID_12345), 'Quoted');

  it("finds a tune by it beside the start subtune's own fields", async () => {
    putHvsc(root, wholeFileStil('/musicians/q/QUOTED.sid', 'Wholecomment'));
    put('MUSICIANS/Q/quoted.sid', quoted);
    const { db, collection } = open();
    await collection.addFolder(root);
    await waitFor(() => {
      expectCurrent(db);
      for (const query of [
        'composer : wholeauthor',
        'composer : ownauthor',
        'covers : wholesong',
        'covers : wholeartist',
        'covers : ownsong',
        'other : wholename',
        'other : wholecomment',
        'other : owncomment',
      ]) {
        expect(matches(db, query), query).toEqual(hashes(quoted));
      }
    });
  });

  it('stores once what the join gave a subtune too, and a file name two places share', async () => {
    putHvsc(root, wholeFileStil('/MUSICIANS/a/Samefile.sid', 'Wholecomment', false));
    put('MUSICIANS/a/Samefile.sid', quoted);
    put('MUSICIANS/b/Samefile.sid', quoted);
    const { db, collection } = open();
    await collection.addFolder(root);
    await waitFor(() => {
      expect(collection.sources()[0]?.status).toBe('watching');
      expectCurrent(db);
    });

    // Written afresh, so that no posting of an earlier row is left under the rowid.
    db.exec("INSERT INTO search (search) VALUES ('delete-all'); DELETE FROM search_tunes");
    await createSearchIndex(db).fill({
      turn: () => Promise.resolve(),
      stopped: () => false,
      onBatch: () => undefined,
    });
    db.exec("CREATE VIRTUAL TABLE temp.words USING fts5vocab(main, search, 'instance')");
    const stored = db.prepare('SELECT COUNT(*) AS n FROM temp.words WHERE col = ? AND term = ?');
    for (const [column, word] of [
      ['composer', 'wholeauthor'],
      ['title', 'samefile'],
      ['covers', 'wholesong'],
      ['covers', 'wholeartist'],
      ['other', 'wholename'],
      ['other', 'wholecomment'],
    ] as const) {
      expect(stored.get(column, word)?.['n'], `${column} ${word}`).toBe(1);
    }
  });

  it('is in the row written again when STIL lands late, or a newer one changes only it', async () => {
    put('MUSICIANS/Q/quoted.sid', quoted);
    const { db, collection } = open();
    await collection.addFolder(root);
    await waitFor(() => expect(matches(db, 'quoted')).toEqual(hashes(quoted)));

    const staged = join(dir, 'staged');
    putHvsc(staged, wholeFileStil('/MUSICIANS/Q/quoted.sid', 'Firstwords'));
    renameSync(join(staged, 'DOCUMENTS'), join(root, 'DOCUMENTS'));
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'other : firstwords')).toEqual(hashes(quoted));
    });

    const newer = join(dir, 'newer');
    putHvsc(newer, wholeFileStil('/MUSICIANS/Q/quoted.sid', 'Secondwords'), 87);
    mkdirSync(join(newer, 'MUSICIANS'));
    await collection.addFolder(newer);
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'other : secondwords')).toEqual(hashes(quoted));
      expect(matches(db, 'other : firstwords')).toEqual([]);
    });
  });
});

describe('keeping the index current', () => {
  it('follows files that are added, changed, moved and deleted', async () => {
    const before = withTitle(sidBytes(RSID_12345), 'Before');
    const after = withTitle(sidBytes(RSID_12345), 'After');
    const other = withTitle(sidBytes(DECLINE_FM), 'Other');
    put('one.sid', before);
    const { db, collection } = open();
    await collection.addFolder(root);
    await waitFor(() => expect(matches(db, 'before')).toEqual(hashes(before)));

    put('two.sid', other);
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'other')).toEqual(hashes(other));
    });

    put('one.sid', after);
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'before')).toEqual([]);
      expect(matches(db, 'after')).toEqual(hashes(after));
    });

    renameSync(join(root, 'one.sid'), join(root, 'renamed.sid'));
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'title : one')).toEqual([]);
      expect(matches(db, 'title : renamed')).toEqual(hashes(after));
    });

    unlinkSync(join(root, 'two.sid'));
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'other')).toEqual([]);
    });
  });

  it('drops the file name of a place whose next read failed', async () => {
    const db = openDatabase(':memory:');
    cleanups.push(() => db.close());
    const tables = createTables(db);
    const search = createSearchIndex(db);
    tables.onTunesChanged(search.drop);
    tables.insertSource({
      id: 's',
      kind: 'folder',
      path: root,
      name: 'music',
      status: 'watching',
      lastCaughtUp: null,
    });
    tables.upsertFiles('s', [
      { path: 'First Name.sid', size: 1, modifiedMs: 1 },
      { path: 'Other Name.sid', size: 1, modifiedMs: 1 },
    ]);
    const tune = {
      readable: true,
      format: 'PSID',
      version: 2,
      title: 'Title',
      composer: '',
      released: '',
      songs: 1,
      startSong: 1,
      clock: null,
      chipModel: null,
      sidCount: 1,
      fm: false,
    };
    tables.commitReads(
      tables
        .pendingPlaces('s', 2)
        .map((place) => ({ place: place.id, hash: 'h', tune, lengthsMs: [null] })),
    );
    const job = {
      turn: () => Promise.resolve(),
      stopped: () => false,
      onBatch: () => undefined,
    };
    await search.fill(job);
    expect(matches(db, 'title : first')).toEqual(['h']);

    const first = tables.place('s', 'First Name.sid')!;
    tables.markPending(first.id);
    tables.commitReads([{ place: first.id, failed: true }]);
    await search.fill(job);
    expect(matches(db, 'title : first')).toEqual([]);
    expect(matches(db, 'title : other')).toEqual(['h']);
  });

  it('keeps the row of a shared tune that reads the same without the removed folder', async () => {
    const kept = join(dir, 'kept');
    const same = withTitle(sidBytes(RSID_12345), 'Same');
    const renamed = withTitle(sidBytes(DECLINE_FM), 'Renamed');
    put('Same Name.sid', same);
    put('Same Name.sid', same, kept);
    put('Removed Name.sid', renamed);
    put('Kept Name.sid', renamed, kept);
    /** The tunes with a row as the removal's transaction left them. */
    const left: unknown[] = [];
    const opened = open(':memory:', {
      removal: 'at-once',
      removeAtOnce: async (id) => {
        removeAtOnce(opened.db, id, log);
        const rows = opened.db.prepare('SELECT sid_hash FROM search_tunes').all();
        left.push(...rows.map((row) => row['sid_hash']));
      },
    });
    const { db, collection } = opened;
    const first = await collection.addFolder(root);
    await collection.addFolder(kept);
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'title : "removed name"')).toEqual(hashes(renamed));
      expect(matches(db, 'title : "kept name"')).toEqual(hashes(renamed));
      expect(collection.sources()[1]?.status).toBe('watching');
    });

    await collection.removeSource(first.id);
    await waitFor(() => expect(left).not.toEqual([]));
    expect(left).toEqual(hashes(same));
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'title : "removed name"')).toEqual([]);
      expect(matches(db, 'title : "kept name"')).toEqual(hashes(renamed));
      expect(matches(db, 'title : "same name"')).toEqual(hashes(same));
    });
  });

  it('keeps a shared tune searchable all through a removal a few rows at a time', async () => {
    const kept = join(dir, 'kept');
    const same = withTitle(sidBytes(RSID_12345), 'Same');
    const renamed = withTitle(sidBytes(DECLINE_FM), 'Renamed');
    put('Same Name.sid', same);
    put('Same Name.sid', same, kept);
    put('Removed Name.sid', renamed);
    put('Kept Name.sid', renamed, kept);
    const { db, collection } = open(':memory:', { removal: 'rows' });
    const first = await collection.addFolder(root);
    await collection.addFolder(kept);
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'title : "removed name"')).toEqual(hashes(renamed));
      expect(matches(db, 'title : "kept name"')).toEqual(hashes(renamed));
      expect(collection.sources()[1]?.status).toBe('watching');
    });
    /** The tunes with a row as each of the removal's transactions leaves them. */
    const left: unknown[][] = [];
    collection.onTunesChanged((_, tx) => {
      const rows = tx.prepare('SELECT sid_hash FROM search_tunes').all();
      left.push(rows.map((row) => row['sid_hash']));
    });

    await collection.removeSource(first.id);
    await waitFor(() => {
      expect(left).not.toEqual([]);
      expectCurrent(db);
      expect(matches(db, 'title : "removed name"')).toEqual([]);
      expect(matches(db, 'title : "kept name"')).toEqual(hashes(renamed));
    });
    for (const rows of left) {
      expect(rows).toEqual(expect.arrayContaining([...hashes(same), ...hashes(renamed)]));
    }
  });

  it("takes in HVSC's documents that land after the tunes", async () => {
    const wastelands = withTitle(sidBytes(RSID_12345), 'Wasted');
    put('GAMES/S-Z/Wastelands.sid', wastelands);
    const { db, collection } = open();
    await collection.addFolder(root);
    await waitFor(() => expect(matches(db, 'wasted')).toEqual(hashes(wastelands)));

    const staged = join(dir, 'staged');
    putDocuments(staged);
    renameSync(join(staged, 'DOCUMENTS'), join(root, 'DOCUMENTS'));
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'composer : "andreas last"')).toEqual(hashes(wastelands));
    });
  });

  it.each(['rows', 'at-once'] as const)(
    'drops what went with a removed folder and finds a shared tune again (%s)',
    async (removal) => {
      const kept = join(dir, 'kept');
      const shared = withTitle(sidBytes(RSID_12345), 'Shared');
      const gone = withTitle(sidBytes(DECLINE_FM), 'Gone');
      const own = withTitle(sidBytes(MASTER_AND_SERVANT), 'Own');
      put('Removed Name.sid', shared);
      put('gone.sid', gone);
      put('Kept Name.sid', shared, kept);
      put('own.sid', own, kept);
      const { db, collection } = open(':memory:', { removal });
      const first = await collection.addFolder(root);
      await collection.addFolder(kept);
      await waitFor(() => {
        expectCurrent(db);
        expect(matches(db, 'title : "removed name"')).toEqual(hashes(shared));
        expect(matches(db, 'title : "kept name"')).toEqual(hashes(shared));
        expect(matches(db, 'title : (gone OR own)')).toEqual(hashes(gone, own));
      });

      await collection.removeSource(first.id);
      await waitFor(() => {
        expectCurrent(db);
        expect(matches(db, 'title : gone')).toEqual([]);
        expect(matches(db, 'title : "removed name"')).toEqual([]);
        expect(matches(db, 'title : "kept name"')).toEqual(hashes(shared));
        expect(matches(db, 'title : own')).toEqual(hashes(own));
      });
    },
  );
});

describe('filling', () => {
  const TUNES = 150;
  const tune = (index: number): Uint8Array => withTitle(sidBytes(RSID_12345), `tune ${index}`);

  /** A database file of `TUNES` tunes taken back to the version before search. */
  async function buildOldLibrary(dbPath: string): Promise<void> {
    for (let index = 0; index < TUNES; index++) put(`t${index}.sid`, tune(index));
    const { db, collection, close } = open(dbPath);
    await collection.addFolder(root);
    await waitFor(() => {
      expect(collection.sources()[0]?.status).toBe('watching');
      expectCurrent(db);
    });
    db.exec('DROP TABLE search; DROP TABLE search_tunes; PRAGMA user_version = 10');
    close();
  }

  it('fills a library from before search at resume, with its folder gone', async () => {
    const dbPath = join(dir, 'library.db');
    await buildOldLibrary(dbPath);
    renameSync(root, join(dir, 'moved away'));

    const { db, collection } = open(dbPath);
    collection.resume();
    await waitFor(() => expectCurrent(db));
    expect(matches(db, 'title : "tune 149"')).toEqual(hashes(tune(149)));
  });

  it('writes the rows of an earlier version again at the next start', async () => {
    const dbPath = join(dir, 'library.db');
    const quoted = withTitle(sidBytes(RSID_12345), 'Quoted');
    putHvsc(root, wholeFileStil('/MUSICIANS/Q/quoted.sid', 'Wholecomment'));
    put('MUSICIANS/Q/quoted.sid', quoted);
    const before = open(dbPath);
    await before.collection.addFolder(root);
    await waitFor(() => {
      expect(before.collection.sources()[0]?.status).toBe('watching');
      expectCurrent(before.db);
    });
    // Stands in for the rows the version before wrote: other words under the same rowid.
    before.db.exec(`
      INSERT INTO search (search) VALUES ('delete-all');
      INSERT INTO search (rowid, composer, title, covers, other)
        SELECT id, '', 'stale', '', '' FROM search_tunes;
      PRAGMA user_version = 11`);
    before.close();

    const { db, collection } = open(dbPath);
    collection.resume();
    await waitFor(() => {
      expectCurrent(db);
      expect(matches(db, 'stale')).toEqual([]);
      expect(matches(db, 'other : wholecomment')).toEqual(hashes(quoted));
    });
  });

  it('finishes a fill that was cut short', async () => {
    const dbPath = join(dir, 'library.db');
    await buildOldLibrary(dbPath);

    const halfway = openDatabase(dbPath);
    let batches = 0;
    await createSearchIndex(halfway).fill({
      turn: () => Promise.resolve(),
      stopped: () => batches > 0,
      onBatch: () => batches++,
    });
    const written = Number(halfway.prepare('SELECT COUNT(*) AS n FROM search_tunes').get()?.['n']);
    halfway.close();
    expect(written).toBeGreaterThan(0);
    expect(written).toBeLessThan(TUNES);

    const { db, collection } = open(dbPath);
    collection.resume();
    await waitFor(() => expectCurrent(db));
  });
});
