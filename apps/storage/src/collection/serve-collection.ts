import type { Link, StorageInbound, StorageOutbound } from '@live-sid/core';
import type { Collection } from './collection.js';
import type { AsyncQueries } from './query-protocol.js';

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The collection's own synchronous queries, as `AsyncQueries`. A query that throws becomes a rejection. */
const inThread = (collection: Collection): AsyncQueries => ({
  tree: async (node, search) => collection.tree(node, search),
  rows: async (query) => collection.rows(query),
  subtunes: async (sidHash) => collection.subtunes(sidHash),
});

/**
 * Answers `add-folder`, `remove-source`, `tree`, `rows`, `subtunes` and `tune-bytes` over `link` (a
 * query that throws, such as one for a node that is not there, is answered `failed`), sends `sources` on
 * connect and whenever it changes, and `collection-changed` as the collection reports it. Kinds it
 * does not own are ignored, so it sits beside `serveStorage` on the same link. `queries` answers
 * `tree`, `rows` and `subtunes`: by default the collection itself, on this thread; storage's process
 * passes a worker's so a query never waits behind the thread that reads a collection. `tune-bytes`
 * is always the collection's: a worker reads the database, not the files. Returns the function that
 * stops serving this link.
 */
export function serveCollection(
  collection: Collection,
  link: Link<StorageInbound, StorageOutbound>,
  queries: AsyncQueries = inThread(collection),
): () => void {
  const unsubscribers: (() => void)[] = [];
  const stop = (): void => {
    for (const unsubscribe of unsubscribers.splice(0)) unsubscribe();
  };
  // A port that has gone away stops being served rather than failing the broadcast.
  const send = (message: StorageOutbound): void => {
    try {
      link.send(message);
    } catch {
      stop();
    }
  };

  /** Sends the query's result when it is in, or `failed` with the reason it threw or was rejected. */
  const answer = (id: number, query: () => Promise<StorageOutbound>): void => {
    void query().then(send, (error: unknown) =>
      send({ kind: 'failed', id, reason: reasonOf(error) }),
    );
  };

  unsubscribers.push(
    collection.onSourcesChanged((sources) => send({ kind: 'sources', sources })),
    collection.onCollectionChanged((revision) => send({ kind: 'collection-changed', revision })),
    link.onMessage((message) => {
      if (typeof message !== 'object' || message === null) return;
      switch (message.kind) {
        case 'add-folder':
          collection.addFolder(message.path).then(
            (source) => send({ kind: 'source-added', id: message.id, source }),
            (error: unknown) => send({ kind: 'failed', id: message.id, reason: reasonOf(error) }),
          );
          return;
        case 'remove-source':
          collection.removeSource(message.source).then(
            () => send({ kind: 'source-removed', id: message.id }),
            (error: unknown) => send({ kind: 'failed', id: message.id, reason: reasonOf(error) }),
          );
          return;
        case 'tree':
          answer(message.id, async () => ({
            kind: 'tree-result',
            id: message.id,
            nodes: await queries.tree(message.node, message.search),
          }));
          return;
        case 'rows':
          answer(message.id, async () => ({
            kind: 'rows-result',
            id: message.id,
            page: await queries.rows(message.query),
          }));
          return;
        case 'subtunes':
          answer(message.id, async () => ({
            kind: 'subtunes-result',
            id: message.id,
            subtunes: await queries.subtunes(message.sidHash),
          }));
          return;
        case 'tune-bytes':
          answer(message.id, async () => ({
            kind: 'tune-bytes-result',
            id: message.id,
            bytes: await collection.readTune(message.sidHash),
          }));
          return;
        default:
          return;
      }
    }),
  );
  send({ kind: 'sources', sources: collection.sources() });
  return stop;
}
