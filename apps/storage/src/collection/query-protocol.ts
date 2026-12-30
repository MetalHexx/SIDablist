import type { DatabaseSync } from 'node:sqlite';
import type { NodeRef, RowsPage, RowsQuery, SubtuneRow, TreeNodeInfo } from '@live-sid/core';
import { createQueries, type Queries, type QueriesOptions } from '../index/queries.js';
import { SearchAbandoned } from '../search/searcher.js';

/** What the query worker is asked, one message per Browser question. */
export type QueryRequest =
  | {
      readonly kind: 'tree';
      readonly id: number;
      readonly node: NodeRef | null;
      readonly search: string | null;
      /** The number of the newest search when this was asked; see `createWorkerAnswers`. */
      readonly searchNumber: number;
    }
  | {
      readonly kind: 'rows';
      readonly id: number;
      readonly query: RowsQuery;
      readonly searchNumber: number;
    }
  | { readonly kind: 'subtunes'; readonly id: number; readonly sidHash: string };

/** The worker's answer to the request with the same `id`. */
export type QueryReply =
  | {
      readonly kind: 'result';
      readonly id: number;
      readonly result: readonly TreeNodeInfo[] | RowsPage | readonly SubtuneRow[];
    }
  | { readonly kind: 'failed'; readonly id: number; readonly reason: string };

/** `Queries`, answered later: the Browser's three questions asked of whoever holds the index. */
export interface AsyncQueries {
  tree(node: NodeRef | null, search: string | null): Promise<readonly TreeNodeInfo[]>;
  rows(query: RowsQuery): Promise<RowsPage>;
  subtunes(sidHash: string): Promise<readonly SubtuneRow[]>;
}

/** Answers one request from `queries`; a query that throws, such as one for a node that is not there, is `failed`. */
export function answerQuery(queries: Queries, request: QueryRequest): QueryReply {
  try {
    switch (request.kind) {
      case 'tree':
        return {
          kind: 'result',
          id: request.id,
          result: queries.tree(request.node, request.search),
        };
      case 'rows':
        return { kind: 'result', id: request.id, result: queries.rows(request.query) };
      case 'subtunes':
        return { kind: 'result', id: request.id, result: queries.subtunes(request.sidHash) };
    }
  } catch (error) {
    return {
      kind: 'failed',
      id: request.id,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * The query worker's side. `newestSearch[0]` is the number of the newest search, which the client
 * raises before it posts a request for a different one: a `tree` or `rows` request with an older
 * number is `failed` without being started, and a search already running is abandoned. Each of the
 * two is answered inside one read transaction on `db`, so its many statements see one state of the
 * collection however the writer commits meanwhile.
 *
 * `announced[0]` is the announced revision, which the client raises once a change is committed. A
 * search's result is worked out again only when its text or that revision moves, not at each commit:
 * until then its matches and counts may be older than the state a request is answered from.
 */
export function createWorkerAnswers(
  db: DatabaseSync,
  newestSearch: Int32Array,
  announced: Int32Array,
  options: QueriesOptions = {},
): (request: QueryRequest) => QueryReply {
  /** The number of the request being answered. */
  let running = 0;
  const replaced = (): boolean => Atomics.load(newestSearch, 0) !== running;
  const queries = createQueries(db, {
    ...options,
    resultState: () => Atomics.load(announced, 0),
    abandoned: () => replaced() || (options.abandoned?.() ?? false),
  });
  return (request) => {
    if (request.kind === 'subtunes') return answerQuery(queries, request);
    running = request.searchNumber;
    if (replaced()) {
      return { kind: 'failed', id: request.id, reason: new SearchAbandoned().message };
    }
    db.exec('BEGIN');
    try {
      return answerQuery(queries, request);
    } finally {
      // Some failures have rolled back already.
      if (db.isTransaction) db.exec('COMMIT');
    }
  };
}
