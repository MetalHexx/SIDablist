import {
  handleScanRequest,
  indexTune,
  type AnalysisScanner,
  type ScanRequest,
  type ScanResult,
} from '@sidablist/analysis';
import { replayToFrame, type ReplayResult } from '@sidablist/core';
import { openTune, type OpenedTune } from '@sidablist/dj';
import type { AnalysisReply, AnalysisRequest } from '../analysis/protocol.js';

/** Scans on the calling thread, as `libs/dj`'s inline scanner does: `handleScanRequest` answers before it returns. */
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
 * A deck's session numbers come from the main thread's own counter and `indexTune`'s from the
 * worker's, so the two could meet and have a deck deepen the scan an index left held. The deck's
 * sessions are negated: the main thread counts up from 1.
 */
function deckScan(request: ScanRequest): ScanRequest {
  return { ...request, session: -request.session };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The reply to a job that answers with one value, computed here and now. */
function attempt(id: number, work: () => AnalysisReply): AnalysisReply {
  try {
    return work();
  } catch (error) {
    return { kind: 'work-failed', id, error: describe(error) };
  }
}

/**
 * Does one of the analysis worker's jobs on the calling thread and posts what it answers. It never
 * throws: a failure is a reply with the reason.
 */
export function handleWork(request: AnalysisRequest, post: (reply: AnalysisReply) => void): void {
  switch (request.kind) {
    case 'ping':
      post({ kind: 'pong', id: request.id });
      break;
    case 'index':
      indexTune(inThread, request.bytes, request.identity).then(
        (record) => post({ kind: 'indexed', id: request.id, record }),
        (error: unknown) => post({ kind: 'index-failed', id: request.id, error: describe(error) }),
      );
      break;
    case 'scan':
      handleScanRequest(deckScan(request.request), (message) => post({ kind: 'scan', message }));
      break;
    case 'open':
      post(
        attempt(request.id, () => {
          const tune: OpenedTune = openTune(request.bytes, request.subtune, request.about);
          return { kind: 'opened', id: request.id, tune };
        }),
      );
      break;
    case 'replay':
      post(
        attempt(request.id, () => {
          const { file, subtune, targetFrame, mutes, start } = request.request;
          const result: ReplayResult = replayToFrame(file, subtune, targetFrame, mutes, start);
          return { kind: 'replayed', id: request.id, result };
        }),
      );
      break;
  }
}
