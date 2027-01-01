import type {
  AppCore,
  AppSnapshot,
  ColumnId,
  GroupingId,
  ShellBridge,
  SourceId,
  TimingSnapshot,
  TuneSelection,
} from '@live-sid/core';
import type { Session } from '@live-sid/core/session';

/** What an agent reads and drives on the running page. Present only in development. */
export interface LiveSidDev {
  snapshot(): AppSnapshot;
  /** The latest timing playback reported, or null while no test has played. */
  timing(): TimingSnapshot | null;
  /** Starts playback's timing figures again, so that a measurement begins where it is asked to. */
  resetTiming(): void;
  /**
   * Adds a folder by path, bypassing the OS picker, which CDP cannot dismiss. A development-only
   * exception: in the app, paths come only from the picker.
   */
  addFolder(path: string): Promise<void>;
  removeSource(id: SourceId): Promise<void>;
  setGrouping(id: GroupingId, on: boolean): void;
  setColumn(id: ColumnId, on: boolean): void;
  select(selection: TuneSelection | null): void;
  /** Session View's set and what performs it, as the grid acts on it. */
  readonly session: Session;
}

declare global {
  var __liveSidDev: LiveSidDev | undefined;
}

/** Exposes `globalThis.__liveSidDev` unless the shell says it runs in production. Returns the removal. */
export function installDevHook(core: AppCore, bridge: ShellBridge | undefined): () => void {
  if (bridge?.production !== false) return () => undefined;
  let latestTiming: TimingSnapshot | null = null;
  const release = core.onTiming((next) => {
    latestTiming = next;
  });
  globalThis.__liveSidDev = {
    snapshot: () => core.getSnapshot(),
    timing: () => latestTiming,
    resetTiming: () => core.resetTiming(),
    addFolder: (path) => core.addFolder(path),
    removeSource: (id) => core.removeSource(id),
    setGrouping: (id, on) => core.setGrouping(id, on),
    setColumn: (id, on) => core.setColumn(id, on),
    select: (selection) => core.select(selection),
    session: core.session,
  };
  return () => {
    release();
    globalThis.__liveSidDev = undefined;
  };
}
