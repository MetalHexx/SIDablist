import type { Link, StorageInbound, StorageOutbound } from '@live-sid/core';
import type { Collection } from './collection.js';

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Answers `add-folder`, `remove-source`, `tree`, `rows` and `subtunes` over `link` (a query that
 * throws, such as one for a node that is not there, is answered `failed`), sends `sources` on
 * connect and whenever it changes, and `collection-changed` as the collection reports it. Kinds it
 * does not own are ignored, so it sits beside `serveStorage` on the same link. Returns the function
 * that stops serving this link.
 */
export function serveCollection(
  collection: Collection,
  link: Link<StorageInbound, StorageOutbound>,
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

  /** Answers a query now: its result, or `failed` with the reason it threw. */
  const answer = (id: number, query: () => StorageOutbound): void => {
    try {
      send(query());
    } catch (error) {
      send({ kind: 'failed', id, reason: reasonOf(error) });
    }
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
          answer(message.id, () => ({
            kind: 'tree-result',
            id: message.id,
            nodes: collection.tree(message.node),
          }));
          return;
        case 'rows':
          answer(message.id, () => ({
            kind: 'rows-result',
            id: message.id,
            page: collection.rows(message.query),
          }));
          return;
        case 'subtunes':
          answer(message.id, () => ({
            kind: 'subtunes-result',
            id: message.id,
            subtunes: collection.subtunes(message.sidHash),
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
