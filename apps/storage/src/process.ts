import {
  linkFromEmitterPort,
  type EmitterPortLike,
  type StorageInbound,
  type StorageOutbound,
} from '@live-sid/core';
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
process.on('exit', () => store.close());

parentPort.on('message', ({ data, ports }) => {
  const kind = (data as { kind?: unknown } | null)?.kind;
  if (kind === 'connect' && ports[0]) {
    serveStorage(store, linkFromEmitterPort<StorageInbound, StorageOutbound>(ports[0]));
  } else if (kind === 'shutdown') {
    // Main sends this only after the saves it cares about were answered, so nothing is in flight.
    store.close();
    process.exit(0);
  }
});
