import { Worker } from 'node:worker_threads';
import type {
  AnalysisScanner,
  ScanRequest,
  ScanResult,
  TuneIndexIdentity,
  TuneIndexRecord,
} from '@sidablist/analysis';
import type { TuneIndexer } from '@sidablist/tunes';
import type { AnalysisReply, AnalysisRequest } from './protocol.js';

/** How long `ping` waits for the worker before it says the worker is not there. */
export const PING_TIMEOUT_MS = 5000;

export interface WorkerAnalysisOptions {
  /** The built `analysis.worker.js`. The caller's module resolves it: `new URL('./analysis.worker.js', import.meta.url)`. */
  readonly workerUrl: URL;
}

/** One `worker_threads` worker, started on first use, serving indexing and a deck's scans. */
export interface WorkerAnalysis {
  /** Runs the whole `indexTune` in the worker; rejects when it fails or the worker stops. */
  readonly indexer: TuneIndexer;
  /** A deck's scanner: one rung per request, answered in the worker. A worker that stops answers `failed`. */
  readonly scanner: AnalysisScanner;
  /** True when the worker started and answered within `timeoutMs`. */
  ping(timeoutMs?: number): Promise<boolean>;
  /** Ends the worker. What is waiting on it is failed. */
  dispose(): void;
}

interface Call {
  resolve(reply: AnalysisReply): void;
  reject(error: Error): void;
}

interface PendingScan {
  readonly resolve: (result: ScanResult) => void;
  readonly onProgress: ((frame: number) => void) | undefined;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createWorkerAnalysis(options: WorkerAnalysisOptions): WorkerAnalysis {
  let worker: Worker | null = null;
  let nextId = 1;
  let disposed = false;
  /** Pings and index runs, by their own ids. */
  const calls = new Map<number, Call>();
  /** Scans, by the request id the analysis library gave them. */
  const scans = new Map<number, PendingScan>();

  /**
   * Fails everything waiting and drops `stopped`, so the next request starts a fresh worker. A
   * worker already retired does nothing: its `exit` follows its `error`, by which time the
   * requests waiting belong to the worker that replaced it.
   */
  function retire(stopped: Worker, reason: string): void {
    if (worker !== stopped) return;
    worker = null;
    void stopped.terminate();
    const waiting = [...calls.values()];
    calls.clear();
    for (const call of waiting) call.reject(new Error(reason));
    const scanning = [...scans.entries()];
    scans.clear();
    for (const [id, scan] of scanning) scan.resolve({ id, kind: 'failed', error: reason });
  }

  function onReply(reply: AnalysisReply): void {
    if (reply.kind === 'scan') {
      const { message } = reply;
      const scan = scans.get(message.id);
      if (scan === undefined) return;
      if (message.kind === 'progress') {
        scan.onProgress?.(message.frame);
        return;
      }
      scans.delete(message.id);
      scan.resolve(message);
      return;
    }
    const call = calls.get(reply.id);
    if (call === undefined) return;
    calls.delete(reply.id);
    call.resolve(reply);
  }

  function ensureWorker(): Worker {
    if (disposed) throw new Error('the analysis worker was disposed');
    if (worker !== null) return worker;
    const started = new Worker(options.workerUrl);
    started.on('message', onReply);
    started.on('error', (error) =>
      retire(started, `the analysis worker failed: ${describe(error)}`),
    );
    started.on('exit', () => retire(started, 'the analysis worker stopped'));
    worker = started;
    return started;
  }

  function call(request: AnalysisRequest & { readonly id: number }): Promise<AnalysisReply> {
    return new Promise<AnalysisReply>((resolve, reject) => {
      try {
        const target = ensureWorker();
        calls.set(request.id, { resolve, reject });
        target.postMessage(request);
      } catch (error) {
        calls.delete(request.id);
        reject(error instanceof Error ? error : new Error(describe(error)));
      }
    });
  }

  const indexer: TuneIndexer = {
    async index(bytes: Uint8Array, identity: TuneIndexIdentity): Promise<TuneIndexRecord> {
      const reply = await call({ kind: 'index', id: nextId++, bytes, identity });
      if (reply.kind === 'indexed') return reply.record;
      throw new Error(
        reply.kind === 'index-failed' ? reply.error : `unexpected reply ${reply.kind}`,
      );
    },
  };

  const scanner: AnalysisScanner = {
    scan(request: ScanRequest, onProgress?: (frame: number) => void): Promise<ScanResult> {
      return new Promise<ScanResult>((resolve) => {
        try {
          const target = ensureWorker();
          scans.set(request.id, { resolve, onProgress });
          target.postMessage({ kind: 'scan', request } satisfies AnalysisRequest);
        } catch (error) {
          scans.delete(request.id);
          resolve({ id: request.id, kind: 'failed', error: describe(error) });
        }
      });
    },
    dispose(): void {
      // The worker is shared with indexing and belongs to `WorkerAnalysis.dispose`.
    },
  };

  return {
    indexer,
    scanner,

    async ping(timeoutMs = PING_TIMEOUT_MS): Promise<boolean> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      });
      try {
        const answered = call({ kind: 'ping', id: nextId++ }).then(
          (reply) => reply.kind === 'pong',
          () => false,
        );
        return await Promise.race([answered, timeout]);
      } finally {
        clearTimeout(timer);
      }
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      const stopped = worker;
      if (stopped !== null) retire(stopped, 'the analysis worker was disposed');
    },
  };
}
