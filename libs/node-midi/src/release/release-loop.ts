import type { LaneConsumer } from './lanes.js';

/** How long the loop waits with nothing scheduled, if no send wakes it first. */
export const IDLE_WAIT_MS = 50;
export const INITIAL_SPIN_WINDOW_MS = 3;
export const MIN_SPIN_WINDOW_MS = 1.5;
export const MAX_SPIN_WINDOW_MS = 17;
/** Coarse waits whose lateness the window is sized from. */
export const OVERSHOOT_MEMORY = 64;
const SPIN_WINDOW_HEADROOM_MS = 0.5;

/**
 * How early the loop stops waiting on the OS and spins on the clock instead. A coarse wait wakes
 * late by an amount the machine decides (about 1.5 ms on a fine timer, up to a timer tick of
 * 15.6 ms on Windows' default), so the window follows the worst recent lateness: wide enough that
 * a wait never carries the loop past a due packet, no wider than that costs in CPU.
 */
export class SpinWindow {
  private readonly overshoots = new Float64Array(OVERSHOOT_MEMORY);
  private filled = 0;
  private next = 0;
  private current = INITIAL_SPIN_WINDOW_MS;

  get windowMs(): number {
    return this.current;
  }

  /** Records how late a coarse wait woke against what it asked for, and returns the new window. */
  record(overshootMs: number): number {
    this.overshoots[this.next] = overshootMs > 0 ? overshootMs : 0;
    this.next = (this.next + 1) % OVERSHOOT_MEMORY;
    if (this.filled < OVERSHOOT_MEMORY) this.filled++;
    let worst = 0;
    for (let i = 0; i < this.filled; i++) {
      if (this.overshoots[i] > worst) worst = this.overshoots[i];
    }
    const wanted = worst + SPIN_WINDOW_HEADROOM_MS;
    this.current =
      wanted < MIN_SPIN_WINDOW_MS
        ? MIN_SPIN_WINDOW_MS
        : wanted > MAX_SPIN_WINDOW_MS
          ? MAX_SPIN_WINDOW_MS
          : wanted;
    return this.current;
  }
}

/** What the loop needs from its thread: a clock, a blocking wait and a way to put bytes on the wire. */
export interface ReleaseLoopHost {
  /** The caller's timeline, in milliseconds: the one scheduled timestamps are on. */
  now(): number;
  /**
   * Blocks for up to `timeoutMs`, returning early when the notify counter moves off `seenNotify`.
   * Returns true when it ran the full time, false when something woke it.
   */
  wait(timeoutMs: number, seenNotify: number): boolean;
  /** Puts `data[offset .. offset + length)` on the wire; may throw when the output has failed. */
  send(data: Uint8Array, offset: number, length: number): void;
}

/**
 * The release thread's loop, over a lane consumer and an injected clock, wait and send.
 *
 * Each `step` drains the immediate lane, applies any cancel, and then either releases the head
 * scheduled packet (spinning the last stretch on the clock), or blocks until the spin window
 * before it, or until something is sent. Scheduled packets leave in send order, none before its
 * timestamp. Nothing here allocates.
 */
export class ReleaseLoop {
  private readonly window = new SpinWindow();

  constructor(
    private readonly lanes: LaneConsumer,
    private readonly host: ReleaseLoopHost,
  ) {}

  /** The current spin window, in milliseconds. */
  get spinWindowMs(): number {
    return this.window.windowMs;
  }

  /** Steps until the port closes. */
  run(): void {
    while (this.step()) {
      // each step makes its own progress
    }
  }

  /** One pass of the loop. Returns false once the port is closing and the immediate lane is flushed. */
  step(): boolean {
    const { lanes, host } = this;
    const seen = lanes.loadNotify();
    // Read before draining: whatever was sent before the close is flushed by this pass.
    const closing = lanes.isClosing();

    while (lanes.peekImmediate()) {
      host.send(lanes.headData, lanes.headOffset, lanes.headLength);
      lanes.popImmediate();
    }
    if (closing) return false;

    lanes.applyCancel();
    if (!lanes.peekScheduled()) {
      this.coarseWait(IDLE_WAIT_MS, seen);
      return true;
    }

    const dueMs = lanes.headTimestampMs;
    const untilWindowMs = dueMs - host.now() - this.window.windowMs;
    if (untilWindowMs > 0) {
      this.coarseWait(untilWindowMs, seen);
      return true;
    }

    // Spinning: an immediate packet, a cancel or a close that arrives meanwhile is handled first.
    let releasedAtMs: number;
    for (;;) {
      if (lanes.hasUrgent()) return true;
      releasedAtMs = host.now();
      if (releasedAtMs >= dueMs) break;
    }
    host.send(lanes.headData, lanes.headOffset, lanes.headLength);
    lanes.popScheduled();
    lanes.recordReading(dueMs, releasedAtMs);
    return true;
  }

  private coarseWait(timeoutMs: number, seenNotify: number): void {
    const { host } = this;
    const startedMs = host.now();
    if (host.wait(timeoutMs, seenNotify)) {
      this.window.record(host.now() - startedMs - timeoutMs);
    }
  }
}
