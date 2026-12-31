import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import type {
  Layout,
  StorageInbound,
  StorageOutbound,
  TuneStoreReply,
  TuneStoreRequest,
} from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import type { TuneIndexRecord } from '@sidablist/analysis';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MASTER_AND_SERVANT, RSID_12345, sidBytes } from '../__fixtures__/sids.js';
import { serveStorage } from '../handler.js';
import { createStore, openDatabase } from '../store.js';
import { serveTuneStore } from '../tune-store/serve-tune-store.js';
import { createCollection, type Collection } from './collection.js';
import { createRemovalWorker } from './removal-worker.js';
import { createWriteTurns } from './slices.js';
import { createTables } from './tables.js';

const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex');
const dataUrl = (source: string): URL =>
  new URL(`data:text/javascript,${encodeURIComponent(source)}`);
/** A thread that says `reply`, an object literal, and ends. */
const answering = (reply: string): URL =>
  dataUrl(`import { parentPort } from 'node:worker_threads'; parentPort.postMessage(${reply});`);
/** A thread that takes the write lock as the real worker does, and holds it until `gate` exists. */
const holding = (gate: string): URL =>
  dataUrl(`
    import { existsSync } from 'node:fs';
    import { DatabaseSync } from 'node:sqlite';
    import { parentPort, workerData } from 'node:worker_threads';
    const db = new DatabaseSync(workerData.dbPath, { timeout: 15000 });
    db.exec('BEGIN IMMEDIATE');
    const timer = setInterval(() => {
      if (!existsSync(${JSON.stringify(gate)})) return;
      clearInterval(timer);
      db.exec('ROLLBACK');
      db.close();
      parentPort.postMessage({ kind: 'done' });
    }, 5);
  `);

