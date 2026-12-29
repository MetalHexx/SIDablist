import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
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
  withTitle,
} from '../__fixtures__/sids.js';
import { openDatabase } from '../store.js';
import { createCollection, type Collection } from './collection.js';

const log = { warn: () => undefined, error: () => undefined };
const fast = {
  log,
  offlinePollMs: 40,
  watchRetryMs: 40,
  changedIntervalMs: 10,
  progressIntervalMs: 5,
  folderWatch: { debounceMs: 30, rootCheckMs: 40 },
};
const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex');

let dir: string;
let root: string;
const cleanups: (() => void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-collection-'));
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

function open(dbPath = ':memory:'): { db: DatabaseSync; collection: Collection } {
  const db = openDatabase(dbPath);
  const collection = createCollection(db, fast);
  cleanups.push(() => {
    collection.close();
    if (db.isOpen) db.close();
  });
  return { db, collection };
}

const rows = (db: DatabaseSync, sql: string, ...args: (string | number)[]) =>
  db.prepare(sql).all(...args);
const count = (db: DatabaseSync, table: string): number =>
  Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.['n']);
const paths = (db: DatabaseSync): string[] =>
  rows(db, 'SELECT path FROM places ORDER BY path').map((row) => String(row['path']));

const waitFor = (check: () => void): Promise<void> =>
  vi.waitFor(check, { timeout: 8000, interval: 15 });

/** Waits until the source has read everything it listed and is watching. */
async function settled(collection: Collection, index = 0): Promise<void> {
  await waitFor(() => {
    const source = collection.sources()[index];
    expect(source?.status).toBe('watching');
    expect(source?.read).toBe(source?.total);
  });
}

