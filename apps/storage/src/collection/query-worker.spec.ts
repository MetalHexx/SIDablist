import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RSID_12345, sidBytes, withTitle } from '../__fixtures__/sids.js';
import { createQueries } from '../index/queries.js';
import { openDatabase } from '../store.js';
import { createCollection } from './collection.js';
import { answerQuery } from './query-protocol.js';
import { createQueryWorker } from './query-worker.js';

let dir: string;
const cleanups: (() => void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-query-worker-'));
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const dataUrl = (source: string): URL =>
  new URL(`data:text/javascript,${encodeURIComponent(source)}`);

describe('answerQuery on a read-only connection beside the writer', () => {
  it('answers what the writer committed, while the writer holds a transaction open', async () => {
    const dbPath = join(dir, 'collection.db');
    const root = join(dir, 'music');
    const writerDb = openDatabase(dbPath);
    const collection = createCollection(writerDb, {
      log: { warn: () => undefined, error: () => undefined },
      changedIntervalMs: 10,
      progressIntervalMs: 5,
      folderWatch: { debounceMs: 30, rootCheckMs: 100 },
    });
    cleanups.push(() => {
      collection.close();
      writerDb.close();
    });
    mkdirSync(root);
    for (let i = 0; i < 5; i++) {
      writeFileSync(join(root, `t${i}.sid`), withTitle(sidBytes(RSID_12345), `tune ${i}`));
    }
    const added = await collection.addFolder(root);
    await vi.waitFor(
      () => {
        const [source] = collection.sources();
        expect(source?.status).toBe('watching');
        expect(source?.tunes).toBe(5);
      },
      { timeout: 8000, interval: 15 },
    );

    const reader = new DatabaseSync(dbPath, { readOnly: true });
    cleanups.push(() => reader.close());
    const queries = createQueries(reader);
    writerDb.exec('BEGIN IMMEDIATE');
    cleanups.push(() => {
      if (writerDb.isTransaction) writerDb.exec('ROLLBACK');
    });

    const reply = answerQuery(queries, { kind: 'tree', id: 3, node: null, search: null });
    expect(reply).toEqual({ kind: 'result', id: 3, result: collection.tree(null, null) });

    const sourceNode = { grouping: 'sources', path: [added.id] } as const;
    const rows = answerQuery(queries, {
      kind: 'rows',
      id: 4,
      query: {
        node: sourceNode,
        search: null,
        sort: { column: 'title', direction: 'ascending' },
        offset: 0,
        limit: 10,
      },
    });
    expect(rows).toMatchObject({ kind: 'result', id: 4, result: { total: 5 } });
  });

  it('answers failed, with the reason, for a query that throws', () => {
    const dbPath = join(dir, 'empty.db');
    const writerDb = openDatabase(dbPath);
    cleanups.push(() => writerDb.close());
    const reader = new DatabaseSync(dbPath, { readOnly: true });
    cleanups.push(() => reader.close());

    const reply = answerQuery(createQueries(reader), {
      kind: 'rows',
      id: 9,
      query: {
        node: { grouping: 'sources', path: ['nope'] },
        search: null,
        sort: { column: 'title', direction: 'ascending' },
        offset: 0,
        limit: 10,
      },
    });
    expect(reply).toMatchObject({ kind: 'failed', id: 9 });
  });
});

describe('createQueryWorker', () => {
  /** Answers the way the real worker does, from a thread: `tree` with the dbPath and search it was given, `rows` is failed, `subtunes` kills the thread. */
  const standIn = dataUrl(`
    import { parentPort, workerData } from 'node:worker_threads';
    parentPort.on('message', (request) => {
      if (request.kind === 'tree') {
        parentPort.postMessage({ kind: 'result', id: request.id, result: [workerData.dbPath, request.search] });
      } else if (request.kind === 'rows') {
        parentPort.postMessage({ kind: 'failed', id: request.id, reason: 'no such node' });
      } else {
        process.exit(1);
      }
    });
  `);

  it('resolves a question with the worker result and rejects one the worker failed', async () => {
    const worker = createQueryWorker({ workerUrl: standIn, dbPath: 'the-db' });
    cleanups.push(() => worker.dispose());

    await expect(worker.tree(null, ' Delta ')).resolves.toEqual(['the-db', ' Delta ']);
    await expect(
      worker.rows({
        node: { grouping: 'sources', path: ['x'] },
        search: null,
        sort: { column: 'title', direction: 'ascending' },
        offset: 0,
        limit: 1,
      }),
    ).rejects.toThrow('no such node');
  });

  it('fails what was waiting when the thread dies, and starts a fresh one for the next question', async () => {
    const worker = createQueryWorker({ workerUrl: standIn, dbPath: 'the-db' });
    cleanups.push(() => worker.dispose());

    await expect(worker.subtunes('abc')).rejects.toThrow('the query worker');
    await expect(worker.tree(null, null)).resolves.toEqual(['the-db', null]);
  });

  it('rejects after dispose', async () => {
    const worker = createQueryWorker({ workerUrl: standIn, dbPath: 'the-db' });
    worker.dispose();

    await expect(worker.tree(null, null)).rejects.toThrow('disposed');
  });
});
