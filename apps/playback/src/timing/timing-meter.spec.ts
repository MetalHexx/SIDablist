import { describe, expect, it } from 'vitest';
import { createTimingMeter } from './timing-meter.js';

describe('createTimingMeter', () => {
  it('is all zeros before any release', () => {
    expect(createTimingMeter().snapshot()).toEqual({
      jitterMs: 0,
      worstGapMs: 0,
      lateFrames: 0,
      driftMs: 0,
      released: 0,
    });
  });

  it('measures a steady run as no jitter, no late frames and no drift', () => {
    const meter = createTimingMeter();
    for (let i = 0; i < 10; i++) expect(meter.record(1000 + i * 20, 1000 + i * 20 + 1)).toBe(false);
    expect(meter.snapshot()).toEqual({
      jitterMs: 0,
      worstGapMs: 20,
      lateFrames: 0,
      driftMs: 0,
      released: 10,
    });
  });

  it('takes jitter and worst gap from the gaps between releases', () => {
    const meter = createTimingMeter();
    // release times 0, 10, 30, 40: gaps 10, 20, 10
    for (const at of [0, 10, 30, 40]) meter.record(at, at);
    const { jitterMs, worstGapMs } = meter.snapshot();
    expect(worstGapMs).toBe(20);
    expect(jitterMs).toBeCloseTo(Math.sqrt(((10 - 40 / 3) ** 2 * 2 + (20 - 40 / 3) ** 2) / 3), 9);
  });

  it('counts a release later than the line past its timestamp, and only that', () => {
    const meter = createTimingMeter({ lateAfterMs: 5 });
    expect(meter.record(100, 105)).toBe(false);
    expect(meter.record(120, 125.5)).toBe(true);
    expect(meter.record(140, 190)).toBe(true);
    expect(meter.snapshot().lateFrames).toBe(2);
  });

  it('takes drift as the latest lateness minus the first', () => {
    const meter = createTimingMeter();
    meter.record(100, 102);
    meter.record(120, 127);
    meter.record(140, 149);
    expect(meter.snapshot().driftMs).toBe(7);
    expect(meter.snapshot().released).toBe(3);
  });

  it('starts afresh after reset', () => {
    const meter = createTimingMeter();
    meter.record(0, 50);
    meter.record(20, 90);
    meter.reset();
    expect(meter.snapshot()).toEqual({
      jitterMs: 0,
      worstGapMs: 0,
      lateFrames: 0,
      driftMs: 0,
      released: 0,
    });
  });
});