describe('adding a folder', () => {
  it('lists the tree, reads every SID beneath it and counts them', async () => {
    put('Master_and_Servant.sid', sidBytes(MASTER_AND_SERVANT));
    put('deep/er/12345.SID', sidBytes(RSID_12345));
    put('deep/readme.txt', 'not a tune');
    const { db, collection } = open();

    const added = await collection.addFolder(root);
    expect(added).toMatchObject({ kind: 'folder', name: basename(root), path: root });
    expect(added.status).toBe('reading');
    await settled(collection);

    expect(collection.sources()[0]).toMatchObject({ read: 2, total: 2, tunes: 2 });
    expect(rows(db, 'SELECT path FROM folders ORDER BY path').map((r) => r['path'])).toEqual([
      '',
      'deep',
      'deep/er',
    ]);
    expect(paths(db)).toEqual(['Master_and_Servant.sid', 'deep/er/12345.SID']);
    const master = db
      .prepare('SELECT * FROM tunes WHERE sid_hash = ?')
      .get(md5(sidBytes(MASTER_AND_SERVANT)));
    expect(master).toMatchObject({
      readable: 1,
      format: 'PSID',
      version: 2,
      title: 'Master & Servant',
      songs: 1,
      start_song: 1,
      sid_count: 1,
      fm: 0,
    });
    expect(count(db, 'subtunes')).toBeGreaterThanOrEqual(2);
  });

  it('records the header of a multi-SID and an FM tune', async () => {
    put('seven.sid', sidBytes(FOERKLAEDD_GUD_7SID));
    put('fm.sid', sidBytes(DECLINE_FM));
    const { db, collection } = open();
    await collection.addFolder(root);
    await settled(collection);
    const seven = db
      .prepare('SELECT * FROM tunes WHERE sid_hash = ?')
      .get(md5(sidBytes(FOERKLAEDD_GUD_7SID)));
    const fm = db.prepare('SELECT * FROM tunes WHERE sid_hash = ?').get(md5(sidBytes(DECLINE_FM)));
    expect(seven).toMatchObject({ version: 5, sid_count: 7 });
    expect(fm).toMatchObject({ fm: 1 });
  });

  it('keeps one tune for the same bytes in two places', async () => {
    put('a/one.sid', sidBytes(MASTER_AND_SERVANT));
    put('b/copy.sid', sidBytes(MASTER_AND_SERVANT));
    const { db, collection } = open();
    await collection.addFolder(root);
    await settled(collection);
    expect(count(db, 'tunes')).toBe(1);
    expect(count(db, 'places')).toBe(2);
    expect(collection.sources()[0]).toMatchObject({ read: 2, total: 2, tunes: 2 });
  });

  it('lists a truncated file as an unreadable tune titled by its file name', async () => {
    put('broken.sid', sidBytes(MASTER_AND_SERVANT).slice(0, 30));
    put('good.sid', sidBytes(RSID_12345));
    const { db, collection } = open();
    await collection.addFolder(root);
    await settled(collection);
    const broken = db.prepare('SELECT * FROM tunes WHERE readable = 0').get();
    expect(broken).toMatchObject({ title: 'broken.sid', format: null });
    expect(rows(db, 'SELECT file_name, read_state FROM places ORDER BY file_name')).toEqual([
      { file_name: 'broken.sid', read_state: 'read' },
      { file_name: 'good.sid', read_state: 'read' },
    ]);
    expect(collection.sources()[0]).toMatchObject({ read: 2, total: 2, tunes: 2 });
  });

  it('does not read a file too large to be a SID, and leaves it failed rather than a tune', async () => {
    put('huge.sid', new Uint8Array(5 * 1024 * 1024));
    put('good.sid', sidBytes(RSID_12345));
    const { db, collection } = open();
    await collection.addFolder(root);
    await settled(collection);
    expect(rows(db, 'SELECT file_name, read_state FROM places ORDER BY file_name')).toEqual([
      { file_name: 'good.sid', read_state: 'read' },
      { file_name: 'huge.sid', read_state: 'failed' },
    ]);
    expect(collection.sources()[0]).toMatchObject({ read: 2, total: 2, tunes: 1 });
  });

  it('refuses a path that is not an existing folder, is relative, or is already a source', async () => {
    put('file.sid', sidBytes(RSID_12345));
    const { collection } = open();
    await expect(collection.addFolder(join(root, 'file.sid'))).rejects.toThrow(
      /not an existing folder/,
    );
    await expect(collection.addFolder(join(root, 'missing'))).rejects.toThrow(
      /not an existing folder/,
    );
    await expect(collection.addFolder('music')).rejects.toThrow(/absolute/);
    await collection.addFolder(root);
    await expect(collection.addFolder(root)).rejects.toThrow(/already a source/);
    expect(collection.sources()).toHaveLength(1);
  });

  it('reports progress up to everything read, and a change to the collection', async () => {
    for (let i = 0; i < 150; i++)
      put(`d${i % 5}/t${i}.sid`, withTitle(sidBytes(RSID_12345), `tune ${i}`));
    const { collection } = open();
    const progress: { read: number; total: number }[] = [];
    const revisions: number[] = [];
    collection.onSourcesChanged((sources) => progress.push({ ...sources[0]! }));
    collection.onCollectionChanged((revision) => revisions.push(revision));
    await collection.addFolder(root);
    await settled(collection);
    await waitFor(() => expect(progress.at(-1)).toMatchObject({ read: 150, total: 150 }));
    expect(revisions.length).toBeGreaterThan(0);
    expect(revisions).toEqual([...revisions].sort((a, b) => a - b));
  });
});

