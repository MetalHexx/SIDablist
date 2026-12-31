import { Worker } from 'node:worker_threads';
import type { NodeRef, RowsPage, RowsQuery, SubtuneRow, TreeNodeInfo } from '@live-sid/core';
import type { AsyncQueries, QueryReply, QueryRequest } from './query-protocol.js';

export interface QueryWorkerOptions {
  /** The built `query.worker.js`. The caller's module resolves it: `new URL('./query.worker.js', import.meta.url)`. */
  readonly workerUrl: URL;
  /** The database file, already opened and migrated by the caller. */
  readonly dbPath: string;
}

/** The Browser's queries, answered by a worker thread that reads the database on a connection of its own. */
export interface QueryWorker extends AsyncQueries {
  /**
   * Says that the collection has changed, so a search's kept result is no longer used: call it once
   * the change is committed, and before anyone who would ask again is told of it.
   */
  announce(): void;
  /** Ends the worker. What is waiting on it is failed. */
  dispose(): void;
}

interface Call {
  resolve(result: Extract<QueryReply, { kind: 'result' }>['result']): void;
  reject(error: Error): void;
}

/**
 * Starts the worker now, so its connection is open and its statements prepared before the first
 * question, and starts a fresh one on the next question after it dies.
 */
export function createQueryWorker(options: QueryWorkerOptions): QueryWorker {
  const { workerUrl, dbPath } = options;
  let worker: Worker | null = null;
  let nextId = 1;
  let disposed = false;
  const calls = new Map<number, Call>();
  /** The number of the newest search, shared with the worker so a running one can see it move. */
  const newestSearch = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  /** The announced revision, shared the same way. */
  const announced = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  let lastSearch: string | null = null;

  /** The number a `tree` or `rows` request goes with, raised first when its text is a new one. */
  function numberOf(search: string | null): number {
    if (search !== lastSearch) {
      lastSearch = search;
      Atomics.add(newestSearch, 0, 1);
    }
    return Atomics.load(newestSearch, 0);
  }

  /** Fails everything waiting and forgets `stopped`. A worker already retired does nothing. */
  function retire(stopped: Worker, reason: string): void {
    if (worker !== stopped) return;
    worker = null;
    void stopped.terminate();
    const waiting = [...calls.values()];
    calls.clear();
    for (const call of waiting) call.reject(new Error(reason));
  }

  function start(): Worker {
    const started = new Worker(workerUrl, {
      workerData: { dbPath, newestSearch: newestSearch.buffer, announced: announced.buffer },
    });
    started.on('message', (reply: QueryReply) => {
      const call = calls.get(reply.id);
      if (call === undefined) return;
      calls.delete(reply.id);
      if (reply.kind === 'result') call.resolve(reply.result);
      else call.reject(new Error(reply.reason));
    });
    started.on('error', (error) => retire(started, `the query worker failed: ${error.message}`));
    started.on('exit', () => retire(started, 'the query worker stopped'));
    worker = started;
    return started;
  }

  function ask<T>(build: (id: number) => QueryRequest): Promise<T> {
    if (disposed) return Promise.reject(new Error('the query worker was disposed'));
    const target = worker ?? start();
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      calls.set(id, { resolve: resolve as Call['resolve'], reject });
      target.postMessage(build(id));
    });
  }

  start();
  return {
    tree: (node: NodeRef | null, search: string | null) =>
      ask<readonly TreeNodeInfo[]>((id) => ({
        kind: 'tree',
        id,
        node,
        search,
        searchNumber: numberOf(search),
      })),
    rows: (query: RowsQuery) =>
      ask<RowsPage>((id) => ({ kind: 'rows', id, query, searchNumber: numberOf(query.search) })),
    subtunes: (sidHash: string) =>
      ask<readonly SubtuneRow[]>((id) => ({ kind: 'subtunes', id, sidHash })),
    announce(): void {
      Atomics.add(announced, 0, 1);
    },
    dispose(): void {
      disposed = true;
      if (worker !== null) retire(worker, 'the query worker was disposed');
    },
  };
}
