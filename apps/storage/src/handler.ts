import type { Link, StorageInbound, StorageOutbound, StoredPatch } from '@live-sid/core';
import { createWriteTurns, type WriteTurns } from './collection/slices.js';
import type { RawSnapshot, Store } from './store.js';

/** Each store's patches still waiting to be written, oldest first, whichever link sent them. */
const unwritten = new WeakMap<Store, Set<StoredPatch>>();

function unwrittenOf(store: Store): Set<StoredPatch> {
  let patches = unwritten.get(store);
  if (patches === undefined) unwritten.set(store, (patches = new Set()));
  return patches;
}

/** `snapshot` as it will load once `patch` is saved: what the patch holds replaces what was there. */
function withPatch(snapshot: RawSnapshot, patch: StoredPatch): RawSnapshot {
  try {
    // Through JSON, as it is written and read back; a key left undefined keeps what is stored.
    return { ...snapshot, ...(JSON.parse(JSON.stringify(patch)) as Partial<RawSnapshot>) };
  } catch {
    // `save` will refuse it whole.
    return snapshot;
  }
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Answers `load` and `save` from the app core over `link`. A `load` is answered as it arrives, with
 * the saves not yet written applied to what is stored. A `save` is answered `saved` once it is
 * written: as it arrives, or, while a removal has the database, when that ends, saves kept in their
 * order. `turns` is the process's, so that it knows. Unknown kinds are ignored. May be called once
 * per link; returns the function that stops serving this one.
 */
export function serveStorage(
  store: Store,
  link: Link<StorageInbound, StorageOutbound>,
  turns: WriteTurns = createWriteTurns(),
): () => void {
  const patches = unwrittenOf(store);
  return link.onMessage((message) => {
    if (typeof message !== 'object' || message === null) return;
    switch (message.kind) {
      case 'load':
        try {
          let snapshot = store.load();
          for (const patch of patches) snapshot = withPatch(snapshot, patch);
          link.send({ kind: 'loaded', id: message.id, snapshot });
        } catch (error) {
          link.send({ kind: 'failed', id: message.id, reason: reasonOf(error) });
        }
        return;
      case 'save':
        patches.add(message.patch);
        void turns.write(() => {
          patches.delete(message.patch);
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
