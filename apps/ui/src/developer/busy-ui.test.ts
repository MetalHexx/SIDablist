import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startBusyUi } from './busy-ui.js';

describe('startBusyUi', () => {
  let clock: number;
  let reads: number;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    clock = 0;
    reads = 0;
    // Each read moves time on, so a hold ends after holdMs / 10 reads.
    vi.spyOn(performance, 'now').mockImplementation(() => {
      reads += 1;
      return (clock += 10);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('holds the thread for holdMs every everyMs, until stopped', () => {
    const stop = startBusyUi({ holdMs: 100, everyMs: 700 });
    expect(reads).toBe(0);

    vi.advanceTimersByTime(700);
    expect(clock).toBeGreaterThanOrEqual(100);
    const afterFirst = clock;

    vi.advanceTimersByTime(700);
    expect(clock).toBeGreaterThanOrEqual(afterFirst + 100);

    stop();
    const stopped = reads;
    vi.advanceTimersByTime(5000);
    expect(reads).toBe(stopped);
  });

  it('defaults to a quarter second every 700 ms', () => {
    const stop = startBusyUi();
    vi.advanceTimersByTime(699);
    expect(reads).toBe(0);
    vi.advanceTimersByTime(1);
    expect(clock).toBeGreaterThanOrEqual(250);
    stop();
  });
});
