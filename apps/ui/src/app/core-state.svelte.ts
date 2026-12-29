import type { AppCore, AppSnapshot, TimingSnapshot } from '@live-sid/core';

export interface CoreState {
  /** Replaced, never mutated: every change to the model is a new object. */
  readonly snapshot: AppSnapshot;
  /** Counts activity bursts; read by the output light only, so a frame never re-renders the app. */
  readonly activity: number;
  readonly timing: TimingSnapshot | null;
  /** What the player has played so far, about once a second; null while it is not playing. Kept out of the snapshot. */
  readonly elapsedMs: number | null;
}

/**
 * Core's snapshot and streams as runes. Call it while a component initializes (or inside
 * `$effect.root`): the subscriptions live as long as that owner and are released with it.
 */
export function createCoreState(core: AppCore): CoreState {
  let snapshot = $state.raw(core.getSnapshot());
  let activity = $state(0);
  let timing = $state.raw<TimingSnapshot | null>(null);
  let elapsedMs = $state<number | null>(null);

  /**
   * Takes the new snapshot, dropping the position once the player is not playing: it belongs to what
   * played before. Settings opened with nothing selected select the first switched-on device.
   */
  function take() {
    const next = core.getSnapshot();
    snapshot = next;
    if (next.player.status !== 'playing') elapsedMs = null;
    if (!next.settingsOpen || next.selectedDevice !== null) return;
    const first = next.entries.find((entry) => entry.device?.on === true)?.device;
    if (first !== undefined && first !== null) core.selectDevice(first.id);
  }

  $effect(() => {
    take();
    const release = [
      core.subscribe(take),
      core.onActivity(() => {
        activity += 1;
      }),
      core.onTiming((next) => {
        timing = next;
      }),
      core.onPlayerPosition((next) => {
        elapsedMs = next;
      }),
    ];
    return () => {
      for (const off of release) off();
    };
  });

  return {
    get snapshot() {
      return snapshot;
    },
    get activity() {
      return activity;
    },
    get timing() {
      return timing;
    },
    get elapsedMs() {
      return elapsedMs;
    },
  };
}
