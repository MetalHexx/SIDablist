import type { TimingSnapshot } from '@live-sid/core';
import { createClockStats, milliseconds, type ClockStats } from '@sidablist/core';

/**
 * A release later than this past its own timestamp counts as a late frame. A measurement line, not
 * an ear-validated constant: the proof's listening decides it.
 */
export const LATE_AFTER_MS = 5;

export interface TimingMeter {
  /**
   * Takes one release, both times on the same timeline. Returns whether it was late. A release
   * whose frame fell due before the stream's first release is the deck's start and is not measured.
   */
  record(timestampMs: number, releasedAtMs: number): boolean;
  snapshot(): TimingSnapshot;
  reset(): void;
}

/**
 * Jitter and worst gap are core's `ClockStats` arithmetic, fed the gaps between consecutive
 * measured releases. Late frames and drift are measured at the port's release, which differs from
 * core's figures: core counts late callbacks (gaps past a threshold) and drift as measured minus
 * nominal elapsed time. What reaches the chip is the release, so a late frame here is a release
 * past its own moment, and drift is how far the latest release's lateness sits above the lowest
 * seen, that is, how far the releases have slid against their timestamps.
 *
 * A deck makes its first frame due the moment its clock starts and renders it on its next wake, so
 * the first release comes after the frames due before it. Those frames could not have been on time
 * and say nothing about the stream, so the meter starts measuring at the first frame due at or
 * after that first release. `released` still counts every release.
 */
export function createTimingMeter({
  lateAfterMs = LATE_AFTER_MS,
}: { readonly lateAfterMs?: number } = {}): TimingMeter {
  let stats: ClockStats;
  let released: number;
  let measured: number;
  let lateFrames: number;
  let lastReleasedAtMs: number;
  let streamStartMs: number | null;
  let lowestLatenessMs: number;
  let latestLatenessMs: number;

  const reset = (): void => {
    // Lateness is counted per release below, so the stats' own late-callback line is never reached.
    stats = createClockStats(milliseconds(Number.POSITIVE_INFINITY));
    released = 0;
    measured = 0;
    lateFrames = 0;
    lastReleasedAtMs = 0;
    streamStartMs = null;
    lowestLatenessMs = Number.POSITIVE_INFINITY;
    latestLatenessMs = 0;
  };
  reset();

  return {
    record(timestampMs, releasedAtMs) {
      released++;
      streamStartMs ??= releasedAtMs;
      if (timestampMs < streamStartMs) return false;
      const latenessMs = releasedAtMs - timestampMs;
      if (measured > 0) stats.recordGap(milliseconds(releasedAtMs - lastReleasedAtMs));
      measured++;
      lastReleasedAtMs = releasedAtMs;
      latestLatenessMs = latenessMs;
      if (latenessMs < lowestLatenessMs) lowestLatenessMs = latenessMs;
      const late = latenessMs > lateAfterMs;
      if (late) lateFrames++;
      return late;
    },
    snapshot() {
      return {
        jitterMs: stats.jitterMs,
        worstGapMs: stats.worstGapMs,
        lateFrames,
        driftMs: measured === 0 ? 0 : latestLatenessMs - lowestLatenessMs,
        released,
      };
    },
    reset,
  };
}
