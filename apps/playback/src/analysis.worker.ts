import { parentPort } from 'node:worker_threads';
import type { AnalysisReply, AnalysisRequest } from './analysis/protocol.js';
import { handleWork } from './work/handle-work.js';

/**
 * The analysis worker's entry: a `worker_threads` file of its own, beside `process.js`, so that
 * `dist/` and the desktop bundle resolve it alike. It only passes messages to `handleWork`.
 */

const port = parentPort;
if (port === null)
  throw new Error('analysis.worker runs as a worker thread: there is no parent port');

const post = (reply: AnalysisReply): void => port.postMessage(reply);

port.on('message', (request: AnalysisRequest) => handleWork(request, post));