describe('watching', () => {
  it('reflects an added, changed, moved and deleted file', async () => {
    put('keep.sid', sidBytes(MASTER_AND_SERVANT));
    put('edit.sid', withTitle(sidBytes(RSID_12345), 'before'));
    put('move.sid', withTitle(sidBytes(RSID_12345), 'mover'));
    put('gone.sid', withTitle(sidBytes(RSID_12345), 'goner'));
    const { db, collection } = open();
    await collection.addFolder(root);
    await settled(collection);

    put('new/added.sid', sidBytes(FOERKLAEDD_GUD_7SID));
    put('edit.sid', withTitle(sidBytes(RSID_12345), 'after'));
    mkdirSync(join(root, 'sub'));
    renameSync(join(root, 'move.sid'), join(root, 'sub', 'moved.sid'));
    unlinkSync(join(root, 'gone.sid'));

    await waitFor(() =>
      expect(paths(db)).toEqual(['edit.sid', 'keep.sid', 'new/added.sid', 'sub/moved.sid']),
    );
    await settled(collection);
    const titles = rows(db, 'SELECT title FROM tunes').map((r) => r['title']);
    expect(titles.sort()).toEqual(['Förklädd Gud', 'Master & Servant', 'after', 'mover'].sort());
    expect(collection.sources()[0]).toMatchObject({ read: 4, total: 4, tunes: 4 });
    expect(rows(db, 'SELECT path FROM folders ORDER BY path').map((r) => r['path'])).toEqual([
      '',
      'new',
      'sub',
    ]);
  });

  it('follows a folder moved in and out of the tree', async () => {
    put('album/one.sid', withTitle(sidBytes(RSID_12345), 'one'));
    put('album/two.sid', withTitle(sidBytes(RSID_12345), 'two'));
    const { db, collection } = open();
    await collection.addFolder(root);
    await settled(collection);

    renameSync(join(root, 'album'), join(root, 'renamed'));
    await waitFor(() => expect(paths(db)).toEqual(['renamed/one.sid', 'renamed/two.sid']));
    await settled(collection);
    expect(count(db, 'tunes')).toBe(2);
    expect(rows(db, 'SELECT path FROM folders ORDER BY path').map((r) => r['path'])).toEqual([
      '',
      'renamed',
    ]);
  });

  it('drops a tune only when its last place goes', async () => {
    put('a.sid', sidBytes(MASTER_AND_SERVANT));
    put('b.sid', sidBytes(MASTER_AND_SERVANT));
    const { db, collection } = open();
    await collection.addFolder(root);
    await settled(collection);
    unlinkSync(join(root, 'a.sid'));
    await waitFor(() => expect(paths(db)).toEqual(['b.sid']));
    expect(count(db, 'tunes')).toBe(1);
    unlinkSync(join(root, 'b.sid'));
    await waitFor(() => expect(paths(db)).toEqual([]));
    expect(count(db, 'tunes')).toBe(0);
    expect(count(db, 'subtunes')).toBe(0);
  });
});

describe('catching up', () => {
  it('finds what changed while storage was not running', async () => {
    put('same.sid', sidBytes(MASTER_AND_SERVANT));
    put('edit.sid', withTitle(sidBytes(RSID_12345), 'before'));
    put('gone.sid', withTitle(sidBytes(RSID_12345), 'goner'));
    put('old/moved.sid', withTitle(sidBytes(RSID_12345), 'mover'));
    const dbPath = join(dir, 'collection.db');
    const first = open(dbPath);
    await first.collection.addFolder(root);
    await settled(first.collection);
    first.collection.close();
    first.db.close();

    put('edit.sid', withTitle(sidBytes(RSID_12345), 'after, longer'));
    unlinkSync(join(root, 'gone.sid'));
    renameSync(join(root, 'old'), join(root, 'new'));
    put('fresh.sid', sidBytes(DECLINE_FM));

    const second = open(dbPath);
    expect(second.collection.sources()).toEqual([]);
    second.collection.resume();
    expect(second.collection.sources()[0]).toMatchObject({ status: 'reading', path: root });
    await waitFor(() =>
      expect(paths(second.db)).toEqual(['edit.sid', 'fresh.sid', 'new/moved.sid', 'same.sid']),
    );
    await settled(second.collection);
    const titles = rows(second.db, 'SELECT title FROM tunes').map((r) => r['title']);
    expect(titles.sort()).toEqual(['Decline', 'Master & Servant', 'after, longer', 'mover'].sort());
  });

  it('retries a place whose file could not be read', async () => {
    put('a.sid', sidBytes(MASTER_AND_SERVANT));
    const { db, collection } = open();
    await collection.addFolder(root);
    await settled(collection);
    db.prepare("UPDATE places SET read_state = 'failed', sid_hash = NULL").run();
    collection.close();
    const again = createCollection(db, fast);
    cleanups.push(() => again.close());
    again.resume();
    await settled(again);
    expect(rows(db, 'SELECT read_state FROM places')).toEqual([{ read_state: 'read' }]);
  });
});

