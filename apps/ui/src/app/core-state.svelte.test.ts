import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import {
  ALL_VOICES,
  IDLE_ENGINE,
  createAppCore,
  type AppCore,
  type PlaybackInbound,
  type PlaybackOutbound,
} from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import { createCoreState, type CoreState } from './core-state.svelte.js';

function newCore(): AppCore {
  let ids = 0;
  return createAppCore({
    newId: () => `d${++ids}`,
    timers: { setTimeout: () => 0, clearTimeout: () => undefined },
  });
}

/** Counts how many listeners the adapter holds on core, through core's own subscribe methods. */
function counting(core: AppCore): { core: AppCore; held: () => number; attached: () => number } {
  let held = 0;
  let attached = 0;
  const hold =
    <A extends unknown[]>(attach: (...args: A) => () => void) =>
    (...args: A) => {
      held++;
      attached++;
      const release = attach(...args);
      return () => {
        held--;
        release();
      };
    };
  return {
    core: {
      ...core,
      subscribe: hold(core.subscribe),
      onActivity: hold(core.onActivity),
      onTiming: hold(core.onTiming),
    },
    held: () => held,
    attached: () => attached,
  };
}

async function drain(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

describe('createCoreState', () => {
  it('follows core: the snapshot is replaced on a change and reads as the new one', () => {
    const core = newCore();
    const cleanup = $effect.root(() => {
      const adapter = createCoreState(core);
      flushSync();
      const first = adapter.snapshot;
      expect(first.layout.view).toBe('session');
      core.setView('dj');
      expect(adapter.snapshot).not.toBe(first);
      expect(adapter.snapshot.layout.view).toBe('dj');
      expect(adapter.snapshot).toBe(core.getSnapshot());
    });
    cleanup();
  });

  it('counts activity and keeps the snapshot as it was', async () => {
    const core = newCore();
    const [coreEnd, end] = createLinkPair<PlaybackOutbound, PlaybackInbound>();
    core.attachPlayback(coreEnd);
    let adapter: CoreState | undefined;
    const cleanup = $effect.root(() => {
      adapter = createCoreState(core);
      flushSync();
    });
    const before = adapter?.snapshot;
    end.send({ kind: 'activity', frames: 4 });
    end.send({
      kind: 'timing',
      timing: {
        jitterMs: 0,
        worstGapMs: 0,
        lateFrames: 3,
        driftMs: 0,
        released: 0,
        launches: 0,
        worstLaunchMs: 0,
        worstLaunchFrames: 0,
        cores: 0,
      },
    });
    await drain();
    expect(adapter?.activity).toBe(1);
    expect(adapter?.timing?.lateFrames).toBe(3);
    expect(adapter?.snapshot).toBe(before);
    cleanup();
  });

  it('keeps the position while playing, and drops it once the player is not', async () => {
    const core = newCore();
    const [coreEnd, end] = createLinkPair<PlaybackOutbound, PlaybackInbound>();
    core.attachPlayback(coreEnd);
    let adapter: CoreState | undefined;
    const cleanup = $effect.root(() => {
      adapter = createCoreState(core);
      flushSync();
    });
    const player = async (status: 'starting' | 'playing') => {
      const clip = {
        id: 'player',
        tune: { sidHash: 'a', subtune: 1 },
        voices: ALL_VOICES,
        ratio: null,
      };
      const deck = {
        id: 'player',
        device: 'd1',
        borrows: true,
        output: 'ready' as const,
        clips:
          status === 'playing'
            ? [{ ...clip, status: 'playing' as const, playsAt: 'normal' as const }]
            : [],
        waiting: status === 'starting' ? [{ ...clip, until: 'ready' as const }] : [],
        bpm: null,
        onBeat: true,
        can: { sync: true, lead: false, halve: false, double: false },
        failure: null,
        held: null,
      };
      end.send({ kind: 'engine-state', state: { ...IDLE_ENGINE, decks: [deck] } });
      await drain();
    };

    await player('playing');
    end.send({
      kind: 'engine-progress',
      progress: {
        clips: [{ deck: 'player', clip: 'player', position: 450, lap: 0, framesPerMs: 0.05 }],
      },
    });
    await drain();
    core.setView('dj');
    expect(adapter?.elapsedMs).toBe(9000);

    await player('starting');
    expect(adapter?.elapsedMs).toBeNull();
    await player('playing');
    expect(adapter?.elapsedMs).toBeNull();
    cleanup();
  });

  it('selects the first switched-on device when settings open with nothing selected', async () => {
    const core = newCore();
    const [coreEnd, end] = createLinkPair<PlaybackOutbound, PlaybackInbound>();
    core.attachPlayback(coreEnd);
    end.send({ kind: 'outputs', outputs: ['Out A', 'Out B'], states: [] });
    await drain();
    core.switchOutput('Out B', true);
    core.switchOutput('Out A', true);
    const cleanup = $effect.root(() => {
      createCoreState(core);
      flushSync();
      expect(core.getSnapshot().selectedDevice).toBeNull();
      core.openSettings();
      expect(core.getSnapshot().selectedDevice).toBe('d2');
      core.selectDevice('d1');
      core.closeSettings();
      core.openSettings();
      expect(core.getSnapshot().selectedDevice).toBe('d1');
    });
    cleanup();
  });

  it('subscribes once however often the snapshot changes', () => {
    const { core, held, attached } = counting(newCore());
    const cleanup = $effect.root(() => {
      createCoreState(core);
      flushSync();
      core.showSettingsPage('devices');
      flushSync();
      core.setView('dj');
      flushSync();
      expect(attached()).toBe(3);
      expect(held()).toBe(3);
    });
    cleanup();
  });

  it('lets go of every subscription when its owner is destroyed', () => {
    const { core, held } = counting(newCore());
    const cleanup = $effect.root(() => {
      createCoreState(core);
      flushSync();
      expect(held()).toBe(3);
    });
    cleanup();
    expect(held()).toBe(0);
  });
});
