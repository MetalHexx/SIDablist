import { describe, expect, it } from 'vitest';
import {
  createLaneMemory,
  IMMEDIATE_SLOTS,
  LaneConsumer,
  LaneProducer,
  SCHEDULED_SLOTS,
} from './lanes.js';
import {
  IDLE_WAIT_MS,
  INITIAL_SPIN_WINDOW_MS,
  MAX_SPIN_WINDOW_MS,
  MIN_SPIN_WINDOW_MS,
  OVERSHOOT_MEMORY,
  ReleaseLoop,
} from './release-loop.js';

/** How far each read of the fake clock moves it, so a spin on the clock ends. */
const CLOCK_STEP_MS = 0.01;
/** How long after a send a blocked wait wakes. */
const WAKE_DELAY_MS = 0.2;

interface Sent {
  readonly atMs: number;
  readonly bytes: number[];
}

/** A release thread with a clock that moves only when it is read or waited on, and records what it sends. */
class Harness {
  nowMs = 0;
  /** How late a wait that runs out wakes. */
  overshootMs = 0;
  /** Runs inside every `now()` read, to place a send or a cancel in the middle of a spin. */
  onNow: (nowMs: number) => void = () => undefined;
  /** Runs inside every blocking wait, to place a send while the loop is blocked. */
  onWait: (requestedMs: number) => void = () => undefined;
  readonly waits: number[] = [];
  readonly sent: Sent[] = [];
  readonly producer: LaneProducer;
  readonly consumer: LaneConsumer;
  readonly loop: ReleaseLoop;

  constructor() {
    const memory = createLaneMemory();
    this.producer = new LaneProducer(memory);
    this.consumer = new LaneConsumer(memory);
    this.loop = new ReleaseLoop(this.consumer, {
      now: () => {
        const nowMs = this.nowMs;
        this.nowMs += CLOCK_STEP_MS;
        this.onNow(nowMs);
        return nowMs;
      },
      wait: (timeoutMs, seenNotify) => {
        this.waits.push(timeoutMs);
        this.onWait(timeoutMs);
        if (this.consumer.loadNotify() !== seenNotify) {
          this.nowMs += WAKE_DELAY_MS;
          return false;
        }
        this.nowMs += timeoutMs + this.overshootMs;
        return true;
      },
      send: (data, offset, length) => {
        this.sent.push({
          atMs: this.nowMs,
          bytes: Array.from(data.subarray(offset, offset + length)),
        });
      },
    });
  }

  schedule(timestampMs: number, ...bytes: number[]): boolean {
    return this.producer.writeScheduled(Uint8Array.from(bytes), timestampMs);
  }

  immediate(...bytes: number[]): boolean {
    return this.producer.writeImmediate(Uint8Array.from(bytes));
  }

  /** Steps until `done`, failing rather than looping for ever. */
  stepUntil(done: () => boolean, maxSteps = 100_000): void {
    for (let i = 0; i < maxSteps; i++) {
      if (done()) return;
      this.loop.step();
    }
    throw new Error('the loop did not get where the spec expected');
  }

  readings(): [number, number][] {
    const readings: [number, number][] = [];
    this.producer.drainReadings((timestampMs, releasedAtMs) =>
      readings.push([timestampMs, releasedAtMs]),
    );
    return readings;
  }
}

