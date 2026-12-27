import type { TimingSnapshot } from '@live-sid/core';
import { createClockStats, milliseconds, type ClockStats } from '@sidablist/core';

/**
 * A release later than this past its own timestamp counts as a late frame. A measurement line, not
 * an ear-validated constant: the proof's listening decides it.
 */
export const LATE_AFTER_MS = 5;

export interface TimingMeter {
  /** Takes one release, both times on the same timeline. Returns whether it was late. */
  record(timestampMs: number, releasedAtMs: number): boolean;
  snapshot(): TimingSnapshot;
  reset(): void;
}

/**
 * Jitter and worst gap are core's `ClockStats` arithmetic, fed the gaps between consecutive
 * releases. Late frames and drift are measured at the port's release, which differs from core's
 * figures: core counts late callbacks (gaps past a threshold) and drift as measured minus nominal
 * elapsed time. What reaches the chip is the release, so a late frame here is a release past its
 * own moment, and drift is how far the releases have slid against their timestamps.
 */
export function createTimingMeter({
  lateAfterMs = LATE_AFTER_MS,
}: { readonly lateAfterMs?: number } = {}): TimingMeter {
  let stats: ClockStats;
  let released: number;
  let lateFrames: number;
  let lastReleasedAtMs: number;
  let firstLatenessMs: number;
  let latestLatenessMs: number;

  const reset = (): void => {
    // Lateness is counted per release below, so the stats' own late-callback line is never reached.
    stats = createClockStats(milliseconds(Number.POSITIVE_INFINITY));
    released = 0;
    lateFrames = 0;
    lastReleasedAtMs = 0;
    firstLatenessMs = 0;
    latestLatenessMs = 0;
  };
  reset();

  return {
    record(timestampMs, releasedAtMs) {
      const latenessMs = releasedAtMs - timestampMs;
      if (released === 0) firstLatenessMs = latenessMs;
      else stats.recordGap(milliseconds(releasedAtMs - lastReleasedAtMs));
      released++;
      lastReleasedAtMs = releasedAtMs;
      latestLatenessMs = latenessMs;
      const late = latenessMs > lateAfterMs;
      if (late) lateFrames++;
      return late;
    },
    snapshot() {
      return {
        jitterMs: stats.jitterMs,
        worstGapMs: stats.worstGapMs,
        lateFrames,
        driftMs: latestLatenessMs - firstLatenessMs,
        released,
      };
    },
    reset,
  };
}
