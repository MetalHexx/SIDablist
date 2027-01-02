import { afterEach, describe, expect, it } from 'vitest';
import {
  createAppCore,
  type PlaybackInbound,
  type PlaybackOutbound,
  type ShellBridge,
} from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import { installDevHook } from './dev-hook.js';

const core = createAppCore({
  newId: () => 'id',
  timers: { setTimeout: () => 0, clearTimeout: () => undefined },
});

const bridge = (production: boolean): ShellBridge => ({ production }) as ShellBridge;

describe('installDevHook', () => {
  let remove: () => void = () => undefined;
  afterEach(() => {
    remove();
    remove = () => undefined;
  });

  it('exposes the snapshot and the timing in development', () => {
    remove = installDevHook(core, bridge(false));
    expect(globalThis.__liveSidDev?.snapshot()).toBe(core.getSnapshot());
    expect(globalThis.__liveSidDev?.timing()).toBeNull();
    expect(globalThis.__liveSidDev?.session).toBe(core.session);
    remove();
    expect(globalThis.__liveSidDev).toBeUndefined();
  });

  it('delegates the collection and Library controls to the core in development', () => {
    const driven = createAppCore({
      newId: () => 'id',
      timers: { setTimeout: () => 0, clearTimeout: () => undefined },
    });
    remove = installDevHook(driven, bridge(false));
    globalThis.__liveSidDev?.setGrouping('bpm', false);
    globalThis.__liveSidDev?.setColumn('folder', true);
    expect(driven.getSnapshot().settings.library.groupings.bpm).toBe(false);
    expect(driven.getSnapshot().settings.library.columns.folder).toBe(true);
    return expect(globalThis.__liveSidDev?.addFolder('/x')).rejects.toThrow('not connected');
  });

  it('asks playback to start its timing figures again', async () => {
    const driven = createAppCore({
      newId: () => 'id',
      timers: { setTimeout: () => 0, clearTimeout: () => undefined },
    });
    const [page, playback] = createLinkPair<PlaybackOutbound, PlaybackInbound>();
    const received: PlaybackInbound[] = [];
    playback.onMessage((message) => received.push(message));
    driven.attachPlayback(page);
    remove = installDevHook(driven, bridge(false));

    globalThis.__liveSidDev?.resetTiming();
    await Promise.resolve();

    expect(received).toContainEqual({ kind: 'reset-timing' });
  });

  it('exposes nothing in production or without a shell', () => {
    remove = installDevHook(core, bridge(true));
    expect(globalThis.__liveSidDev).toBeUndefined();
    remove = installDevHook(core, undefined);
    expect(globalThis.__liveSidDev).toBeUndefined();
  });
});
