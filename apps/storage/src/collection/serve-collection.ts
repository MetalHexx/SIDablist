import type { Link, StorageInbound, StorageOutbound } from '@live-sid/core';
import type { Collection } from './collection.js';

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Answers `add-folder` and `remove-source` over `link`, sends `sources` on connect and whenever it
 * changes, and `collection-changed` as the collection reports it. Kinds it does not own are
 * ignored, so it sits beside `serveStorage` on the same link. Returns the function that stops
 * serving this link.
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
        default:
          return;
      }
    }),
  );
  send({ kind: 'sources', sources: collection.sources() });
  return stop;
}
