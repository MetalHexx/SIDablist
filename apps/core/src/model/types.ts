import type { LibrarySettings } from '../collection/types.js';
import type { TempoHold } from '../engine/types.js';

export type ViewId = 'session' | 'arrangement' | 'dj';

/** Tab order. */
export const VIEWS: readonly ViewId[] = ['session', 'arrangement', 'dj'];

// These are the names on screen. Prose says "Session View"; do not lengthen them to match it.
export const VIEW_LABELS: Readonly<Record<ViewId, string>> = {
  session: 'Session',
  arrangement: 'Arrangement',
  dj: 'DJ',
};

export type PanelId = 'browser' | 'browse' | 'strip' | 'developer';

export interface Layout {
  readonly view: ViewId;
  /** The Browse panel showing. */
  readonly browse: boolean;
  /** Showing, per view. */
  readonly browser: Readonly<Record<ViewId, boolean>>;
  /** `shared` serves Session View and Arrangement View. */
  readonly strip: { readonly shared: boolean; readonly dj: boolean };
  /** Developer panel showing (only rendered in Developer mode). */
  readonly developer: boolean;
  /** CSS px at 100% zoom. */
  readonly sizes: Readonly<Record<PanelId, number>>;
}

export const ZOOM_LEVELS = [80, 90, 100, 110, 125, 150, 175, 200] as const;
export type ZoomLevel = (typeof ZOOM_LEVELS)[number];

export interface Settings {
  readonly developerMode: boolean;
  readonly theme: string;
  readonly zoom: ZoomLevel;
  readonly library: LibrarySettings;
  /** `sync` is what Sync holds. */
  readonly playback: { readonly sync: TempoHold };
}

export type DeviceId = string;
export type Clock = 'pal' | 'ntsc';
export type ChipModel = '6581' | '8580';

export interface Device {
  readonly id: DeviceId;
  /** The output it is found on, by the name the system gives it. */
  readonly output: string;
  /** The user's name for it. */
  readonly name: string;
  /** A device-type id, or none. */
  readonly type: string | null;
  /** The whole C64's. */
  readonly clock: Clock;
  /** 1-3. */
  readonly chips: readonly ChipModel[];
  readonly on: boolean;
}

export type DeviceState = 'available' | 'missing' | 'in-use';

export interface WindowState {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly maximized: boolean;
}

export interface StoredSnapshot {
  readonly settings: Settings;
  readonly devices: readonly Device[];
  readonly layout: Layout;
  readonly window: WindowState | null;
}
