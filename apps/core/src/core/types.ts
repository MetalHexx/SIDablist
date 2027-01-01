import type {
  ColumnId,
  GroupingId,
  NodeRef,
  RowsPage,
  RowsQuery,
  SourceId,
  SourceInfo,
  SubtuneRow,
  TreeNodeInfo,
  TuneSelection,
} from '../collection/index.js';
import type { DeviceEntry, DevicePatch, DeviceTypeInfo } from '../devices/index.js';
import type { TempoHold } from '../engine/index.js';
import type { ActionId } from '../keys/index.js';
import type {
  Link,
  PlaybackInbound,
  PlaybackOutbound,
  StorageInbound,
  StorageOutbound,
  TimingSnapshot,
} from '../messages/index.js';
import type {
  Device,
  DeviceId,
  DeviceState,
  Layout,
  PanelId,
  Settings,
  ViewId,
  ZoomLevel,
} from '../model/index.js';
import type { PlayerState } from '../player/index.js';
import type { Session, ViewAsk } from '../session/index.js';
import type { SetDocument } from '../set/index.js';

export type SettingsPage = 'devices' | 'look' | 'library' | 'playback' | 'developer';

export interface AppSnapshot {
  readonly loaded: boolean;
  readonly settings: Settings;
  readonly layout: Layout;
  readonly devices: readonly Device[];
  readonly entries: readonly DeviceEntry[];
  readonly states: Readonly<Record<DeviceId, DeviceState>>;
  readonly deviceTypes: readonly DeviceTypeInfo[];
  readonly settingsOpen: boolean;
  readonly settingsPage: SettingsPage;
  readonly selectedDevice: DeviceId | null;
  readonly test: { readonly device: DeviceId; readonly step: number | null } | null;
  readonly lateWarning: boolean;
  readonly playbackConnected: boolean;
  readonly sources: readonly SourceInfo[];
  /** Bumps when storage says the collection changed: a view showing it re-asks. */
  readonly collectionRevision: number;
  /** Goes up each time the search box is asked for, and the UI focuses it then. Not persisted. */
  readonly searchFocus: number;
  /** What the Browser has selected. Not persisted. */
  readonly selection: TuneSelection | null;
  readonly player: PlayerState;
  /** The devices whose own deck plays, is paused or waits: neither the player nor Test may take them. */
  readonly busyDevices: readonly DeviceId[];
}

export interface AppCore {
  /** The set being performed. Its changes reach its own subscribers, never this model's. */
  readonly session: Session;
  /** Something a key or a control asks of the page. */
  onAsk(listener: (ask: ViewAsk) => void): () => void;
  getSnapshot(): AppSnapshot;
  subscribe(listener: () => void): () => void;
  /** Never changes the snapshot. */
  onActivity(listener: (frames: number) => void): () => void;
  /** Never changes the snapshot. */
  onTiming(listener: (timing: TimingSnapshot) => void): () => void;
  /** Elapsed milliseconds of what plays, about once a second. Never changes the snapshot. */
  onPlayerPosition(listener: (elapsedMs: number) => void): () => void;
  /** The first call loads; a later one only replaces the link. */
  attachStorage(link: Link<StorageOutbound, StorageInbound>): Promise<void>;
  attachPlayback(link: Link<PlaybackOutbound, PlaybackInbound>): void;
  dispatch(action: ActionId): void;
  setView(view: ViewId): void;
  togglePanel(panel: PanelId): void;
  resizePanel(panel: PanelId, px: number, final?: boolean): void;
  openSettings(page?: SettingsPage): void;
  closeSettings(): void;
  showSettingsPage(page: SettingsPage): void;
  setDeveloperMode(on: boolean): void;
  setTheme(id: string): void;
  setZoom(level: ZoomLevel): void;
  switchOutput(output: string, on: boolean): void;
  updateDevice(id: DeviceId, patch: DevicePatch): void;
  selectDevice(id: DeviceId | null): void;
  startTest(id: DeviceId): void;
  stopTest(): void;
  injectLateFrame(): void;
  /** Starts playback's timing figures again. */
  resetTiming(): void;
  acknowledgeLateFrame(): void;
  /** Rejects with storage's reason. */
  addFolder(path: string): Promise<void>;
  removeSource(id: SourceId): Promise<void>;
  /** A `node` of `null` asks for the roots; `search` is as in `RowsQuery`. The queries reject with storage's reason, after 5 s, with no storage link, and when storage re-attaches. */
  tree(node: NodeRef | null, search: string | null): Promise<readonly TreeNodeInfo[]>;
  rows(query: RowsQuery): Promise<RowsPage>;
  subtunes(sidHash: string): Promise<readonly SubtuneRow[]>;
  select(selection: TuneSelection | null): void;
  /**
   * Plays the selection on the first available switched-on device that no deck is using, when there
   * is one and it can play the tune.
   */
  play(): void;
  stopPlayer(): void;
  /** Saves the settings at once, like `setTheme`. */
  setGrouping(id: GroupingId, on: boolean): void;
  /** `title` cannot be switched off. */
  setColumn(id: ColumnId, on: boolean): void;
  /** What Sync holds: the set's beat, or its tempo only. Saved at once. */
  setSync(sync: TempoHold): void;
  /** Sends any save still waiting out its delay, at once, and resolves when storage has answered every outstanding save (or after 1 s). */
  flush(): Promise<void>;
  dispose(): void;
}

export interface CoreTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface CoreLog {
  warn(message: string): void;
  error(message: string): void;
}

export interface AppCoreOptions {
  readonly newId: () => string;
  /** Core reads no global timer: the layout save delay and the load timeout run on these. */
  readonly timers: CoreTimers;
  readonly log?: CoreLog;
  /** Quiet time before a layout save goes out. Defaults to 250 ms. */
  readonly saveDelayMs?: number;
  /** The set to start from, at once. Absent: a fresh one, made when the devices are known. */
  readonly startingSet?: SetDocument;
}
