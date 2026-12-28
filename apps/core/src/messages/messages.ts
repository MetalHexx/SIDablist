import type { DeviceTypeInfo } from '../devices/device-type.js';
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
}

export interface DeviceStateEntry {
  readonly device: DeviceId;
  readonly state: DeviceState;
}

export type PlaybackInbound =
  /** The switched-on devices only. */
  | { readonly kind: 'devices'; readonly devices: readonly Device[] }
  | { readonly kind: 'test'; readonly device: DeviceId; readonly on: boolean }
  | { readonly kind: 'inject-late-frame' };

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
  | { readonly kind: 'late-frame'; readonly latenessMs: number };

export interface StoredPatch {
  readonly settings?: Settings;
  readonly devices?: readonly Device[];
  readonly layout?: Layout;
  readonly window?: WindowState;
}

export type StorageInbound =
  | { readonly kind: 'load'; readonly id: number }
  | { readonly kind: 'save'; readonly id: number; readonly patch: StoredPatch };

export type StorageOutbound =
  /** Raw; core normalizes. */
  | { readonly kind: 'loaded'; readonly id: number; readonly snapshot: unknown }
  | { readonly kind: 'saved'; readonly id: number }
  | { readonly kind: 'failed'; readonly id: number; readonly reason: string };
