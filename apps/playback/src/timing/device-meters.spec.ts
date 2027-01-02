import { describe, expect, it } from 'vitest';
import type { OpenDevice } from '../devices/device-manager.js';
import type { HeardStart } from '../engine/index.js';
import { FakeTime, aDevice } from '../testing/doubles.js';
import { createDeviceMeters } from './device-meters.js';

const FRAME_MS = 20;

/** An open device whose port releases what the spec says, when the spec says. */
function aPort(id: string) {
  const queued: (readonly [timestampMs: number, releasedAtMs: number])[] = [];
  const open = {
    device: aDevice({ id }),
    port: {
      drainReleases(onRelease: (timestampMs: number, releasedAtMs: number) => void): number {
        const released = queued.splice(0);
        for (const [timestampMs, releasedAtMs] of released) onRelease(timestampMs, releasedAtMs);
        return released.length;
      },
    },
  } as unknown as OpenDevice;
  return {
    open,
    release(timestampMs: number, releasedAtMs = timestampMs): void {
      queued.push([timestampMs, releasedAtMs]);
    },
    /** A frame every 20 ms from `fromMs` up to `toMs`, each released on time. */
    stream(fromMs: number, toMs: number): void {
      for (let at = fromMs; at <= toMs; at += FRAME_MS) this.release(at);
    },
  };
}

function setup() {
  const time = new FakeTime();
  const first = aPort('dev-1');
  const second = aPort('dev-2');
  const cpu = { user: 0, system: 0 };
  const meters = createDeviceMeters({
    open: () => [first.open, second.open],
    cpuUsage: () => ({ ...cpu }),
    time,
  });
  /** A start on `dev-1` that had a line at `lineAtMs`. */
  const launch = (lineAtMs: number | null, landsAtMs = lineAtMs ?? 0): HeardStart => ({
    device: 'dev-1',
    lineAtMs,
    landsAtMs,
    frameMs: FRAME_MS,
  });
  return { time, first, second, cpu, meters, launch };
}

describe('createDeviceMeters', () => {
  it('reports the worst of every device and the sum of late frames and releases', () => {
    const { first, second, meters } = setup();
    first.stream(1000, 1060);
    first.release(1080, 1089);
    second.stream(1000, 1040);
    second.release(1060, 1092);
    second.release(1080, 1094);

    const { frames, lates } = meters.drain();
    expect(frames).toBe(10);
    expect(lates).toEqual([9, 32, 14]);
    expect(meters.snapshot()).toMatchObject({
      worstGapMs: 52,
      driftMs: 14,
      lateFrames: 3,
      released: 10,
    });
  });

  it('counts no gap across a stream that stops and starts', () => {
    const { first, meters } = setup();
    first.stream(1000, 1100);
    meters.drain();
    first.stream(1600, 1700);
    meters.drain();
    expect(meters.snapshot()).toMatchObject({ worstGapMs: 20, jitterMs: 0, released: 12 });
  });

  it('starts the figures again after 2 s of silence on every device, and not while one plays', () => {
    const { first, second, meters } = setup();
    first.release(1000);
    first.release(1020, 1030);
    second.stream(1000, 4000);
    meters.drain();
    first.release(4020);
    second.release(4020);
    meters.drain();
    expect(meters.snapshot().lateFrames).toBe(1);

    first.stream(6100, 6140);
    meters.drain();
    expect(meters.snapshot()).toMatchObject({ lateFrames: 0, released: 3 });
  });

  it('measures a launch whose landing was released before it was reported', () => {
    const { time, first, meters, launch } = setup();
    first.release(980);
    first.release(1000, 1003);
    first.release(1020);
    time.ms = 1030;
    meters.drain();
    meters.launched(launch(996, 1000));
    expect(meters.snapshot()).toMatchObject({
      launches: 1,
      worstLaunchMs: 7,
      worstLaunchFrames: 7 / FRAME_MS,
    });
  });

  it('measures a launch whose landing is released later, early or late, keeping the worst', () => {
    const { time, first, meters, launch } = setup();
    first.release(960);
    meters.drain();
    meters.launched(launch(1012, 1000));
    expect(meters.snapshot().launches).toBe(0);
    // The frame before the landing is within half a frame too: the nearer one is the landing.
    first.release(991);
    first.release(1000, 1001);
    time.ms = 1010;
    meters.drain();
    expect(meters.snapshot()).toMatchObject({ launches: 1, worstLaunchMs: 11 });

    meters.launched(launch(1060));
    first.release(1060, 1062);
    time.ms = 1070;
    meters.drain();
    expect(meters.snapshot()).toMatchObject({ launches: 2, worstLaunchMs: 11 });
  });

  it('counts a launch whose frame never came as a second off, once the second has passed', () => {
    const { time, first, meters, launch } = setup();
    meters.launched(launch(1000));
    first.release(940);
    first.release(1040);
    time.ms = 1999;
    meters.drain();
    expect(meters.snapshot().launches).toBe(0);
    time.ms = 2000;
    meters.drain();
    expect(meters.snapshot()).toMatchObject({
      launches: 1,
      worstLaunchMs: 1000,
      worstLaunchFrames: 1000 / FRAME_MS,
    });
  });

  it('does not count a start that had no line to make', () => {
    const { time, meters, launch } = setup();
    meters.launched(launch(null, 1000));
    time.ms = 5000;
    meters.drain();
    expect(meters.snapshot().launches).toBe(0);
  });

  it('forgets its figures, and the launches it still waits for, on reset', () => {
    const { time, first, meters, launch } = setup();
    first.release(1000, 1020);
    first.release(1020, 1040);
    meters.drain();
    meters.launched(launch(1100));
    meters.reset();
    time.ms = 3000;
    meters.drain();
    expect(meters.snapshot()).toMatchObject({ released: 0, lateFrames: 0, launches: 0 });
  });

  it('says how many cores were kept busy since the last report', () => {
    const { time, cpu, meters } = setup();
    time.ms += 500;
    cpu.user = 600_000;
    cpu.system = 150_000;
    expect(meters.snapshot().cores).toBeCloseTo(1.5);
    time.ms += 250;
    cpu.user += 50_000;
    expect(meters.snapshot().cores).toBeCloseTo(0.2);
  });
});
