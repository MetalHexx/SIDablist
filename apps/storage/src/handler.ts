import type { Link, StorageInbound, StorageOutbound } from '@live-sid/core';
import { createWriteTurns, type WriteTurns } from './collection/slices.js';
import type { Store } from './store.js';

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Answers `load` and `save` from the app core over `link`. A `load` is answered as it arrives. A
 * `save` is answered `saved` once it is written: as it arrives, or, while a removal has the
 * database, when that ends, saves kept in their order. `turns` is the process's, so that it knows.
 * Unknown kinds are ignored. May be called once per link; returns the function that stops serving
 * this one.
 */
export function serveStorage(
  store: Store,
  link: Link<StorageInbound, StorageOutbound>,
  turns: WriteTurns = createWriteTurns(),
): () => void {
  return link.onMessage((message) => {
    if (typeof message !== 'object' || message === null) return;
    switch (message.kind) {
      case 'load':
        try {
          link.send({ kind: 'loaded', id: message.id, snapshot: store.load() });
        } catch (error) {
          link.send({ kind: 'failed', id: message.id, reason: reasonOf(error) });
        }
        return;
      case 'save':
        void turns.write(() => {
          try {
            store.save(message.patch);
            link.send({ kind: 'saved', id: message.id });
          } catch (error) {
            link.send({ kind: 'failed', id: message.id, reason: reasonOf(error) });
          }
        });
        return;
      default:
        return;
    }
  });
}