let dir: string;
let root: string;
let other: string;
const cleanups: (() => void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-removal-worker-'));
  root = join(dir, 'music');
  other = join(dir, 'other');
  mkdirSync(root);
  mkdirSync(other);
  writeFileSync(join(root, 'master.sid'), sidBytes(MASTER_AND_SERVANT));
  writeFileSync(join(other, 'other.sid'), sidBytes(RSID_12345));
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const waitFor = (check: () => void): Promise<void> =>
  vi.waitFor(check, { timeout: 8000, interval: 15 });

async function settled(collection: Collection): Promise<void> {
  await waitFor(() => {
    const source = collection.sources()[0];
    expect(source?.status).toBe('watching');
    expect(source?.read).toBe(source?.total);
  });
}

describe('createRemovalWorker', () => {
  it('resolves once the thread is done, having given it the database and the source', async () => {
    const standIn = dataUrl(`
      import { parentPort, workerData } from 'node:worker_threads';
      const right = workerData.dbPath === 'the-db' && workerData.source === 'the-source';
      parentPort.postMessage(right ? { kind: 'done' } : { kind: 'failed', reason: 'wrong data' });
    `);
    const worker = createRemovalWorker({ workerUrl: standIn, dbPath: 'the-db' });
    await expect(worker.remove('the-source')).resolves.toBeUndefined();
  });

  it.each([
    ['says it failed', answering("{ kind: 'failed', reason: 'disk full' }"), 'disk full'],
    ['throws', dataUrl("throw new Error('boom');"), 'boom'],
    ['ends without a word', dataUrl(';'), 'the removal worker stopped'],
  ])('rejects when the thread %s', async (_name, workerUrl, reason) => {
    const worker = createRemovalWorker({ workerUrl, dbPath: 'the-db' });
    await expect(worker.remove('the-source')).rejects.toThrow(reason);
  });

  it('rejects what is running when disposed, and what is asked after', async () => {
    const silent = dataUrl('setInterval(() => {}, 1000);');
    const worker = createRemovalWorker({ workerUrl: silent, dbPath: 'the-db' });
    const running = expect(worker.remove('a')).rejects.toThrow('disposed');
    worker.dispose();
    await running;
    await expect(worker.remove('b')).rejects.toThrow('disposed');
  });
});

const record = (sidHash: string): TuneIndexRecord =>
  ({
    sidHash,
    subtune: 1,
    beatGrid: null,
    keyConfidence: 'none',
  }) as unknown as TuneIndexRecord;
const layout = { view: 'x' } as unknown as Layout;

/** Storage over `dbPath` wired as `process.ts` wires it, removing on a thread running `workerUrl`. */
function start(dbPath: string, workerUrl: URL) {
  const db = openDatabase(dbPath);
  const turns = createWriteTurns();
  const removal = createRemovalWorker({ workerUrl, dbPath });
  const errors: string[] = [];
  const collection = createCollection(db, {
    log: { warn: () => undefined, error: (message) => errors.push(message) },
    changedIntervalMs: 10,
    progressIntervalMs: 5,
    folderWatch: { debounceMs: 30, rootCheckMs: 100 },
    turns,
    removal: 'at-once',
    removeAtOnce: removal.remove,
  });
  const store = createStore(db);
  const [coreEnd, storageEnd] = createLinkPair<StorageOutbound, StorageInbound>();
  serveStorage(store, storageEnd, turns);
  const [playbackEnd, tuneEnd] = createLinkPair<TuneStoreReply, TuneStoreRequest>();
  serveTuneStore(collection, tuneEnd);
  const replies: (StorageOutbound | TuneStoreReply)[] = [];
  coreEnd.onMessage((reply) => replies.push(reply));
  playbackEnd.onMessage((reply) => replies.push(reply));
  const shutDown = (): void => {
    removal.dispose();
    turns.flush();
    collection.close();
    store.close();
  };
  cleanups.push(shutDown);
  return { db, collection, store, coreEnd, playbackEnd, replies, errors, shutDown };
}

/** Whether another connection holds the write lock. */
function locked(dbPath: string): boolean {
  const probe = new DatabaseSync(dbPath);
  try {
    probe.exec('BEGIN IMMEDIATE');
    probe.exec('ROLLBACK');
    return false;
  } catch {
    return true;
  } finally {
    probe.close();
  }
}

const rows = (db: DatabaseSync, sql: string) => db.prepare(sql).all();
const places = (db: DatabaseSync) =>
  rows(db, 'SELECT file_name FROM places ORDER BY file_name').map((row) => row['file_name']);
const rootFolders = (db: DatabaseSync) =>
  rows(db, "SELECT name FROM folders WHERE path = ''").map((row) => row['name']);

/** A collection of one folder, whose removal has a thread that holds the database. */
async function removing() {
  const dbPath = join(dir, 'library.db');
  const gate = join(dir, 'gate');
  const storage = start(dbPath, holding(gate));
  const first = await storage.collection.addFolder(root);
  await settled(storage.collection);
  await storage.collection.removeSource(first.id);
  await waitFor(() => expect(locked(dbPath)).toBe(true));
  return { ...storage, dbPath, release: () => writeFileSync(gate, '') };
}

const hash = md5(sidBytes(MASTER_AND_SERVANT));

describe('a collection removing on a thread', () => {
  it('answers and serves queries while it runs, and writes what waited once it ends', async () => {
    const { db, collection, coreEnd, playbackEnd, replies, errors, release } = await removing();
    expect(collection.sources()).toEqual([]);
    expect(collection.tree(null, null).length).toBeGreaterThan(0);
    expect(collection.subtunes(hash)).toHaveLength(1);

    coreEnd.send({ kind: 'save', id: 1, patch: { layout } });
    playbackEnd.send({ kind: 'put-index', id: 2, record: record(hash) });
    const added = await collection.addFolder(other);
    expect(added).toMatchObject({ status: 'reading', total: 0 });
    await waitFor(() => expect(replies).toContainEqual({ kind: 'stored', id: 2 }));
    expect(replies).not.toContainEqual({ kind: 'saved', id: 1 });
    expect(collection.getScanRecord(hash, 1)).toBeNull();

    release();
    await waitFor(() => expect(replies).toContainEqual({ kind: 'saved', id: 1 }));
    expect(collection.getScanRecord(hash, 1)).toEqual(record(hash));
    await settled(collection);
    await waitFor(() => expect(rows(db, 'SELECT id FROM sources')).toEqual([{ id: added.id }]));
    expect(rootFolders(db)).toEqual(['other']);
    expect(places(db)).toEqual(['other.sid']);
    expect(errors).toEqual([]);
  });

  it('writes what is waiting when shut down, and finishes the removal at the next start', async () => {
    const { dbPath, collection, coreEnd, playbackEnd, replies, shutDown } = await removing();
    coreEnd.send({ kind: 'save', id: 1, patch: { layout } });
    playbackEnd.send({ kind: 'put-index', id: 2, record: record(hash) });
    await collection.addFolder(other);
    await waitFor(() => expect(replies).toContainEqual({ kind: 'stored', id: 2 }));
    shutDown();

    const next = start(dbPath, answering("{ kind: 'done' }"));
    expect(next.store.load().layout).toEqual(layout);
    expect(next.collection.getScanRecord(hash, 1)).toEqual(record(hash));
    expect(rows(next.db, 'SELECT status FROM sources ORDER BY rowid')).toEqual([
      { status: 'removing' },
      { status: 'reading' },
    ]);
    next.collection.resume();
    await settled(next.collection);
    await waitFor(() => expect(rows(next.db, 'SELECT id FROM sources')).toHaveLength(1));
    expect(rootFolders(next.db)).toEqual(['other']);
    expect(places(next.db)).toEqual(['other.sid']);
  });

  it('removes a few rows at a time when the thread fails', async () => {
    const workerUrl = answering("{ kind: 'failed', reason: 'disk full' }");
    const { db, collection, errors } = start(join(dir, 'library.db'), workerUrl);
    const first = await collection.addFolder(root);
    await settled(collection);

    await collection.removeSource(first.id);
    await waitFor(() => expect(rows(db, 'SELECT id FROM sources')).toEqual([]));
    expect(places(db)).toEqual([]);
    expect(rows(db, 'SELECT sid_hash FROM tunes')).toEqual([]);
    expect(errors).toEqual([expect.stringContaining('disk full')]);
  });
});

describe('a write beside another connection that holds the database', () => {
  it('waits for it rather than failing', async () => {
    const dbPath = join(dir, 'library.db');
    const db = openDatabase(dbPath);
    cleanups.push(() => db.close());
    const tables = createTables(db);
    const holder = new Worker(
      dataUrl(`
        import { DatabaseSync } from 'node:sqlite';
        import { parentPort, workerData } from 'node:worker_threads';
        const db = new DatabaseSync(workerData.dbPath);
        db.exec('BEGIN IMMEDIATE');
        parentPort.postMessage('locked');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
        db.exec('ROLLBACK');
        db.close();
      `),
      { workerData: { dbPath } },
    );
    await new Promise((resolve) => holder.once('message', resolve));

    // It reads before it writes, which a plain `BEGIN` would be refused for at once.
    tables.ensureFolders('a-source', ['deep']);
    expect(tables.folderExists('a-source', 'deep')).toBe(true);
  });
});