describe('going offline', () => {
  it('shows a source offline when its root goes, keeps its tunes, and recovers when it returns', async () => {
    put('a.sid', sidBytes(MASTER_AND_SERVANT));
    const { db, collection } = open();
    await collection.addFolder(root);
    await settled(collection);

    const away = join(dir, 'away');
    renameSync(root, away);
    await waitFor(() => expect(collection.sources()[0]?.status).toBe('offline'));
    expect(paths(db)).toEqual(['a.sid']);
    expect(count(db, 'tunes')).toBe(1);
    expect(collection.sources()[0]).toMatchObject({ read: 1, total: 1, tunes: 1 });

    put('b.sid', sidBytes(RSID_12345), away);
    renameSync(away, root);
    await waitFor(() => expect(collection.sources()[0]?.status).toBe('watching'));
    await waitFor(() => expect(paths(db)).toEqual(['a.sid', 'b.sid']));
    await settled(collection);
    expect(collection.sources()[0]).toMatchObject({ read: 2, total: 2 });
  });

  it('starts offline when the root is missing at start, and watches once it appears', async () => {
    put('a.sid', sidBytes(MASTER_AND_SERVANT));
    const dbPath = join(dir, 'collection.db');
    const first = open(dbPath);
    await first.collection.addFolder(root);
    await settled(first.collection);
    first.collection.close();
    first.db.close();

    const away = join(dir, 'away');
    renameSync(root, away);
    const second = open(dbPath);
    second.collection.resume();
    await waitFor(() => expect(second.collection.sources()[0]?.status).toBe('offline'));
    expect(paths(second.db)).toEqual(['a.sid']);

    renameSync(away, root);
    await settled(second.collection);
    put('c.sid', sidBytes(DECLINE_FM));
    await waitFor(() => expect(paths(second.db)).toEqual(['a.sid', 'c.sid']));
  });
});

