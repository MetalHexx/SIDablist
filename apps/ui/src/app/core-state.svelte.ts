import type { AppCore, AppSnapshot, TimingSnapshot } from '@live-sid/core';

export interface CoreState {
  /** Replaced, never mutated: every change to the model is a new object. */
  readonly snapshot: AppSnapshot;
  /** Counts activity bursts; read by the output light only, so a frame never re-renders the app. */
  readonly activity: number;
  readonly timing: TimingSnapshot | null;
}

/**
 * Core's snapshot and streams as runes. Call it while a component initializes (or inside
 * `$effect.root`): the subscriptions live as long as that owner and are released with it.
 */
export function createCoreState(core: AppCore): CoreState {
  let snapshot = $state.raw(core.getSnapshot());
  let activity = $state(0);
  let timing = $state.raw<TimingSnapshot | null>(null);

  $effect(() => {
    snapshot = core.getSnapshot();
    const release = [
      core.subscribe(() => {
        snapshot = core.getSnapshot();
      }),
      core.onActivity(() => {
        activity += 1;
      }),
      core.onTiming((next) => {
        timing = next;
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
  };
}
