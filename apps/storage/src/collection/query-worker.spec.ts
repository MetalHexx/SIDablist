import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ALL_NODE, type RowsPage } from '@live-sid/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RSID_12345, sidBytes, withTitle } from '../__fixtures__/sids.js';
import { createQueries } from '../index/queries.js';
import { openDatabase } from '../store.js';
import { createCollection } from './collection.js';
import {
  answerQuery,
  createWorkerAnswers,
  type QueryReply,
  type QueryRequest,
} from './query-protocol.js';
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

    const reply = answerQuery(queries, {
      kind: 'tree',
      id: 3,
      node: null,
      search: null,
      searchNumber: 0,
    });
    expect(reply).toEqual({ kind: 'result', id: 3, result: collection.tree(null, null) });

    const sourceNode = { grouping: 'sources', path: [added.id] } as const;
    const rows = answerQuery(queries, {
      kind: 'rows',
      id: 4,
      searchNumber: 0,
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
      searchNumber: 0,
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

describe('createWorkerAnswers', () => {
  /** A library of tunes titled `delta N`, indexed, with a read-only connection beside its writer. */
  async function library() {
    const dbPath = join(dir, 'search.db');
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
      writeFileSync(join(root, `t${i}.sid`), withTitle(sidBytes(RSID_12345), `delta ${i}`));
    }
    await collection.addFolder(root);
    await vi.waitFor(
      () => {
        expect(collection.sources()[0]?.status).toBe('watching');
        const indexed = writerDb.prepare('SELECT COUNT(*) AS n FROM search_tunes').get();
        expect(Number(indexed?.['n'])).toBe(5);
      },
      { timeout: 8000, interval: 15 },
    );
    const reader = new DatabaseSync(dbPath, { readOnly: true });
    cleanups.push(() => reader.close());
    const counter = (): Int32Array =>
      new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    return { writerDb, reader, newest: counter(), announced: counter() };
  }

  const search = (searchNumber: number): QueryRequest => ({
    kind: 'rows',
    id: searchNumber,
    searchNumber,
    query: { node: ALL_NODE, search: 'delta', sort: null, offset: 0, limit: 10 },
  });
  const titlesIn = (reply: QueryReply): string[] => {
    if (reply.kind !== 'result') throw new Error(reply.reason);
    return (reply.result as RowsPage).rows.map((row) => row.title);
  };
  const all = ['delta 0', 'delta 1', 'delta 2', 'delta 3', 'delta 4'];

  it('fails a tree or rows request with an old number without starting it, and never subtunes', async () => {
    const { reader, newest, announced } = await library();
    let asked = 0;
    const answer = createWorkerAnswers(reader, newest, announced, {
      abandoned: () => {
        asked++;
        return false;
      },
    });
    Atomics.store(newest, 0, 2);

    for (const request of [
      search(1),
      { kind: 'tree', id: 1, node: null, search: null, searchNumber: 1 } as const,
    ]) {
      expect(answer(request)).toMatchObject({
        kind: 'failed',
        id: 1,
        reason: expect.stringContaining('newer search'),
      });
    }
    expect(asked).toBe(0);
    expect(answer({ kind: 'subtunes', id: 7, sidHash: 'none' })).toEqual({
      kind: 'result',
      id: 7,
      result: [],
    });
    expect(titlesIn(answer(search(2)))).toEqual(all);
  }, 15_000);

  it('stops a search whose number is passed while it runs, and leaves nothing open', async () => {
    const { writerDb, reader, newest, announced } = await library();
    let raiseAt = 0;
    let asked = 0;
    const answer = createWorkerAnswers(reader, newest, announced, {
      abandoned: () => {
        if (++asked === raiseAt) Atomics.add(newest, 0, 1);
        return false;
      },
    });
    let number = 0;
    let title = 4;
    // Every step in turn, those part way through a statement's rows among them.
    for (let step = 1; ; step++) {
      // Announced, so the search is worked out again.
      Atomics.add(announced, 0, 1);
      number = Atomics.load(newest, 0);
      raiseAt = step;
      asked = 0;
      const reply = answer(search(number));
      if (reply.kind === 'result') {
        expect(step).toBeGreaterThan(10);
        break;
      }
      expect(reply.reason).toContain('newer search');

      // A statement left open would still read the state from before this commit.
      writerDb
        .prepare("UPDATE tunes SET sk_title = ? WHERE sk_title LIKE '%4' OR sk_title = 'a'")
        .run(title === 4 ? 'a' : 'delta 4');
      title = title === 4 ? 0 : 4;
      Atomics.add(announced, 0, 1);
      raiseAt = 0;
      expect(titlesIn(answer(search(Atomics.load(newest, 0))))[0]).toBe(
        title === 4 ? 'delta 0' : 'delta 4',
      );
    }
  }, 30_000);

  it('answers from one state however the writer commits between its steps', async () => {
    const { writerDb, reader, newest, announced } = await library();
    let commitAt = 0;
    let asked = 0;
    const answer = createWorkerAnswers(reader, newest, announced, {
      abandoned: () => {
        if (++asked === commitAt) writerDb.exec('DELETE FROM search');
        return false;
      },
    });

    // Once the composer column has been read, and before the title column, which holds every match.
    commitAt = 2;
    expect(titlesIn(answer(search(0)))).toEqual(all);
    expect(asked).toBeGreaterThan(commitAt);
    // Once announced, the next answer to the same text sees it.
    Atomics.add(announced, 0, 1);
    expect(titlesIn(answer(search(0)))).toEqual([]);
  }, 15_000);

  it('works a search out again only once a change is announced, whatever is committed', async () => {
    const { writerDb, reader, newest, announced } = await library();
    let asked = 0;
    const answer = createWorkerAnswers(reader, newest, announced, {
      abandoned: () => {
        asked++;
        return false;
      },
    });
    expect(titlesIn(answer(search(0)))).toEqual(all);
    const whole = asked;

    // A search worked out from here on finds nothing.
    writerDb.exec('DELETE FROM search');
    asked = 0;
    expect(titlesIn(answer(search(0)))).toEqual(all);
    // Only the rows of the page are built again.
    expect(asked).toBeLessThan(whole / 2);

    Atomics.add(announced, 0, 1);
    expect(titlesIn(answer(search(0)))).toEqual([]);
  }, 15_000);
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

  it('numbers the searches in a buffer the worker shares, raised when the text changes', async () => {
    // Answers each with the number it came with and the newest one as the buffer has it.
    const numbers = dataUrl(`
      import { parentPort, workerData } from 'node:worker_threads';
      const newest = new Int32Array(workerData.newestSearch);
      parentPort.on('message', (request) => {
        const result = [request.searchNumber ?? null, Atomics.load(newest, 0)];
        parentPort.postMessage({ kind: 'result', id: request.id, result });
      });
    `);
    const worker = createQueryWorker({ workerUrl: numbers, dbPath: 'the-db' });
    cleanups.push(() => worker.dispose());
    const rows = (search: string | null) =>
      worker.rows({ node: ALL_NODE, search, sort: null, offset: 0, limit: 1 });

    await expect(worker.tree(null, null)).resolves.toEqual([0, 0]);
    await expect(worker.tree(null, 'del')).resolves.toEqual([1, 1]);
    await expect(rows('del')).resolves.toEqual([1, 1]);
    await expect(rows('delta')).resolves.toEqual([2, 2]);
    await expect(worker.subtunes('abc')).resolves.toEqual([null, 2]);
    // Clearing the box is a change too.
    await expect(worker.tree(null, null)).resolves.toEqual([3, 3]);
    await expect(rows('delta')).resolves.toEqual([4, 4]);
  });

  it('raises the announced revision in a buffer the worker shares', async () => {
    const revision = dataUrl(`
      import { parentPort, workerData } from 'node:worker_threads';
      const announced = new Int32Array(workerData.announced);
      parentPort.on('message', (request) => {
        const result = [Atomics.load(announced, 0)];
        parentPort.postMessage({ kind: 'result', id: request.id, result });
      });
    `);
    const worker = createQueryWorker({ workerUrl: revision, dbPath: 'the-db' });
    cleanups.push(() => worker.dispose());

    await expect(worker.tree(null, null)).resolves.toEqual([0]);
    worker.announce();
    await expect(worker.tree(null, null)).resolves.toEqual([1]);
  });

  it('rejects after dispose', async () => {
    const worker = createQueryWorker({ workerUrl: standIn, dbPath: 'the-db' });
    worker.dispose();

    await expect(worker.tree(null, null)).rejects.toThrow('disposed');
  });
});