describe('removing a source', () => {
  it('deletes its folders, places and tunes but keeps what another source still has', async () => {
    const other = join(dir, 'other');
    put('a.sid', sidBytes(MASTER_AND_SERVANT));
    put('only-here.sid', sidBytes(DECLINE_FM));
    put('shared.sid', sidBytes(RSID_12345), other);
    put('also-shared.sid', sidBytes(RSID_12345));
    put('deeper/x.sid', sidBytes(FOERKLAEDD_GUD_7SID));
    const { db, collection } = open();
    const first = await collection.addFolder(root);
    await collection.addFolder(other);
    await settled(collection, 0);
    await settled(collection, 1);

    await collection.removeSource(first.id);
    expect(collection.sources().map((s) => s.path)).toEqual([other]);
    await waitFor(() => expect(count(db, 'sources')).toBe(1));
    expect(paths(db)).toEqual(['shared.sid']);
    expect(rows(db, 'SELECT DISTINCT source FROM folders')).toEqual([
      { source: collection.sources()[0]!.id },
    ]);
    expect(count(db, 'sources')).toBe(1);
    expect(rows(db, 'SELECT sid_hash FROM tunes')).toEqual([
      { sid_hash: md5(sidBytes(RSID_12345)) },
    ]);
    expect(count(db, 'subtunes')).toBeGreaterThan(0);
    await expect(collection.removeSource(first.id)).rejects.toThrow(/no source/);
  });

  it('stops a source that is still reading', async () => {
    for (let i = 0; i < 300; i++) put(`t${i}.sid`, withTitle(sidBytes(RSID_12345), `tune ${i}`));
    const { db, collection } = open();
    const added = await collection.addFolder(root);
    await collection.removeSource(added.id);
    await waitFor(() => expect(count(db, 'sources')).toBe(0));
    expect(count(db, 'places')).toBe(0);
    expect(count(db, 'tunes')).toBe(0);
    expect(count(db, 'folders')).toBe(0);
  });

  it('can remove a source that is still being listed, without walking the rest of it', async () => {
    for (let i = 0; i < 260; i++) put(`a/t${i}.sid`, 'x');
    put('b/c/d/last.sid', 'x');
    const db = openDatabase(':memory:');
    // Unthrottled, so the listener runs as the first files are counted.
    const collection = createCollection(db, { ...fast, progressIntervalMs: 0 });
    cleanups.push(() => {
      collection.close();
      db.close();
    });
    let foldersWhenCounted: number | undefined;
    collection.onSourcesChanged(([source]) => {
      if (foldersWhenCounted !== undefined || !source || source.total === 0) return;
      foldersWhenCounted = count(db, 'folders');
      void collection.removeSource(source.id);
    });

    await collection.addFolder(root);
    await waitFor(() => expect(count(db, 'sources')).toBe(0));

    // The root, `a` and `b`: the files were counted before `b/c` and `b/c/d` were walked.
    expect(foldersWhenCounted).toBe(3);
    expect(count(db, 'places')).toBe(0);
    expect(count(db, 'folders')).toBe(0);
  });

  it('takes every tune of the only source with files at once, and keeps its scan records', async () => {
    for (let i = 0; i < 200; i++) put(`d/t${i}.sid`, withTitle(sidBytes(RSID_12345), `tune ${i}`));
    put('MUSICIANS/cover.sid', sidBytes(MASTER_AND_SERVANT));
    put('DOCUMENTS/HVSC.txt', 'High Voltage SID Collection\nRelease 86\n');
    put('DOCUMENTS/STIL.txt', '/MUSICIANS/cover.sid\n(#1)\n  TITLE: A Song\n ARTIST: An Artist\n');
    put('DOCUMENTS/Songlengths.md5', '[Database]\n');
    const empty = join(dir, 'empty');
    mkdirSync(empty);
    const { db, collection } = open();
    const added = await collection.addFolder(root);
    await collection.addFolder(empty);
    await settled(collection, 0);
    await settled(collection, 1);
    const hash = md5(sidBytes(MASTER_AND_SERVANT));
    const record = { sidHash: hash, subtune: 1, beatGrid: null, keyConfidence: 'none' };
    collection.putScanRecord(record as unknown as TuneIndexRecord);
    const derived = [
      'places',
      'tunes',
      'subtunes',
      'subtune_covers',
      'tune_hvsc',
      'index_nodes',
      'index_members',
    ];
    for (const table of derived) expect(count(db, table), table).toBeGreaterThan(0);

    await collection.removeSource(added.id);
    // One turn of the event loop: a removal done a few rows at a time is nowhere near through.
    await new Promise((resolve) => setImmediate(resolve));

    for (const table of derived) expect(count(db, table), table).toBe(0);
    expect(rows(db, 'SELECT DISTINCT source FROM folders')).toEqual([
      { source: collection.sources()[0]!.id },
    ]);
    expect(count(db, 'sources')).toBe(1);
    expect(count(db, 'scan_records')).toBe(1);
  });

  it('leaves a source added just before, and still being listed, whole', async () => {
    put('a.sid', sidBytes(MASTER_AND_SERVANT));
    const other = join(dir, 'other');
    put('b.sid', sidBytes(RSID_12345), other);
    put('c.sid', sidBytes(DECLINE_FM), other);
    const { db, collection } = open();
    const first = await collection.addFolder(root);
    await settled(collection);

    await collection.addFolder(other);
    await collection.removeSource(first.id);
    await waitFor(() => expect(count(db, 'sources')).toBe(1));
    await settled(collection);

    expect(paths(db)).toEqual(['b.sid', 'c.sid']);
    expect(count(db, 'tunes')).toBe(2);
    expect(
      rows(db, "SELECT count FROM index_nodes WHERE grouping = 'sources' AND parent = 0"),
    ).toEqual([{ count: 2 }]);
  });

  it('answers once the source is hidden and finishes deleting in the background', async () => {
    for (let i = 0; i < 40; i++) put(`t${i}.sid`, withTitle(sidBytes(RSID_12345), `tune ${i}`));
    const { db, collection } = open();
    const added = await collection.addFolder(root);
    await settled(collection);

    await collection.removeSource(added.id);
    expect(collection.sources()).toEqual([]);
    await waitFor(() => expect(count(db, 'sources')).toBe(0));
    expect(count(db, 'places')).toBe(0);
    expect(count(db, 'tunes')).toBe(0);
  });

  it('finishes a removal a closed collection left half done, and does not bring the source back', async () => {
    for (let i = 0; i < 40; i++) put(`t${i}.sid`, withTitle(sidBytes(RSID_12345), `tune ${i}`));
    const dbPath = join(dir, 'collection.db');
    const first = open(dbPath);
    const added = await first.collection.addFolder(root);
    await settled(first.collection);
    // What removeSource leaves behind when storage quits before the deletion has run.
    first.collection.close();
    first.db.prepare('UPDATE sources SET status = ? WHERE id = ?').run('removing', added.id);
    first.db.close();

    const second = open(dbPath);
    second.collection.resume();
    await waitFor(() => expect(count(second.db, 'sources')).toBe(0));
    expect(second.collection.sources()).toEqual([]);
    expect(count(second.db, 'places')).toBe(0);
    expect(count(second.db, 'tunes')).toBe(0);
  });
});

