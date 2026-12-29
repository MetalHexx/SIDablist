import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { answerQuery, type QueryRequest } from './collection/query-protocol.js';
import { createQueries } from './index/queries.js';

/**
 * The query worker's entry: a `worker_threads` file of its own, beside `process.js`, so that `dist/`
 * and the desktop bundle resolve it alike. It holds a read-only connection of its own to the
 * database `workerData.dbPath`, which storage's main thread has already opened and migrated, and
 * answers the Browser's `tree`, `rows` and `subtunes` there. WAL lets it read beside the one writer,
 * so a query never waits for the thread that is reading a collection.
 */

const port = parentPort;
const dbPath = (workerData as { dbPath?: unknown } | null)?.dbPath;
if (port === null || typeof dbPath !== 'string') {
  throw new Error('query.worker runs as a worker thread started with a dbPath');
}

const db = new DatabaseSync(dbPath, { readOnly: true });
// The same cache and map as the writer's connection: a deep page probes the member index tens of
// thousands of times (see `openAndMigrate`).
db.exec('PRAGMA cache_size = -65536');
db.exec('PRAGMA mmap_size = 1073741824');
const queries = createQueries(db);

port.on('message', (request: QueryRequest) => port.postMessage(answerQuery(queries, request)));
