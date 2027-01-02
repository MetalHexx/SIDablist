/**
 * The session as the page sees it: one snapshot to draw from and one face to act through. How
 * things stand is worked out from the snapshot (`faces.ts`, `menus.ts`) and never kept in it.
 */
import type { TuneSelection } from '../collection/index.js';
import type { ControlName } from '../controls/index.js';
import type { CoreLog, CoreTimers } from '../core/types.js';
import type {
  EngineClient,
  EngineProgress,
  EngineState,
  EngineTunes,
  TempoHold,
} from '../engine/index.js';
import type { SessionAction } from '../keys/index.js';
import type { Device, DeviceId, DeviceState } from '../model/index.js';
import type {
  ClipId,
  Clipboard,
  ColorPlace,
  Cursor,
  DeckId,
  GridSelection,
  SelectHow,
  SetDocument,
  SlotRef,
  TrackId,
} from '../set/index.js';

export type { SessionAction };

/** Replaced, never mutated; what did not change keeps its identity. */
export interface SessionSnapshot {
  /** False until there is a set to show. */
  readonly ready: boolean;
  readonly set: SetDocument;
  readonly selection: GridSelection;
  readonly clipboard: Clipboard | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** What playback says, as it says it. */
  readonly engine: EngineState;
  readonly tunes: EngineTunes;
  /** Why a placed tune's file could not be had, by hash. */
  readonly lost: Readonly<Record<string, string>>;
  /** The app core's own, as `states` is. */
  readonly devices: readonly Device[];
  readonly states: Readonly<Record<DeviceId, DeviceState>>;
}

export type Drag =
  | { readonly of: 'tune'; readonly tune: TuneSelection; readonly onto: SlotRef }
  /** The selected clips, held by the one at `from`. */
  | { readonly of: 'clips'; readonly from: SlotRef; readonly onto: SlotRef; readonly copy: boolean }
  | {
      readonly of: 'track';
      readonly track: TrackId;
      readonly to: { readonly deck: DeckId; readonly before: TrackId | null };
    }
  | { readonly of: 'deck'; readonly deck: DeckId; readonly before: DeckId | null };

/** What a drop would do, for a drag to mark. */
export interface DropPlan {
  readonly fills: readonly SlotRef[];
  readonly stops: readonly ClipId[];
}

/** Something only the page can do, asked for by a key or a control. */
export type ViewAsk =
  | { readonly ask: 'focus'; readonly area: 'session' | 'library' | 'top-bar' }
  | { readonly ask: 'menu' }
  | { readonly ask: 'rename'; readonly track: TrackId }
  | { readonly ask: 'devices'; readonly deck: DeckId }
  /** Of the tune selected in the Library. */
  | { readonly ask: 'subtunes'; readonly open: boolean };

export interface Session {
  getSnapshot(): SessionSnapshot;
  subscribe(listener: () => void): () => void;
  /** Never changes the snapshot. */
  onProgress(listener: (progress: EngineProgress) => void): () => void;
  use(control: ControlName, value?: number): void;
  act(action: SessionAction): void;
  select(at: SlotRef, how?: SelectHow): void;
  goTo(cursor: Cursor): void;
  aim(target: Cursor): void;
  planDrop(drag: Drag): DropPlan | null;
  drop(drag: Drag): boolean;
  place(tune: TuneSelection): boolean;
  resizeTrack(track: TrackId, width: number): void;
  resizeEveryTrack(width: number): void;
  resetTrackWidth(track: TrackId): void;
  renameTrack(track: TrackId, name: string): void;
  color(place: ColorPlace): void;
  chooseDevice(deck: DeckId, device: DeviceId | null): void;
  holdGesture(cancel: () => void): () => void;
}

/** What the session reads of the app core, and never writes. */
export interface SessionApp {
  getSnapshot(): {
    readonly loaded: boolean;
    readonly devices: readonly Device[];
    readonly states: Readonly<Record<DeviceId, DeviceState>>;
    readonly settings: { readonly playback: { readonly sync: TempoHold } };
  };
  subscribe(listener: () => void): () => void;
}

export interface SessionOptions {
  readonly app: SessionApp;
  readonly engine: EngineClient;
  /** Null: no place holds the file any more. */
  readonly fetchTune: (sidHash: string) => Promise<Uint8Array | null>;
  readonly ask: (ask: ViewAsk) => void;
  /** Start from this, at once. */
  readonly startingSet?: SetDocument;
  readonly newId: () => string;
  readonly timers: CoreTimers;
  readonly log?: CoreLog;
}

export interface DisposableSession extends Session {
  /** Stops following the app core and playback. */
  dispose(): void;
}