describe('onTunesChanged', () => {
  it('runs inside the transaction of every change, whichever path made it', async () => {
    put('a.sid', sidBytes(MASTER_AND_SERVANT));
    put('b.sid', withTitle(sidBytes(RSID_12345), 'before'));
    put('c.sid', sidBytes(DECLINE_FM));
    const { db, collection } = open();
    const seen = new Set<string>();
    const unseenByTunes: string[] = [];
    collection.onTunesChanged((hashes, tx) => {
      for (const hash of hashes) {
        seen.add(hash);
        // Inside the transaction, so the places and tune already agree with each other.
        const places = Number(
          tx.prepare('SELECT COUNT(*) AS n FROM places WHERE sid_hash = ?').get(hash)?.['n'],
        );
        const tune = Number(
          tx.prepare('SELECT COUNT(*) AS n FROM tunes WHERE sid_hash = ?').get(hash)?.['n'],
        );
        if (places > 0 !== tune > 0) unseenByTunes.push(hash);
      }
    });

    const added = await collection.addFolder(root);
    await settled(collection);
    const read = new Set(seen);
    expect(read).toEqual(
      new Set([
        md5(sidBytes(MASTER_AND_SERVANT)),
        md5(withTitle(sidBytes(RSID_12345), 'before')),
        md5(sidBytes(DECLINE_FM)),
      ]),
    );

    seen.clear();
    put('b.sid', withTitle(sidBytes(RSID_12345), 'after!'));
    await waitFor(() =>
      expect(seen.has(md5(withTitle(sidBytes(RSID_12345), 'after!')))).toBe(true),
    );
    expect(seen.has(md5(withTitle(sidBytes(RSID_12345), 'before')))).toBe(true);

    seen.clear();
    unlinkSync(join(root, 'a.sid'));
    await waitFor(() => expect(seen.has(md5(sidBytes(MASTER_AND_SERVANT)))).toBe(true));

    // Beside a source with places of its own, a removal goes tune by tune.
    put('other.sid', sidBytes(FOERKLAEDD_GUD_7SID), join(dir, 'other'));
    await collection.addFolder(join(dir, 'other'));
    await settled(collection, 1);

    seen.clear();
    await collection.removeSource(added.id);
    await waitFor(() => expect(count(db, 'sources')).toBe(1));
    expect(seen).toEqual(
      new Set([md5(withTitle(sidBytes(RSID_12345), 'after!')), md5(sidBytes(DECLINE_FM))]),
    );
    expect(unseenByTunes).toEqual([]);
    expect(count(db, 'tunes')).toBe(1);
  });

  it('rolls the change back when the hook throws', async () => {
    put('a.sid', sidBytes(MASTER_AND_SERVANT));
    const { db, collection } = open();
    let membersInside = 0;
    const remove = collection.onTunesChanged((_, tx) => {
      // The index's own hook has run by now, in this transaction.
      membersInside = count(tx, 'index_members');
      throw new Error('hook failed');
    });
    await collection.addFolder(root);
    await waitFor(() => expect(collection.sources()[0]?.status).toBe('watching'));
    expect(count(db, 'tunes')).toBe(0);
    expect(rows(db, 'SELECT read_state FROM places')).toEqual([{ read_state: 'pending' }]);
    expect(membersInside).toBeGreaterThan(0);
    expect(count(db, 'index_nodes')).toBe(0);
    expect(count(db, 'index_members')).toBe(0);
    remove();
  });
});
