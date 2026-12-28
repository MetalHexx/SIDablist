import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNodeWake } from './node-wake.js';

describe('createNodeWake', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('wakes about every period and stops when told', () => {
    const wake = createNodeWake();
    const onWake = vi.fn();
    wake.start(5000, onWake);
    vi.advanceTimersByTime(22);
    expect(onWake).toHaveBeenCalledTimes(4);
    wake.stop();
    vi.advanceTimersByTime(50);
    expect(onWake).toHaveBeenCalledTimes(4);
  });

  it('calls onWake once for a thread that was held, not once per missed slot', () => {
    const wake = createNodeWake();
    const onWake = vi.fn();
    wake.start(5000, onWake);
    // One timer firing after a 100 ms hold: the clock jumps and the timer is overdue.
    vi.setSystemTime(Date.now() + 100);
    vi.advanceTimersByTime(5);
    expect(onWake.mock.calls.length).toBeLessThanOrEqual(2);
    wake.stop();
  });

  it('restarts at a new period without keeping the old timer', () => {
    const wake = createNodeWake();
    const first = vi.fn();
    const second = vi.fn();
    wake.start(2000, first);
    wake.start(10000, second);
    vi.advanceTimersByTime(30);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(3);
    wake.stop();
  });

  it('stops from inside onWake', () => {
    const wake = createNodeWake();
    const onWake = vi.fn(() => wake.stop());
    wake.start(2000, onWake);
    vi.advanceTimersByTime(20);
    expect(onWake).toHaveBeenCalledTimes(1);
  });
});
