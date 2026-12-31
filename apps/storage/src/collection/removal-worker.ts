import { Worker } from 'node:worker_threads';
import type { SourceId } from '@live-sid/core';

export interface RemovalWorkerOptions {
  /** The built `removal.worker.js`. The caller's module resolves it: `new URL('./removal.worker.js', import.meta.url)`. */
  readonly workerUrl: URL;
  /** The database file, already opened and migrated by the caller. */
  readonly dbPath: string;
}

/** What the thread says once, after it has closed its connection. */
export type RemovalReply =
  { readonly kind: 'done' } | { readonly kind: 'failed'; readonly reason: string };

/** `removeAtOnce` on a worker thread, on a connection of its own. */
export interface RemovalWorker {
  /** Starts a thread for this removal and ends it after. Rejects when it fails or is disposed. */
  remove(source: SourceId): Promise<void>;
  /** Ends what is running, failing it, and refuses what comes after. */
  dispose(): void;
}

export function createRemovalWorker(options: RemovalWorkerOptions): RemovalWorker {
  const { workerUrl, dbPath } = options;
  const running = new Map<Worker, (failure: string) => void>();
  let disposed = false;

  return {
    remove(source) {
      if (disposed) return Promise.reject(new Error('the removal worker was disposed'));
      return new Promise((resolve, reject) => {
        const worker = new Worker(workerUrl, { workerData: { dbPath, source } });
        /** Settles once; whatever the thread does afterwards is ignored. */
        const finish = (failure?: string): void => {
          if (!running.delete(worker)) return;
          void worker.terminate();
          if (failure === undefined) resolve();
          else reject(new Error(failure));
        };
        running.set(worker, finish);
        worker.on('message', (reply: RemovalReply) =>
          finish(reply.kind === 'done' ? undefined : reply.reason),
        );
        worker.on('error', (error) => finish(`the removal worker failed: ${error.message}`));
        worker.on('exit', () => finish('the removal worker stopped'));
      });
    },

    dispose() {
      disposed = true;
      for (const finish of [...running.values()]) finish('the removal worker was disposed');
    },
  };
}
