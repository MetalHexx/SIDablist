import { afterEach, describe, expect, it } from 'vitest';
import { createAppCore, type ShellBridge } from '@live-sid/core';
import { installDevHook } from './dev-hook.js';

const core = createAppCore({
  platform: 'windows',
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
    remove();
    expect(globalThis.__liveSidDev).toBeUndefined();
  });

  it('exposes nothing in production or without a shell', () => {
    remove = installDevHook(core, bridge(true));
    expect(globalThis.__liveSidDev).toBeUndefined();
    remove = installDevHook(core, undefined);
    expect(globalThis.__liveSidDev).toBeUndefined();
  });
});
