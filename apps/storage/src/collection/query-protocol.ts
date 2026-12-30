import type { NodeRef, RowsPage, RowsQuery, SubtuneRow, TreeNodeInfo } from '@live-sid/core';
import type { Queries } from '../index/queries.js';

/** What the query worker is asked, one message per Browser question. */
export type QueryRequest =
  | {
      readonly kind: 'tree';
      readonly id: number;
      readonly node: NodeRef | null;
      readonly search: string | null;
    }
  | { readonly kind: 'rows'; readonly id: number; readonly query: RowsQuery }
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
