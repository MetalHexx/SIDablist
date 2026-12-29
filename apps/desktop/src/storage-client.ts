import {
  normalizeSnapshot,
  type Link,
  type StorageInbound,
  type StorageOutbound,
  type StoredPatch,
  type StoredSnapshot,
} from '@live-sid/core';

export interface LoadResult {
  readonly snapshot: StoredSnapshot;
  /** False when storage did not answer in time or said it failed: the snapshot is the defaults. */
  readonly loaded: boolean;
}

export interface StorageClient {
  /** Opens a fresh link and drops the old one. Called at startup and after every storage fork. */
  connect(): void;
  load(timeoutMs: number): Promise<LoadResult>;
  /** Resolves true once storage answers this save, false if it fails or does not answer in time. */
  save(patch: StoredPatch, timeoutMs: number): Promise<boolean>;
  close(): void;
}

/**
 * Main's own link to storage, for the first load and the window bounds. It is the only thing main
 * says to storage for itself: the renderer talks to storage over its own port.
 */
export function createStorageClient(options: {
  readonly open: () => Link<StorageOutbound, StorageInbound> | null;
  readonly log: (message: string) => void;
}): StorageClient {
  let link: Link<StorageOutbound, StorageInbound> | null = null;
  let stopListening: (() => void) | null = null;
  let nextId = 1;
  const waiting = new Map<number, (answer: StorageOutbound | null) => void>();

  function drop(): void {
    stopListening?.();
    stopListening = null;
    link?.close();
    link = null;
    for (const settle of [...waiting.values()]) settle(null);
  }

  function ask(
    message: (id: number) => StorageInbound,
    timeoutMs: number,
  ): Promise<StorageOutbound | null> {
    const current = link;
    if (current === null) return Promise.resolve(null);
    const id = nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle(null), timeoutMs);
      function settle(answer: StorageOutbound | null): void {
        clearTimeout(timer);
        waiting.delete(id);
        resolve(answer);
      }
      waiting.set(id, settle);
      current.send(message(id));
    });
  }

  return {
    connect() {
      drop();
      link = options.open();
      stopListening =
        link?.onMessage((message) => {
          if (typeof message !== 'object' || message === null || !('id' in message)) return;
          waiting.get(message.id)?.(message);
        }) ?? null;
    },
    async load(timeoutMs) {
      const answer = await ask((id) => ({ kind: 'load', id }), timeoutMs);
      if (answer?.kind === 'loaded') {
        return { snapshot: normalizeSnapshot(answer.snapshot), loaded: true };
      }
      options.log(
        answer?.kind === 'failed'
          ? `storage could not load: ${answer.reason}`
          : 'storage did not answer the load: using defaults',
      );
      return { snapshot: normalizeSnapshot(undefined), loaded: false };
    },
    async save(patch, timeoutMs) {
      const answer = await ask((id) => ({ kind: 'save', id, patch }), timeoutMs);
      if (answer?.kind === 'saved') return true;
      options.log(
        answer?.kind === 'failed'
          ? `storage could not save: ${answer.reason}`
          : 'storage did not answer the save',
      );
      return false;
    },
    close: drop,
  };
}
