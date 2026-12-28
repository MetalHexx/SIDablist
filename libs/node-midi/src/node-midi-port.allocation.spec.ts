import { afterEach, describe, expect, it } from 'vitest';
import type { EngineLog, TimeSource } from '@sidablist/core';
import { milliseconds } from '@sidablist/core';
import { createFakeMidiSystem } from './midi-system.js';
import type { NodeMidiPort } from './node-midi-port.js';
import { ALLOCATION_NOISE_BYTES, measureAllocation } from './measure-allocation.js';

// The release thread runs compiled JS, and under Vitest the default URL resolves into `src/`.
const workerUrl = new URL('../dist/release/release.worker.js', import.meta.url);
const SENDS = 10_000;
const FAR_FUTURE_MS = 1e9;

const time: TimeSource = { now: () => milliseconds(performance.now()) };
const warnings: string[] = [];
const log: EngineLog = { warn: (message) => warnings.push(message), error: () => undefined };

let port: NodeMidiPort | undefined;

afterEach(async () => {
  await port?.close();
  port = undefined;
  warnings.length = 0;
});

async function openPort(): Promise<NodeMidiPort> {
  const system = createFakeMidiSystem([{ name: 'fake' }], { workerUrl });
  port = await system.open('fake', { time, log });
  return port;
}

describe('a port on the send path', () => {
  it('allocates nothing across scheduled sends, immediate sends and cancels, whether or not the lanes are full', async () => {
    const open = await openPort();
    const packet = Uint8Array.from([0xf0, 0x2d, 0x4e, 0x01, 0x02, 0x03, 0x04, 0x05, 0xf7]);

    // Int32, not Float64: adding into it allocates nothing even before the loop is optimised.
    const seen = new Int32Array(1);

    // Never due, so the scheduled lane fills until a cancel clears it; some sends meet a full lane.
    const sends = (): void => {
      for (let i = 0; i < SENDS; i++) {
        open.send(packet, FAR_FUTURE_MS + (i & 63));
        if ((i & 7) === 0) open.send(packet);
        if ((i & 255) === 255) open.cancelPending();
        seen[0] += open.pending + open.dropped;
      }
    };

    const { heapGrowthBytes, scavenges } = await measureAllocation(sends);

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes).toBeLessThan(ALLOCATION_NOISE_BYTES);
    // The warning for a full lane is the one allocation a send may make, once.
    expect(warnings.length).toBeLessThanOrEqual(1);
    expect(seen[0]).toBeGreaterThan(0);
  });

  it('allocates nothing draining releases', async () => {
    const open = await openPort();
    const packet = Uint8Array.from([0xf0, 0x2d, 0x4e, 0xf7]);
    const lateness = new Float64Array(2);
    const onRelease = (timestampMs: number, releasedAtMs: number): void => {
      lateness[0] += releasedAtMs - timestampMs;
      lateness[1]++;
    };

    // Stamped in the past, so each is released at once and leaves a reading behind.
    const drain = (): void => {
      for (let i = 0; i < 50; i++) open.send(packet, -1);
      for (let spin = 0; open.pending > 0 && spin < 5_000_000; spin++)
        open.drainReleases(onRelease);
      open.drainReleases(onRelease);
    };

    const { heapGrowthBytes, scavenges } = await measureAllocation(drain, { warmup: 20 });

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes).toBeLessThan(ALLOCATION_NOISE_BYTES);
    expect(lateness[1]).toBeGreaterThan(0);
  });
});
