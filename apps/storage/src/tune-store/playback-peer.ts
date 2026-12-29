import {
  linkFromEmitterPort,
  type EmitterPortLike,
  type TuneStoreReply,
  type TuneStoreRequest,
} from '@live-sid/core';
import type { Collection } from '../collection/collection.js';
import { serveTuneStore } from './serve-tune-store.js';

/**
 * Serves the tune store to whichever playback process is connected. A new port replaces the one
 * before it: the previous link stops being served and is closed, as its process is gone.
 */
export function createPlaybackPeer(collection: Collection): (port: EmitterPortLike) => void {
  let previous: { stop(): void; close(): void } | null = null;
  return (port) => {
    previous?.stop();
    previous?.close();
    const link = linkFromEmitterPort<TuneStoreRequest, TuneStoreReply>(port);
    previous = { stop: serveTuneStore(collection, link), close: () => link.close() };
  };
}
