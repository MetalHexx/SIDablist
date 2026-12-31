import type { Link, TuneStoreReply, TuneStoreRequest } from '@live-sid/core';
import type { Collection } from '../collection/collection.js';

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Serves the library's `TuneStore` to the playback process over `link`: `get-bytes` reads a tune
 * from whichever place holds it (`null` when none does), `get-index` and `put-index` read and write
 * its scan records. A request that throws, or is not one, is answered `failed`; the server never
 * throws. While a removal has the database, `put-index` is answered `stored` as soon as the
 * collection has the record, which playback waits for before it starts a tune never scanned; it is
 * written when the removal ends. Returns the function that stops serving this link.
 */
export function serveTuneStore(
  collection: Collection,
  link: Link<TuneStoreRequest, TuneStoreReply>,
): () => void {
  let serving = true;
  const send = (reply: TuneStoreReply): void => {
    if (!serving) return;
    try {
      link.send(reply);
    } catch {
      serving = false;
    }
  };

  const answer = async (request: TuneStoreRequest): Promise<void> => {
    switch (request.kind) {
      case 'get-bytes':
        send({
          kind: 'bytes',
          id: request.id,
          bytes: await collection.readTune(request.sidHash),
        });
        return;
      case 'get-index':
        send({
          kind: 'index',
          id: request.id,
          record: collection.getScanRecord(request.sidHash, request.subtune),
        });
        return;
      case 'put-index':
        collection.putScanRecord(request.record);
        send({ kind: 'stored', id: request.id });
        return;
      default:
        throw new Error(`unknown request ${String((request as { kind?: unknown }).kind)}`);
    }
  };

  const unsubscribe = link.onMessage((request) => {
    const id = (request as { id?: unknown } | null)?.id;
    if (typeof request !== 'object' || request === null || typeof id !== 'number') return;
    answer(request).catch((error: unknown) =>
      send({ kind: 'failed', id, reason: reasonOf(error) }),
    );
  });
  return () => {
    serving = false;
    unsubscribe();
  };
}
