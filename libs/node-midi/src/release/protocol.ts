/** What a release thread opens its output through. Plain data: it crosses `workerData`. */
export type WorkerBackend =
  { readonly kind: 'native' } | { readonly kind: 'fake'; readonly inUse: boolean };

/** `workerData` for one release thread. */
export interface ReleaseWorkerData {
  readonly memory: SharedArrayBuffer;
  readonly name: string;
  readonly backend: WorkerBackend;
  /** The port's thread's `performance.timeOrigin`. */
  readonly mainTimeOrigin: number;
  /** The caller's `TimeSource.now()` minus `performance.now()`, sampled together at open. */
  readonly timeOffsetMs: number;
}

/**
 * What a release thread posts to its port. It answers the open once, with `opened` or
 * `open-failed`; `output-failed` follows if the output fails while open, after which the thread
 * stops releasing.
 */
export type ReleaseWorkerMessage =
  | { readonly type: 'opened' }
  | {
      readonly type: 'open-failed';
      readonly reason: 'in-use' | 'failed';
      readonly message: string;
    }
  | { readonly type: 'output-failed'; readonly message: string };
