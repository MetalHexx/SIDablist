import type { AppCore, AppSnapshot, ShellBridge, TimingSnapshot } from '@live-sid/core';

/** What an agent reads on the running page. Present only in development. */
export interface LiveSidDev {
  snapshot(): AppSnapshot;
  /** The latest timing playback reported, or null while no test has played. */
  timing(): TimingSnapshot | null;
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
  globalThis.__liveSidDev = { snapshot: () => core.getSnapshot(), timing: () => latestTiming };
  return () => {
    release();
    globalThis.__liveSidDev = undefined;
  };
}
