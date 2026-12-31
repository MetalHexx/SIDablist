import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { createWorkerAnswers, type QueryRequest } from './collection/query-protocol.js';
import { useLargeCache } from './store.js';

/**
 * The query worker's entry: a `worker_threads` file of its own, beside `process.js`, so that `dist/`
 * and the desktop bundle resolve it alike. It holds a read-only connection of its own to the
 * database `workerData.dbPath`, which storage's main thread has already opened and migrated, and
 * answers the Browser's `tree`, `rows` and `subtunes` there. WAL lets it read beside the one writer,
 * so a query never waits for the thread that is reading a collection. `workerData.newestSearch` and
 * `workerData.announced` are the buffers the client numbers the searches and the announced changes
 * in; see `createWorkerAnswers`.
 */

const port = parentPort;
const { dbPath, newestSearch, announced } = (workerData ?? {}) as {
  dbPath?: unknown;
  newestSearch?: unknown;
  announced?: unknown;
};
if (
  port === null ||
  typeof dbPath !== 'string' ||
  !(newestSearch instanceof SharedArrayBuffer) ||
  !(announced instanceof SharedArrayBuffer)
) {
  throw new Error(
    'query.worker runs as a worker thread started with a dbPath, newestSearch and announced',
  );
}

const db = new DatabaseSync(dbPath, { readOnly: true });
// A deep page probes the member index tens of thousands of times here too.
useLargeCache(db);
const answer = createWorkerAnswers(db, new Int32Array(newestSearch), new Int32Array(announced));

port.on('message', (request: QueryRequest) => port.postMessage(answer(request)));