describe('releasing scheduled packets', () => {
  it('releases a packet at its timestamp: not before, and without lingering', () => {
    const h = new Harness();
    h.schedule(40, 1);

    h.stepUntil(() => h.sent.length === 1);

    expect(h.sent[0].atMs).toBeGreaterThanOrEqual(40);
    expect(h.sent[0].atMs).toBeLessThan(40 + 0.1);
  });

  it('releases in send order, and a packet stamped earlier than its predecessor waits behind it', () => {
    const h = new Harness();
    h.schedule(30, 1);
    h.schedule(10, 2);
    h.schedule(50, 3);

    h.stepUntil(() => h.sent.length === 3);

    expect(h.sent.map((sent) => sent.bytes)).toEqual([[1], [2], [3]]);
    expect(h.sent[1].atMs).toBeGreaterThanOrEqual(30);
    expect(h.sent[2].atMs).toBeGreaterThanOrEqual(50);
  });

  it('releases a timestamp already past at once, without waiting', () => {
    const h = new Harness();
    h.nowMs = 100;
    h.schedule(40, 1);

    h.loop.step();

    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].atMs).toBeLessThan(100.1);
    expect(h.waits).toEqual([]);
  });

  it('records each release as its timestamp and the time it was released', () => {
    const h = new Harness();
    h.schedule(20, 1);
    h.schedule(35, 2);

    h.stepUntil(() => h.sent.length === 2);

    const readings = h.readings();
    expect(readings.map(([timestampMs]) => timestampMs)).toEqual([20, 35]);
    for (const [timestampMs, releasedAtMs] of readings) {
      expect(releasedAtMs).toBeGreaterThanOrEqual(timestampMs);
      expect(releasedAtMs).toBeLessThan(timestampMs + 0.1);
    }
  });

  it('keeps order across many laps of the lane, a few hundred at a time', () => {
    const h = new Harness();
    const total = SCHEDULED_SLOTS * 3 + 11;
    let written = 0;
    while (written < total) {
      const batchEnd = Math.min(total, written + SCHEDULED_SLOTS - 20);
      for (; written < batchEnd; written++) {
        expect(h.schedule(written * 0.5, written & 0x7f, (written >> 7) & 0x7f)).toBe(true);
      }
      h.stepUntil(() => h.sent.length === written);
    }
    expect(h.sent.map(({ bytes }) => bytes[0] + (bytes[1] << 7))).toEqual(
      Array.from({ length: total }, (_, i) => i),
    );
  });

  it('refuses sends once the lane is full, and releases exactly what it accepted', () => {
    const h = new Harness();
    for (let i = 0; i < SCHEDULED_SLOTS; i++) expect(h.schedule(i, i & 0x7f)).toBe(true);
    expect(h.schedule(1000, 1)).toBe(false);

    h.stepUntil(() => h.sent.length === SCHEDULED_SLOTS);

    expect(h.producer.dropped).toBe(1);
    expect(h.sent.map(({ bytes }) => bytes[0])).toEqual(
      Array.from({ length: SCHEDULED_SLOTS }, (_, i) => i & 0x7f),
    );
  });
});

describe('the immediate lane', () => {
  it('is released before any scheduled packet that is waiting, whatever its timestamp', () => {
    const h = new Harness();
    h.nowMs = 100;
    h.schedule(100, 1);
    h.schedule(100, 2);
    h.immediate(9);
    h.immediate(8);

    h.stepUntil(() => h.sent.length === 4);

    expect(h.sent.map((sent) => sent.bytes)).toEqual([[9], [8], [1], [2]]);
  });

  it('is released when it arrives while the loop is blocked, ahead of the packet it was waiting on', () => {
    const h = new Harness();
    h.schedule(100, 1);
    let placed = false;
    h.onWait = () => {
      if (!placed) {
        placed = true;
        h.immediate(9);
      }
    };

    h.stepUntil(() => h.sent.length === 2);

    expect(h.sent.map((sent) => sent.bytes)).toEqual([[9], [1]]);
    expect(h.sent[0].atMs).toBeLessThan(1);
    expect(h.sent[1].atMs).toBeGreaterThanOrEqual(100);
  });

  it('is released when it arrives while the loop is spinning, without waiting for the packet to fall due', () => {
    const h = new Harness();
    h.schedule(2, 1);
    let placed = false;
    h.onNow = (nowMs) => {
      if (!placed && nowMs >= 1) {
        placed = true;
        h.immediate(9);
      }
    };

    h.stepUntil(() => h.sent.length === 2);

    expect(h.sent.map((sent) => sent.bytes)).toEqual([[9], [1]]);
    expect(h.sent[0].atMs).toBeLessThan(1.1);
    expect(h.sent[1].atMs).toBeGreaterThanOrEqual(2);
  });
});

describe('cancel', () => {
  it('withdraws every scheduled packet not yet released and returns whether there was one', () => {
    const h = new Harness();
    expect(h.producer.cancelScheduled()).toBe(false);
    h.schedule(10, 1);
    h.schedule(5000, 2);
    h.schedule(6000, 3);
    h.stepUntil(() => h.sent.length === 1);

    expect(h.producer.cancelScheduled()).toBe(true);
    h.stepUntil(() => h.producer.pending === 0);
    for (let i = 0; i < 20; i++) h.loop.step();

    expect(h.sent.map((sent) => sent.bytes)).toEqual([[1]]);
    expect(h.producer.cancelScheduled()).toBe(false);
  });

  it('spares the immediate lane and what is sent after it', () => {
    const h = new Harness();
    h.schedule(5000, 1);
    h.immediate(7);
    expect(h.producer.cancelScheduled()).toBe(true);
    h.schedule(20, 2);

    h.stepUntil(() => h.sent.length === 2);

    expect(h.sent.map((sent) => sent.bytes)).toEqual([[7], [2]]);
  });

  it('withdraws a packet when it lands while the loop is spinning towards it', () => {
    const h = new Harness();
    h.schedule(2, 1);
    let cancelled: boolean | undefined;
    h.onNow = (nowMs) => {
      if (cancelled === undefined && nowMs >= 1) cancelled = h.producer.cancelScheduled();
    };

    for (let i = 0; i < 50; i++) h.loop.step();

    expect(cancelled).toBe(true);
    expect(h.sent).toEqual([]);
    expect(h.readings()).toEqual([]);
  });
});

