import type { TimingSnapshot } from '@live-sid/core';
import { createClockStats, milliseconds, type ClockStats } from '@sidablist/core';

/**
 * A release later than this past its own timestamp counts as a late frame. A measurement line, not
 * an ear-validated constant: the proof's listening decides it.
 */
export const LATE_AFTER_MS = 5;

/** A release due this long after the one before it begins a new stream: a silence, not a gap. */
export const STREAM_BREAK_MS = 250;

/** What one port's releases say. */
export type PortTiming = Pick<
  TimingSnapshot,
  'jitterMs' | 'worstGapMs' | 'lateFrames' | 'driftMs' | 'released'
>;

export interface TimingMeter {
  /**
   * Takes one release, both times on the same timeline. Returns whether it was late. A release
   * whose frame fell due before the stream's first release is the deck's start and is not measured.
   * A silence of `STREAM_BREAK_MS` starts a new stream; the counts stay.
   */
  record(timestampMs: number, releasedAtMs: number): boolean;
  snapshot(): PortTiming;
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
  /** When the stream's last measured release was; null before its first. */
  let lastReleasedAtMs: number | null;
  /** The timestamp of the last release, measured or not. */
  let lastTimestampMs: number | null;
  let streamStartMs: number | null;
  let lowestLatenessMs: number;
  let latestLatenessMs: number;

  const reset = (): void => {
    // Lateness is counted per release below, so the stats' own late-callback line is never reached.
    stats = createClockStats(milliseconds(Number.POSITIVE_INFINITY));
    released = 0;
    measured = 0;
    lateFrames = 0;
    lastReleasedAtMs = null;
    lastTimestampMs = null;
    streamStartMs = null;
    lowestLatenessMs = Number.POSITIVE_INFINITY;
    latestLatenessMs = 0;
  };
  reset();

  return {
    record(timestampMs, releasedAtMs) {
      released++;
      if (lastTimestampMs !== null && timestampMs - lastTimestampMs > STREAM_BREAK_MS) {
        streamStartMs = null;
        lastReleasedAtMs = null;
      }
      lastTimestampMs = timestampMs;
      streamStartMs ??= releasedAtMs;
      if (timestampMs < streamStartMs) return false;
      const latenessMs = releasedAtMs - timestampMs;
      if (lastReleasedAtMs !== null) {
        stats.recordGap(milliseconds(releasedAtMs - lastReleasedAtMs));
      }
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
