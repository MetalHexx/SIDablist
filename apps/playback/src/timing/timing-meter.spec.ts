import { describe, expect, it } from 'vitest';
import { STREAM_BREAK_MS, createTimingMeter } from './timing-meter.js';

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
    for (let i = 0; i < 10; i++) expect(meter.record(1000 + i * 20, 1000 + i * 20)).toBe(false);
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
    expect(meter.record(100, 100)).toBe(false);
    expect(meter.record(120, 125)).toBe(false);
    expect(meter.record(140, 145.5)).toBe(true);
    expect(meter.record(160, 210)).toBe(true);
    expect(meter.snapshot().lateFrames).toBe(2);
  });

  it('takes drift as the latest lateness above the lowest seen, and it settles back', () => {
    const meter = createTimingMeter();
    meter.record(100, 100);
    meter.record(120, 122);
    meter.record(140, 149);
    expect(meter.snapshot().driftMs).toBe(9);
    meter.record(160, 163);
    expect(meter.snapshot().driftMs).toBe(3);
    meter.record(180, 180);
    expect(meter.snapshot().driftMs).toBe(0);
    expect(meter.snapshot().released).toBe(5);
  });

  it('does not measure the frames due before its first release: the deck’s start', () => {
    const meter = createTimingMeter();
    // A deck's first frames fall due before its first wake renders them, so they are released together, late.
    expect(meter.record(25, 56)).toBe(false);
    expect(meter.record(45, 56.5)).toBe(false);
    expect(meter.snapshot()).toMatchObject({ lateFrames: 0, driftMs: 0, released: 2 });

    for (let i = 0; i < 5; i++) expect(meter.record(65 + i * 20, 65.1 + i * 20)).toBe(false);
    const snapshot = meter.snapshot();
    expect(snapshot.lateFrames).toBe(0);
    expect(snapshot.driftMs).toBeCloseTo(0, 6);
    expect(snapshot.worstGapMs).toBeCloseTo(20, 6);
    expect(snapshot.released).toBe(7);
  });

  it('measures a frame due at the very moment of the first release, and every one after', () => {
    const meter = createTimingMeter({ lateAfterMs: 5 });
    expect(meter.record(100, 100)).toBe(false);
    expect(meter.record(120, 160)).toBe(true);
    expect(meter.snapshot()).toMatchObject({ lateFrames: 1, driftMs: 40, worstGapMs: 60 });
  });

  it('takes a long silence between timestamps as a new stream, not a gap, and keeps the counts', () => {
    const meter = createTimingMeter({ lateAfterMs: 5 });
    meter.record(100, 100);
    meter.record(120, 130);
    // The next stream's first frames fell due before its first release, as a deck's start does.
    expect(meter.record(1000, 1031)).toBe(false);
    expect(meter.record(1020, 1031.5)).toBe(false);
    expect(meter.record(1040, 1040)).toBe(false);
    expect(meter.record(1060, 1060)).toBe(false);
    expect(meter.snapshot()).toMatchObject({ lateFrames: 1, worstGapMs: 30, released: 6 });
  });

  it('counts the gap to a release whose timestamp is not long after the last', () => {
    const meter = createTimingMeter();
    meter.record(100, 100);
    meter.record(100 + STREAM_BREAK_MS, 100 + STREAM_BREAK_MS);
    expect(meter.snapshot().worstGapMs).toBe(STREAM_BREAK_MS);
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
