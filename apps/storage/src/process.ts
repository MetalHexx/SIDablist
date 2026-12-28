import {
  linkFromEmitterPort,
  type EmitterPortLike,
  type StorageInbound,
  type StorageOutbound,
} from '@live-sid/core';
import { createCollection } from './collection/collection.js';
import { serveCollection } from './collection/serve-collection.js';
import { serveStorage } from './handler.js';
import { openProcessStore } from './seed.js';
import type { StoreLog } from './store.js';

/** Electron's `process.parentPort`, structurally: the utility-process end of the channel to main. */
interface ParentPort {
  on(
    event: 'message',
    listener: (event: {
      readonly data: unknown;
      readonly ports: readonly EmitterPortLike[];
    }) => void,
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

const store = openProcessStore({
  dbPath,
  mode: process.env['LIVE_SID_MODE'],
  seedPath: process.env['LIVE_SID_SEED'],
  log,
});
const collection = createCollection(store.database, { log });
collection.resume();
const closeAll = (): void => {
  collection.close();
  store.close();
};
process.on('exit', closeAll);

parentPort.on('message', ({ data, ports }) => {
  const kind = (data as { kind?: unknown } | null)?.kind;
  if (kind === 'connect' && ports[0]) {
    const link = linkFromEmitterPort<StorageInbound, StorageOutbound>(ports[0]);
    serveStorage(store, link);
    serveCollection(collection, link);
  } else if (kind === 'shutdown') {
    // Main sends this only after the saves it cares about were answered, so nothing is in flight.
    closeAll();
    process.exit(0);
  }
});
