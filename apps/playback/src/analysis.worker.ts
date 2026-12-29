import { parentPort } from 'node:worker_threads';
import {
  handleScanRequest,
  indexTune,
  type AnalysisScanner,
  type ScanRequest,
  type ScanResult,
} from '@sidablist/analysis';
import type { AnalysisReply, AnalysisRequest } from './analysis/protocol.js';

/**
 * The analysis worker's entry: a `worker_threads` file of its own, beside `process.js`, so that
 * `dist/` and the desktop bundle resolve it alike. One thread serves the library's indexing and a
 * deck's scans, so neither runs the detectors or the emulation on playback's thread.
 */

const port = parentPort;
if (port === null)
  throw new Error('analysis.worker runs as a worker thread: there is no parent port');

const post = (reply: AnalysisReply): void => port.postMessage(reply);

/** Scans on this thread, as `libs/dj`'s inline scanner does: `handleScanRequest` answers before it returns. */
const inThread: AnalysisScanner = {
  scan(request: ScanRequest, onProgress?: (frame: number) => void): Promise<ScanResult> {
    return new Promise<ScanResult>((resolve) => {
      handleScanRequest(request, (message) => {
        if (message.kind === 'progress') onProgress?.(message.frame);
        else resolve(message);
      });
    });
  },
  dispose(): void {
    // nothing is held open
  },
};

/**
 * A deck's session numbers come from the main thread's own counter and `indexTune`'s from this
 * thread's, so the two could meet and have a deck deepen the scan an index left held. The deck's
 * sessions are negated: the main thread counts up from 1.
 */
function deckScan(request: ScanRequest): ScanRequest {
  return { ...request, session: -request.session };
}

port.on('message', (message: AnalysisRequest) => {
  switch (message.kind) {
    case 'ping':
      post({ kind: 'pong', id: message.id });
      break;
    case 'index':
      indexTune(inThread, message.bytes, message.identity).then(
        (record) => post({ kind: 'indexed', id: message.id, record }),
        (error: unknown) =>
          post({
            kind: 'index-failed',
            id: message.id,
            error: error instanceof Error ? error.message : String(error),
          }),
      );
      break;
    case 'scan':
      handleScanRequest(deckScan(message.request), (scanMessage) =>
        post({ kind: 'scan', message: scanMessage }),
      );
      break;
  }
});
