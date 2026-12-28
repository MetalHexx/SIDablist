import type {
  ScanMessage,
  ScanRequest,
  TuneIndexIdentity,
  TuneIndexRecord,
} from '@sidablist/analysis';

/** What playback asks the analysis worker. Plain data: it crosses `postMessage`. */
export type AnalysisRequest =
  | { readonly kind: 'ping'; readonly id: number }
  /** Runs the whole `indexTune` in the worker, scans and detectors both. */
  | {
      readonly kind: 'index';
      readonly id: number;
      readonly bytes: Uint8Array;
      readonly identity: TuneIndexIdentity;
    }
  /** One rung for a deck's `AnalysisScanner`; answered by `scan` replies carrying `request.id`. */
  | { readonly kind: 'scan'; readonly request: ScanRequest };

/** What the analysis worker answers. */
export type AnalysisReply =
  | { readonly kind: 'pong'; readonly id: number }
  | { readonly kind: 'indexed'; readonly id: number; readonly record: TuneIndexRecord }
  | { readonly kind: 'index-failed'; readonly id: number; readonly error: string }
  | { readonly kind: 'scan'; readonly message: ScanMessage };
