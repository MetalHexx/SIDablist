import type { EmitterPortLike } from '@live-sid/core';

/** The port to the storage process: only the latest, since a new one means storage was forked again. */
export interface StorageLink {
  /** Keeps `port` as the current link and closes the one it replaces. */
  replace(port: EmitterPortLike): void;
  current(): EmitterPortLike | null;
}

export function createStorageLink(): StorageLink {
  let latest: EmitterPortLike | null = null;
  return {
    replace(port) {
      latest?.close();
      latest = port;
    },
    current: () => latest,
  };
}
