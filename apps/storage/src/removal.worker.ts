import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { removeAtOnce } from './collection/remove-at-once.js';
import type { RemovalReply } from './collection/removal-worker.js';
import { BUSY_TIMEOUT_MS, useLargeCache, type StoreLog } from './store.js';

/**
 * The removal worker's entry: a `worker_threads` file of its own, beside `process.js`, so that
 * `dist/` and the desktop bundle resolve it alike. It removes the source `workerData.source` in one
 * transaction on a connection of its own to the database `workerData.dbPath`, which storage's main
 * thread has already opened and migrated, and says how that went once the connection is closed.
 */

const port = parentPort;
const { dbPath, source } = (workerData ?? {}) as { dbPath?: unknown; source?: unknown };
if (port === null || typeof dbPath !== 'string' || typeof source !== 'string') {
  throw new Error('removal.worker runs as a worker thread started with a dbPath and a source');
}

const log: StoreLog = {
  warn: (message) => console.log(`[storage] ${message}`),
  error: (message) => console.log(`[storage] ${message}`),
};

const db = new DatabaseSync(dbPath, { timeout: BUSY_TIMEOUT_MS });
let reply: RemovalReply;
try {
  useLargeCache(db);
  removeAtOnce(db, source, log);
  reply = { kind: 'done' };
} catch (error) {
  reply = { kind: 'failed', reason: error instanceof Error ? error.message : String(error) };
} finally {
  db.close();
}
port.postMessage(reply);
