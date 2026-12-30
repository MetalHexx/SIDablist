import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RELOAD_DEBOUNCE_MS, SHUTDOWN_TIMEOUT_MS, watchForReload } from './dev-reload.js';
import type { UtilityName } from './mode.js';
import { STORAGE_STOP_TIMEOUT_MS } from './timeouts.js';

const settle = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

describe('watchForReload', () => {
  let dir: string;
  let stop: (() => void) | null = null;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'live-sid-reload-'));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    stop?.();
    stop = null;
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  /** A utility whose restart stays pending until the test lets it finish. */
  function fakeUtility(name: UtilityName = 'playback') {
    const finishers: (() => void)[] = [];
    const restart = vi.fn<(timeoutMs: number) => Promise<void>>(
      () =>
        new Promise<void>((done) => {
          finishers.push(done);
        }),
    );
    return { utility: { name, restart }, restart, finishers };
  }

  it.each([
    ['storage', STORAGE_STOP_TIMEOUT_MS],
    ['playback', SHUTDOWN_TIMEOUT_MS],
  ] as const)('gives %s a shutdown limit of %i ms', async (name, limitMs) => {
    const { utility, restart } = fakeUtility(name);
    stop = watchForReload(utility, dir);
    writeFileSync(join(dir, 'a.js'), '1');
    await vi.waitFor(() => expect(restart).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(restart).toHaveBeenCalledWith(limitMs);
  });

  it('restarts once for a burst of writes', async () => {
    const { utility, restart, finishers } = fakeUtility();
    stop = watchForReload(utility, dir);
    for (let i = 0; i < 5; i++) writeFileSync(join(dir, `file-${i}.js`), String(i));
    // A loaded machine delivers the file events and the debounce late: wait for the restart, then
    // give a second one time to show.
    await vi.waitFor(() => expect(restart).toHaveBeenCalledTimes(1), { timeout: 3000 });
    await settle(RELOAD_DEBOUNCE_MS * 3);
    expect(restart).toHaveBeenCalledTimes(1);
    finishers.forEach((done) => done());
    await settle(RELOAD_DEBOUNCE_MS * 2);
    expect(restart).toHaveBeenCalledTimes(1);
  }, 10_000);

  it('follows up exactly once for writes that land during a restart', async () => {
    const { utility, restart, finishers } = fakeUtility();
    stop = watchForReload(utility, dir);
    writeFileSync(join(dir, 'a.js'), '1');
    await vi.waitFor(() => expect(restart).toHaveBeenCalledTimes(1), { timeout: 3000 });
    writeFileSync(join(dir, 'a.js'), '2');
    writeFileSync(join(dir, 'b.js'), '3');
    await settle(RELOAD_DEBOUNCE_MS * 3);
    expect(restart).toHaveBeenCalledTimes(1);
    finishers[0]?.();
    await vi.waitFor(() => expect(restart).toHaveBeenCalledTimes(2), { timeout: 3000 });
    finishers[1]?.();
    await settle(RELOAD_DEBOUNCE_MS * 2);
    expect(restart).toHaveBeenCalledTimes(2);
  });

  it('ignores a .tsbuildinfo write and sees writes in sub-folders', async () => {
    const { utility, restart } = fakeUtility();
    stop = watchForReload(utility, dir);
    writeFileSync(join(dir, 'tsconfig.tsbuildinfo'), '{}');
    await settle(RELOAD_DEBOUNCE_MS * 3);
    expect(restart).not.toHaveBeenCalled();
    mkdirSync(join(dir, 'nested'));
    writeFileSync(join(dir, 'nested', 'x.js'), '1');
    await vi.waitFor(() => expect(restart).toHaveBeenCalledTimes(1), { timeout: 3000 });
  });
});
