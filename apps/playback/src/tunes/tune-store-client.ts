import type { Link, TuneStoreReply, TuneStoreRequest } from '@live-sid/core';
import type { TuneIndexRecord } from '@sidablist/analysis';
import type { TuneStore } from '@sidablist/tunes';

/** How long a request waits for storage's reply. */
export const TUNE_STORE_TIMEOUT_MS = 10_000;

/** The library's `TuneStore` over the link to storage, which may be replaced while requests wait. */
export interface TuneStoreClient extends TuneStore {
  /**
   * Serves requests over `link` from now on. What waits on the previous link is rejected: its
   * replies are never coming.
   */
  connect(link: Link<TuneStoreReply, TuneStoreRequest>): void;
}

interface Pending {
  reply(reply: TuneStoreReply): void;
  abort(error: Error): void;
}

export function createTuneStoreClient(): TuneStoreClient {
  let link: Link<TuneStoreReply, TuneStoreRequest> | null = null;
  let unsubscribe: (() => void) | null = null;
  let nextId = 1;
  const pending = new Map<number, Pending>();

  function abortAll(reason: string): void {
    for (const entry of [...pending.values()]) entry.abort(new Error(reason));
  }

  /** Sends a request and settles with what `read` takes from its reply; `undefined` is a reply of the wrong kind. */
  function request<T>(
    message: (id: number) => TuneStoreRequest,
    read: (reply: TuneStoreReply) => T | undefined,
  ): Promise<T> {
    const current = link;
    if (current === null) return Promise.reject(new Error('storage is not connected'));
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      const finish = (): void => {
        clearTimeout(timer);
        pending.delete(id);
      };
      const timer = setTimeout(() => {
        finish();
        reject(new Error('storage did not answer'));
      }, TUNE_STORE_TIMEOUT_MS);
      pending.set(id, {
        reply(reply) {
          finish();
          if (reply.kind === 'failed') {
            reject(new Error(reply.reason));
            return;
          }
          const value = read(reply);
          if (value === undefined) reject(new Error(`unexpected storage reply: ${reply.kind}`));
          else resolve(value);
        },
        abort(error) {
          finish();
          reject(error);
        },
      });
      try {
        current.send(message(id));
      } catch (error) {
        finish();
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  function onReply(reply: TuneStoreReply): void {
    if (typeof reply !== 'object' || reply === null || typeof reply.id !== 'number') return;
    pending.get(reply.id)?.reply(reply);
  }

  return {
    connect(next) {
      unsubscribe?.();
      abortAll('the storage link was replaced');
      link = next;
      unsubscribe = next.onMessage(onReply);
    },

    getBytes: (sidHash) =>
      request(
        (id) => ({ kind: 'get-bytes', id, sidHash }),
        (reply) => (reply.kind === 'bytes' ? reply.bytes : undefined),
      ),

    putBytes: () =>
      Promise.reject(new Error('putBytes is not served: a tune comes from its source')),

    getIndex: (sidHash, subtune) =>
      request<TuneIndexRecord | null>(
        (id) => ({ kind: 'get-index', id, sidHash, subtune }),
        (reply) => (reply.kind === 'index' ? reply.record : undefined),
      ),

    putIndex: (record) =>
      request(
        (id) => ({ kind: 'put-index', id, record }),
        (reply) => (reply.kind === 'stored' ? true : undefined),
      ).then(() => undefined),
  };
}
