import type {
  ScanMessage,
  ScanRequest,
  TuneIndexIdentity,
  TuneIndexRecord,
} from '@sidablist/analysis';
import type { ReplayRequest, ReplayResult } from '@sidablist/core';
import type { OpenTuneAbout, OpenedTune } from '@sidablist/dj';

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
  | { readonly kind: 'scan'; readonly request: ScanRequest }
  /** Makes a tune ready for a deck with the DJ library's `openTune`. */
  | {
      readonly kind: 'open';
      readonly id: number;
      readonly bytes: Uint8Array;
      readonly subtune: number;
      readonly about: OpenTuneAbout;
    }
  /** Core's `replayToFrame`. */
  | { readonly kind: 'replay'; readonly id: number; readonly request: Omit<ReplayRequest, 'id'> };

/** What the analysis worker answers. */
export type AnalysisReply =
  | { readonly kind: 'pong'; readonly id: number }
  | { readonly kind: 'indexed'; readonly id: number; readonly record: TuneIndexRecord }
  | { readonly kind: 'index-failed'; readonly id: number; readonly error: string }
  | { readonly kind: 'scan'; readonly message: ScanMessage }
  | { readonly kind: 'opened'; readonly id: number; readonly tune: OpenedTune }
  | { readonly kind: 'replayed'; readonly id: number; readonly result: ReplayResult }
  /** An `open` or a `replay` that failed. */
  | { readonly kind: 'work-failed'; readonly id: number; readonly error: string };
