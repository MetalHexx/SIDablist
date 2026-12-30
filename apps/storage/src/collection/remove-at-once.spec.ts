import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { TuneIndexRecord } from '@sidablist/analysis';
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
import { openDatabase } from '../store.js';
import { createCollection, type Collection, type CollectionOptions } from './collection.js';
import { removeAtOnce, worthRemovingAtOnce } from './remove-at-once.js';

const log = { warn: () => undefined, error: () => undefined };
const fast = {
  log,
  changedIntervalMs: 10,
  progressIntervalMs: 5,
  folderWatch: { debounceMs: 30, rootCheckMs: 100 },
};
const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex');

/** Listed in the removed folder's STIL: its covers and HVSC path go with that folder. */
const QUOTED = withHeader(sidBytes(RSID_12345), {
  title: 'Quoted',
  author: 'Shared Composer',
  released: '1987 Somebody',
});
/** Unreadable, so titled by the file name of its first place, which is in the removed folder. */
const BROKEN = sidBytes(MASTER_AND_SERVANT).slice(0, 30);
const ONLY_REMOVED = withHeader(sidBytes(RSID_12345), {
  title: 'Only One',
  author: 'Removed Composer',
  released: '1991 Gone',
});

let dir: string;
let removed: string;
let kept: string;
const cleanups: (() => void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-remove-at-once-'));
  removed = join(dir, 'removed');
  kept = join(dir, 'kept');
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function put(root: string, relative: string, bytes: Uint8Array | string): void {
  const file = join(root, relative);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

function open(dbPath: string, options: Partial<CollectionOptions> = {}) {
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

async function settled(collection: Collection, index = 0): Promise<void> {
  await waitFor(() => {
    const source = collection.sources()[index];
    expect(source?.status).toBe('watching');
    expect(source?.read).toBe(source?.total);
  });
}

const all = (db: DatabaseSync, sql: string, ...args: string[]) => db.prepare(sql).all(...args);
const one = (db: DatabaseSync, sql: string, ...args: string[]) => db.prepare(sql).get(...args);
const count = (db: DatabaseSync, table: string): number =>
  Number(one(db, `SELECT COUNT(*) AS n FROM ${table}`)?.['n']);
const sourceId = (db: DatabaseSync, path: string): string =>
  String(one(db, 'SELECT id FROM sources WHERE path = ?', path)?.['id']);

/**
 * Two folders read into a database file, which is then closed: tunes only in the first, only in the
 * second and in both, and scan records for one of each of the first's.
 */
async function buildLibrary(dbPath: string): Promise<void> {
  put(removed, 'DOCUMENTS/HVSC.txt', 'High Voltage SID Collection\nRelease 86\n');
  put(
    removed,
    'DOCUMENTS/STIL.txt',
    '/MUSICIANS/Q/quoted.sid\n(#1)\n  TITLE: A Song\n ARTIST: An Artist\n',
  );
  put(removed, 'DOCUMENTS/Songlengths.md5', '[Database]\n');
  put(removed, 'MUSICIANS/Q/quoted.sid', QUOTED);
  put(removed, 'a first name.sid', BROKEN);
  put(removed, 'both/seven.sid', sidBytes(FOERKLAEDD_GUD_7SID));
  put(removed, 'both/seven again.sid', sidBytes(FOERKLAEDD_GUD_7SID));
  put(removed, 'only/one.sid', ONLY_REMOVED);
  put(removed, 'only/two.sid', withTitle(sidBytes(DECLINE_FM), 'Only Two'));
  put(removed, 'only/broken.sid', sidBytes(MASTER_AND_SERVANT).slice(0, 40));
  put(kept, 'copies/quoted elsewhere.sid', QUOTED);
  put(kept, 'copies/z second name.sid', BROKEN);
  put(kept, 'copies/seven.sid', sidBytes(FOERKLAEDD_GUD_7SID));
  put(
    kept,
    'own/three.sid',
    withHeader(sidBytes(RSID_12345), { title: 'Three', author: 'Kept Composer' }),
  );
  put(kept, 'own/four.sid', sidBytes(MASTER_AND_SERVANT));

  const { collection, close } = open(dbPath);
  await collection.addFolder(removed);
  await settled(collection, 0);
  await collection.addFolder(kept);
  await settled(collection, 1);
  for (const bytes of [QUOTED, ONLY_REMOVED]) {
    collection.putScanRecord({
      sidHash: md5(bytes),
      subtune: 1,
      beatGrid: { beatFrames: 20 },
      beatConfidence: 'strong',
      exactCallsPerFrame: 1,
      camelot: '5A',
      keyConfidence: 'strong',
    } as unknown as TuneIndexRecord);
  }
  close();
}

/**
 * Every table and index, comparable between two databases: index nodes by their path, not their id.
 * The search index is left out: it fills on its own clock and FTS5's blocks record the order of
 * writes. `search-index.spec.ts` checks it after a removal.
 */
function dump(db: DatabaseSync): Record<string, unknown> {
  const nodes = new Map(
    all(db, 'SELECT * FROM index_nodes').map((node) => [Number(node['id']), node]),
  );
  const pathOf = (id: number): string => {
    const node = nodes.get(id)!;
    const parent = Number(node['parent']);
    const above = parent > 0 ? pathOf(parent) : `${String(node['grouping'])}:${parent}`;
    return `${above}/${String(node['value'])}`;
  };
  const sorted = (rows: unknown[]): string[] => rows.map((row) => JSON.stringify(row)).sort();
  const select: Record<string, string> = {
    // When a source was last caught up is the clock's.
    sources: 'SELECT id, kind, path, name, status FROM sources',
    tunes: 'SELECT rowid AS rowid, * FROM tunes',
  };
  const tables = all(db, "SELECT name FROM sqlite_master WHERE type = 'table'")
    .map((row) => String(row['name']))
    .filter((name) => !name.startsWith('search'));
  return {
    ...Object.fromEntries(
      tables.map((table) => [
        table,
        sorted(all(db, select[table] ?? `SELECT * FROM ${table}`) as unknown[]),
      ]),
    ),
    index_nodes: sorted(
      [...nodes].map(([id, node]) => ({
        path: pathOf(id),
        label: node['label'],
        count: node['count'],
      })),
    ),
    index_members: sorted(
      all(db, 'SELECT * FROM index_members').map((member) => ({
        path: pathOf(Number(member['node'])),
        hash: member['sid_hash'],
        place: member['place'],
      })),
    ),
    schema: sorted(all(db, 'SELECT type, name, sql FROM sqlite_master')),
  };
}

describe('removing at once', () => {
  it('leaves the same rows in every table as removing a few rows at a time', async () => {
    const library = join(dir, 'library.db');
    await buildLibrary(library);
    const before = open(library);
    const joined = (db: DatabaseSync, table: string): number =>
      Number(one(db, `SELECT COUNT(*) AS n FROM ${table} WHERE sid_hash = ?`, md5(QUOTED))?.['n']);
    expect(joined(before.db, 'subtune_covers')).toBeGreaterThan(0);
    expect(joined(before.db, 'tune_hvsc')).toBe(1);
    before.close();

    const results = [];
    for (const removal of ['at-once', 'rows'] as const) {
      const copy = join(dir, `${removal}.db`);
      copyFileSync(library, copy);
      const marked = openDatabase(copy);
      marked.prepare("UPDATE sources SET status = 'removing' WHERE path = ?").run(removed);
      marked.close();
      const errors: string[] = [];
      const { db, collection } = open(copy, {
        removal,
        log: { warn: () => undefined, error: (message) => errors.push(message) },
      });
      collection.resume();
      await waitFor(() => expect(count(db, 'sources')).toBe(1));
      await settled(collection);
      expect(errors).toEqual([]);
      results.push(db);
    }
    const [atOnce, byRows] = results as [DatabaseSync, DatabaseSync];

    expect(dump(atOnce)).toEqual(dump(byRows));
    expect(one(atOnce, 'PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' });
    expect(count(atOnce, 'tunes')).toBe(5);
    expect(count(atOnce, 'scan_records')).toBe(2);
    expect(joined(atOnce, 'subtune_covers')).toBe(0);
    expect(joined(atOnce, 'tune_hvsc')).toBe(0);
    // The shared tune now sorts and browses under the folder that still has it.
    const folder = one(
      atOnce,
      "SELECT id FROM folders WHERE source = ? AND path = 'copies'",
      sourceId(atOnce, kept),
    )?.['id'];
    const shared = one(
      atOnce,
      'SELECT sk_folder, sk_folder_id FROM tunes WHERE sid_hash = ?',
      md5(QUOTED),
    );
    expect(shared?.['sk_folder_id']).toBe(folder);
    expect(shared?.['sk_folder']).toContain(basename(kept));
    expect(
      one(atOnce, 'SELECT sk_title FROM tunes WHERE sid_hash = ?', md5(BROKEN))?.['sk_title'],
    ).toContain('second name');
  });

  it('rolls everything back when a statement throws part way', async () => {
    const library = join(dir, 'library.db');
    await buildLibrary(library);
    const { db } = open(library);
    db.exec(
      "CREATE TRIGGER stop_here BEFORE DELETE ON folders BEGIN SELECT RAISE(ABORT, 'stopped here'); END",
    );
    const before = dump(db);
    const source = sourceId(db, removed);

    expect(() => removeAtOnce(db, source, log)).toThrow('stopped here');
    expect(db.isTransaction).toBe(false);
    expect(dump(db)).toEqual(before);

    // Nothing is left over that another attempt would trip on.
    db.exec('DROP TRIGGER stop_here');
    removeAtOnce(db, source, log);
    expect(count(db, 'places')).toBe(5);
    expect(count(db, 'tunes')).toBe(5);
  });
});

describe('choosing how to remove', () => {
  it('goes at once for more than 50 places and more than a 25th of what stays', () => {
    expect(worthRemovingAtOnce(50, 0)).toBe(false);
    expect(worthRemovingAtOnce(51, 0)).toBe(true);
    expect(worthRemovingAtOnce(60, 1499)).toBe(true);
    expect(worthRemovingAtOnce(60, 1500)).toBe(false);
  });

  it.each([
    ['many', 60, 1],
    ['a few', 5, 0],
  ])('removes a folder of %s files by that rule', async (_name, files, calls) => {
    for (let i = 0; i < files; i++) {
      put(removed, `t${i}.sid`, withTitle(sidBytes(RSID_12345), `tune ${i}`));
    }
    const atOnce: string[] = [];
    const db = openDatabase(':memory:');
    const collection = createCollection(db, {
      ...fast,
      removeAtOnce: async (id) => {
        atOnce.push(id);
        removeAtOnce(db, id, log);
      },
    });
    cleanups.push(() => {
      collection.close();
      db.close();
    });
    const added = await collection.addFolder(removed);
    await settled(collection);

    await collection.removeSource(added.id);
    await waitFor(() => expect(count(db, 'sources')).toBe(0));
    expect(atOnce).toHaveLength(calls);
    expect(count(db, 'tunes')).toBe(0);
  });
});

describe('other sources while a removal has the database', () => {
  it('holds their jobs, which then finish', async () => {
    const added = join(dir, 'added');
    put(removed, 'a.sid', sidBytes(MASTER_AND_SERVANT));
    put(kept, 'b.sid', sidBytes(RSID_12345));
    put(added, 'deep/c.sid', sidBytes(DECLINE_FM));
    const db = openDatabase(':memory:');
    let started = false;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const collection = createCollection(db, {
      ...fast,
      removal: 'at-once',
      removeAtOnce: async (id) => {
        started = true;
        await held;
        removeAtOnce(db, id, log);
      },
    });
    cleanups.push(() => {
      collection.close();
      db.close();
    });
    const first = await collection.addFolder(removed);
    await settled(collection, 0);
    await collection.addFolder(kept);
    await settled(collection, 1);
    const paths = () => all(db, 'SELECT path FROM places ORDER BY path').map((r) => r['path']);
    const roots = () => all(db, 'SELECT path FROM sources ORDER BY rowid').map((r) => r['path']);

    await collection.removeSource(first.id);
    await waitFor(() => expect(started).toBe(true));
    await collection.addFolder(added);
    put(kept, 'new.sid', sidBytes(FOERKLAEDD_GUD_7SID));
    // Long enough for the watcher to report and for both jobs to reach their first write.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(paths()).toEqual(['a.sid', 'b.sid']);
    expect(roots()).toEqual([removed, kept]);

    release();
    await waitFor(() => expect(paths()).toEqual(['b.sid', 'deep/c.sid', 'new.sid']));
    await settled(collection, 0);
    await settled(collection, 1);
    expect(roots()).toEqual([kept, added]);
    expect(
      one(db, "SELECT name FROM folders WHERE source = ? AND path = ''", sourceId(db, added)),
    ).toEqual({ name: 'added' });
  });
});
