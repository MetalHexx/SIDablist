import { constants, setPriority } from 'node:os';
import {
  connectPeerOf,
  linkFromEmitterPort,
  type EmitterPortLike,
  type StorageInbound,
  type StorageOutbound,
} from '@live-sid/core';
import { createCollection } from './collection/collection.js';
import { createQueryWorker } from './collection/query-worker.js';
import { createRemovalWorker } from './collection/removal-worker.js';
import { serveCollection } from './collection/serve-collection.js';
import { createWriteTurns } from './collection/slices.js';
import { serveStorage } from './handler.js';
import { openProcessStore } from './seed.js';
import type { StoreLog } from './store.js';
import { createPlaybackPeer } from './tune-store/playback-peer.js';

/** A `MessagePortMain` also emits `close` when the other end goes away, which `Link` does not surface. */
interface ClosingPort extends EmitterPortLike {
  once(event: 'close', listener: () => void): unknown;
}

/** Electron's `process.parentPort`, structurally: the utility-process end of the channel to main. */
interface ParentPort {
  on(
    event: 'message',
    listener: (event: { readonly data: unknown; readonly ports: readonly ClosingPort[] }) => void,
  ): unknown;
}

const log: StoreLog = {
  warn: (message) => console.log(`[storage] ${message}`),
  error: (message) => console.log(`[storage] ${message}`),
};

const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort;
const dbPath = process.env['LIVE_SID_DB'];
if (!parentPort || !dbPath) {
  log.error("needs Electron's parentPort and LIVE_SID_DB; exiting");
  process.exit(1);
}

// Reading a collection keeps this process busy for minutes. Playback shares the machine and its
// frames are released on time to the millisecond, so whatever this process takes, it takes after them:
// with storage at normal priority a full read of HVSC made hundreds of frames late, below it a handful.
try {
  setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
} catch (error) {
  log.warn(`could not lower this process's priority: ${String(error)}`);
}

const store = openProcessStore({
  dbPath,
  mode: process.env['LIVE_SID_MODE'],
  seedPath: process.env['LIVE_SID_SEED'],
  log,
});
// A removal in one transaction runs on a thread of its own, `removal.worker.js` beside this file (the
// desktop bundle emits it as the entry `removal.worker`), and nothing else writes while it does.
const turns = createWriteTurns();
const removal = createRemovalWorker({
  workerUrl: new URL('./removal.worker.js', import.meta.url),
  dbPath,
});
const collection = createCollection(store.database, {
  log,
  turns,
  removeAtOnce: removal.remove,
});
collection.resume();
// The Browser's queries run on a thread of their own, on a read-only connection: with them on this
// one, a query waited behind whatever a read of the collection was doing, up to 50 ms and then its own.
// The file is `query.worker.js` beside this one; the desktop bundle emits it as the entry `query.worker`.
const queries = createQueryWorker({
  workerUrl: new URL('./query.worker.js', import.meta.url),
  dbPath,
});
// Subscribed before any link is served: listeners run in the order they subscribed, so the worker has
// the new revision before a page is sent `collection-changed` and asks again.
collection.onCollectionChanged(() => queries.announce());
const closeAll = (): void => {
  // The removal first, so that what waits for it can be written. One it had not committed left
  // nothing behind: the source is still marked removing, and the next start finishes it.
  removal.dispose();
  turns.flush();
  queries.dispose();
  collection.close();
  store.close();
};
process.on('exit', closeAll);
const servePlayback = createPlaybackPeer(collection);

parentPort.on('message', ({ data, ports }) => {
  const port = ports[0];
  const peer = connectPeerOf(data);
  if (peer === 'ui' && port) {
    const link = linkFromEmitterPort<StorageInbound, StorageOutbound>(port);
    serveStorage(store, link, turns);
    const stopServing = serveCollection(collection, link, queries);
    // A page that reloads leaves its port behind; stop broadcasting to it.
    port.once('close', stopServing);
  } else if (peer === 'playback' && port) {
    log.warn('linked to playback');
    servePlayback(port);
  } else if ((data as { kind?: unknown } | null)?.kind === 'connect') {
    log.error(`connect needs a port and a peer of ui or playback; got ${String(peer)}`);
  } else if ((data as { kind?: unknown } | null)?.kind === 'shutdown') {
    // Main sends this after the saves it cares about were answered, or it gave up waiting for them: a
    // save still held for a removal is written by `closeAll`.
    closeAll();
    process.exit(0);
  }
});
