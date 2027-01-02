import type {
  NodeRef,
  RowsPage,
  RowsQuery,
  SourceId,
  SourceInfo,
  SubtuneRow,
  TreeNodeInfo,
} from '../collection/types.js';
import type { TuneIndexRecord } from '@sidablist/analysis';
import type { DeviceTypeInfo } from '../devices/device-type.js';
import type { EngineInbound, EngineOutbound } from '../engine/types.js';
import type {
  Device,
  DeviceId,
  DeviceState,
  Layout,
  Settings,
  WindowState,
} from '../model/types.js';

export const TEST_STEPS = ['Voice 1', 'Voice 2', 'Voice 3', 'Filter'] as const;

export interface TimingSnapshot {
  readonly jitterMs: number;
  readonly worstGapMs: number;
  readonly lateFrames: number;
  readonly driftMs: number;
  readonly released: number;
  /** Launches that had a line to make, on every deck, since the last reset. */
  readonly launches: number;
  /** How far the worst of them landed from its line: its first beat, or its start when it has none. */
  readonly worstLaunchMs: number;
  /** The same, in frames of its own tune. */
  readonly worstLaunchFrames: number;
  /** Processor cores the playback process kept busy since the last report. */
  readonly cores: number;
}

export interface DeviceStateEntry {
  readonly device: DeviceId;
  readonly state: DeviceState;
}

export type PlaybackInbound =
  /** The switched-on devices only. */
  | { readonly kind: 'devices'; readonly devices: readonly Device[] }
  | { readonly kind: 'test'; readonly device: DeviceId; readonly on: boolean }
  | { readonly kind: 'inject-late-frame' }
  | EngineInbound
  /** Starts the timing figures again: for the measuring tools. */
  | { readonly kind: 'reset-timing' };

export type PlaybackOutbound =
  | { readonly kind: 'device-types'; readonly types: readonly DeviceTypeInfo[] }
  | {
      readonly kind: 'outputs';
      readonly outputs: readonly string[];
      readonly states: readonly DeviceStateEntry[];
    }
  /** `step` indexes `TEST_STEPS`. */
  | { readonly kind: 'test-state'; readonly device: DeviceId | null; readonly step: number | null }
  | { readonly kind: 'activity'; readonly frames: number }
  | { readonly kind: 'timing'; readonly timing: TimingSnapshot }
  | { readonly kind: 'late-frame'; readonly latenessMs: number }
  | EngineOutbound;

export interface StoredPatch {
  readonly settings?: Settings;
  readonly devices?: readonly Device[];
  readonly layout?: Layout;
  readonly window?: WindowState;
}

export type StorageInbound =
  | { readonly kind: 'load'; readonly id: number }
  | { readonly kind: 'save'; readonly id: number; readonly patch: StoredPatch }
  | { readonly kind: 'add-folder'; readonly id: number; readonly path: string }
  | { readonly kind: 'remove-source'; readonly id: number; readonly source: SourceId }
  /**
   * `node` null = the roots: All, one per grouping but sources, then one per source. `search` is as
   * in `RowsQuery`.
   */
  | {
      readonly kind: 'tree';
      readonly id: number;
      readonly node: NodeRef | null;
      readonly search: string | null;
    }
  | { readonly kind: 'rows'; readonly id: number; readonly query: RowsQuery }
  | { readonly kind: 'subtunes'; readonly id: number; readonly sidHash: string }
  /** A tune's file, from whichever place holds it. */
  | { readonly kind: 'tune-bytes'; readonly id: number; readonly sidHash: string };

export type StorageOutbound =
  /** Raw; core normalizes. */
  | { readonly kind: 'loaded'; readonly id: number; readonly snapshot: unknown }
  | { readonly kind: 'saved'; readonly id: number }
  | { readonly kind: 'failed'; readonly id: number; readonly reason: string }
  | { readonly kind: 'source-added'; readonly id: number; readonly source: SourceInfo }
  | { readonly kind: 'source-removed'; readonly id: number }
  | { readonly kind: 'tree-result'; readonly id: number; readonly nodes: readonly TreeNodeInfo[] }
  | { readonly kind: 'rows-result'; readonly id: number; readonly page: RowsPage }
  | {
      readonly kind: 'subtunes-result';
      readonly id: number;
      readonly subtunes: readonly SubtuneRow[];
    }
  /** Null: no place holds the file any more, which is an answer and not a failure. */
  | { readonly kind: 'tune-bytes-result'; readonly id: number; readonly bytes: Uint8Array | null }
  /** Broadcast, and sent on connect. Carries no `id`. */
  | { readonly kind: 'sources'; readonly sources: readonly SourceInfo[] }
  /** Broadcast, coalesced by storage. Carries no `id`. */
  | { readonly kind: 'collection-changed'; readonly revision: number };

/** Which side of a `connect` the port serves: the page, the storage process or the playback process. */
export type ProcessPeer = 'ui' | 'storage' | 'playback';

/**
 * The peer a `connect` message names, or null when `message` is not a `connect` or names none.
 * `peer` is who is at the other end of the port it carries.
 */
export function connectPeerOf(message: unknown): ProcessPeer | null {
  const { kind, peer } = (message ?? {}) as { kind?: unknown; peer?: unknown };
  if (kind !== 'connect') return null;
  return peer === 'ui' || peer === 'storage' || peer === 'playback' ? peer : null;
}

/** What playback asks storage over their direct link: the library's `TuneStore`, as messages. */
export type TuneStoreRequest =
  | { readonly kind: 'get-bytes'; readonly id: number; readonly sidHash: string }
  | {
      readonly kind: 'get-index';
      readonly id: number;
      readonly sidHash: string;
      readonly subtune: number;
    }
  | { readonly kind: 'put-index'; readonly id: number; readonly record: TuneIndexRecord };

export type TuneStoreReply =
  | { readonly kind: 'bytes'; readonly id: number; readonly bytes: Uint8Array | null }
  | { readonly kind: 'index'; readonly id: number; readonly record: TuneIndexRecord | null }
  | { readonly kind: 'stored'; readonly id: number }
  | { readonly kind: 'failed'; readonly id: number; readonly reason: string };