describe('the wait', () => {
  it('waits until the spin window before the next packet', () => {
    const h = new Harness();
    h.schedule(100, 1);

    h.loop.step();

    expect(h.waits).toHaveLength(1);
    expect(h.waits[0]).toBeCloseTo(100 - INITIAL_SPIN_WINDOW_MS, 1);
    expect(h.sent).toEqual([]);
  });

  it('waits for no more than the idle limit with nothing scheduled, and wakes at once for a send', () => {
    const h = new Harness();
    h.loop.step();
    expect(h.waits).toEqual([IDLE_WAIT_MS]);

    h.onWait = () => {
      h.immediate(1);
    };
    const before = h.nowMs;
    h.loop.step();
    h.loop.step();
    expect(h.sent).toHaveLength(1);
    expect(h.nowMs - before).toBeLessThan(1);
  });
});

describe('closing', () => {
  it('flushes what is in the immediate lane and abandons what is scheduled', () => {
    const h = new Harness();
    h.immediate(1);
    h.schedule(5000, 2);
    h.producer.close();

    expect(h.loop.step()).toBe(false);

    expect(h.sent.map((sent) => sent.bytes)).toEqual([[1]]);
    expect(h.waits).toEqual([]);
  });

  it('wakes a loop that is blocked, which then stops', () => {
    const h = new Harness();
    h.schedule(5000, 1);
    h.onWait = () => h.producer.close();

    expect(h.loop.step()).toBe(true);
    expect(h.loop.step()).toBe(false);
    expect(h.sent).toEqual([]);
  });
});

describe('the adaptive spin window', () => {
  /**
   * Makes `waits` coarse waits against a packet that is never due: the clock goes back to the start
   * before each, since a wait moves it by the whole of what it asked for.
   */
  function waitCoarsely(h: Harness, waits: number): void {
    for (let i = 0; i < waits; i++) {
      const before = h.waits.length;
      h.nowMs = 0;
      h.loop.step();
      expect(h.waits).toHaveLength(before + 1);
    }
  }

  it('starts at three milliseconds', () => {
    expect(new Harness().loop.spinWindowMs).toBe(3);
  });

  it('widens to the worst recent overshoot plus half a millisecond, and no further than 17', () => {
    const h = new Harness();
    h.schedule(1e9, 1);

    h.overshootMs = 6;
    waitCoarsely(h, 3);
    expect(h.loop.spinWindowMs).toBeCloseTo(6.5, 1);

    h.overshootMs = 40;
    waitCoarsely(h, 1);
    expect(h.loop.spinWindowMs).toBe(MAX_SPIN_WINDOW_MS);
  });

  it('settles back once the overshoots stop, but no lower than a millisecond and a half', () => {
    const h = new Harness();
    h.schedule(1e9, 1);
    h.overshootMs = 9;
    waitCoarsely(h, 5);
    expect(h.loop.spinWindowMs).toBeGreaterThan(9);

    h.overshootMs = 0.1;
    waitCoarsely(h, OVERSHOOT_MEMORY);

    expect(h.loop.spinWindowMs).toBe(MIN_SPIN_WINDOW_MS);
  });

  it('keeps the wide window for as long as the last waits still include the worst one', () => {
    const h = new Harness();
    h.schedule(1e9, 1);
    h.overshootMs = 9;
    waitCoarsely(h, 1);
    h.overshootMs = 0.1;

    waitCoarsely(h, OVERSHOOT_MEMORY - 1);
    expect(h.loop.spinWindowMs).toBeGreaterThan(9);

    waitCoarsely(h, 1);
    expect(h.loop.spinWindowMs).toBe(MIN_SPIN_WINDOW_MS);
  });

  it('moves the end of the next wait with it, so a coarse wait is not carried past a due packet', () => {
    const h = new Harness();
    h.schedule(1e9, 1);
    h.overshootMs = 10;
    waitCoarsely(h, 2);
    const window = h.loop.spinWindowMs;

    h.overshootMs = 0;
    h.nowMs = 1e9 - 500;
    h.loop.step();

    expect(h.waits.at(-1)).toBeCloseTo(500 - window, 0);
  });

  it('takes no sample from a wait that a send cut short', () => {
    const h = new Harness();
    h.schedule(1e9, 1);
    h.overshootMs = 12;
    h.onWait = () => {
      h.immediate(1);
    };
    for (let i = 0; i < IMMEDIATE_SLOTS; i++) h.loop.step();

    expect(h.loop.spinWindowMs).toBe(INITIAL_SPIN_WINDOW_MS);
  });
});
