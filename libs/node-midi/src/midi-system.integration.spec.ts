import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import type { TimeSource } from '@sidablist/core';
import { milliseconds } from '@sidablist/core';
import { MidiOutputInUseError, MidiOutputMissingError } from './errors.js';
import { createFakeMidiSystem } from './midi-system.js';
import type { NodeMidiPort } from './node-midi-port.js';

// The release thread runs compiled JS, and under Vitest the default URL resolves into `src/`.
const workerUrl = new URL('../dist/release/release.worker.js', import.meta.url);

/**
 * A caller's timeline that is not the thread's own clock: an arbitrary offset from it, as the
 * sink's `TimeSource` is. A conversion that left the offset out would show up against it.
 */
const CALLER_OFFSET_MS = 7_654_321;
const time: TimeSource = { now: () => milliseconds(performance.now() + CALLER_OFFSET_MS) };

const PACKET = Uint8Array.from([0xf0, 0x2d, 0x4e, 0x01, 0x02, 0xf7]);
/** Room for the conversion's rounding and the thread's own timing noise; far under any real offset error. */
const CLOCK_TOLERANCE_MS = 0.1;

const open: NodeMidiPort[] = [];

afterEach(async () => {
  await Promise.all(open.splice(0).map((port) => port.close()));
});

async function openFake(name = 'fake', clock: TimeSource = time): Promise<NodeMidiPort> {
  const system = createFakeMidiSystem([{ name }], { workerUrl });
  const port = await system.open(name, { time: clock });
  open.push(port);
  return port;
}

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Drains the port until `done` or `timeoutMs`, with the caller's clock read at each drain. */
async function drainUntil(
  port: NodeMidiPort,
  done: () => boolean,
  timeoutMs: number,
  onReading: (timestampMs: number, releasedAtMs: number, drainedAtMs: number) => void = () =>
    undefined,
): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!done() && performance.now() < deadline) {
    port.drainReleases((timestampMs, releasedAtMs) =>
      onReading(timestampMs, releasedAtMs, time.now()),
    );
    await nextTurn();
  }
}

function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
}

const median = (values: number[]): number => percentile(values, 0.5);

describe('releasing scheduled packets in real time', () => {
  it('releases a hundred packets 20 ms apart in order, on time, on the caller’s clock', async () => {
    const port = await openFake();
    const first = time.now() + 100;
    const timestamps = Array.from({ length: 100 }, (_, i) => first + i * 20);
    for (const timestampMs of timestamps) port.send(PACKET, timestampMs);

    const released: number[] = [];
    const lateness: number[] = [];
    const behind: number[] = [];
    let ahead = 0;
    await drainUntil(
      port,
      () => released.length === timestamps.length,
      5_000,
      (timestampMs, releasedAtMs, drainedAtMs) => {
        released.push(timestampMs);
        lateness.push(releasedAtMs - timestampMs);
        behind.push(drainedAtMs - releasedAtMs);
        // A clock running ahead of the caller's would stamp a release with a time not yet come.
        if (releasedAtMs > drainedAtMs + CLOCK_TOLERANCE_MS) ahead++;
      },
    );

    expect(released).toEqual(timestamps);
    expect(Math.min(...lateness)).toBeGreaterThanOrEqual(0);
    // A healthy release is a fraction of a millisecond late. A spin that has broken falls back to
    // the wake's own granularity (up to a Windows tick, 15.6 ms), which the 95th percentile sees and
    // the median would not. The worst few releases are left out: a scheduler stall on a busy host
    // would fail it with nothing wrong in the code.
    expect(median(lateness)).toBeLessThan(5);
    expect(percentile(lateness, 0.95)).toBeLessThan(15);
    // The thread decides and records on its own converted clock, so lateness alone cannot show a
    // constant error in it. The caller's clock, read as each reading is drained, does.
    expect(ahead).toBe(0);
    expect(median(behind)).toBeLessThan(5);
    expect(port.dropped).toBe(0);
    expect(port.pending).toBe(0);
  }, 15_000);
});

describe('the clock taken at open', () => {
  it('stays the caller’s when the thread is held between the two clock readings', async () => {
    // What a collection or a busy host does: the first reading of the caller's clock comes late.
    let held = false;
    const stalling: TimeSource = {
      now: () => {
        if (!held) {
          held = true;
          const until = performance.now() + 5;
          while (performance.now() < until);
        }
        return time.now();
      },
    };
    const port = await openFake('fake', stalling);
    port.send(PACKET, time.now() + 20);

    let ahead: number | null = null;
    await drainUntil(
      port,
      () => ahead !== null,
      2_000,
      (_timestampMs, releasedAtMs, drainedAtMs) => {
        ahead = releasedAtMs - drainedAtMs;
      },
    );

    expect(ahead).not.toBeNull();
    expect(ahead).toBeLessThanOrEqual(CLOCK_TOLERANCE_MS);
  });
});

describe('cancel', () => {
  it('withdraws what has not been released and nothing that has', async () => {
    const port = await openFake();
    const releasedFirst: number[] = [];
    port.send(PACKET, time.now() + 20);
    port.send(PACKET, time.now() + 60_000);
    port.send(PACKET, time.now() + 60_000);

    await drainUntil(
      port,
      () => releasedFirst.length === 1,
      2_000,
      (timestampMs) => releasedFirst.push(timestampMs),
    );
    expect(releasedFirst).toHaveLength(1);
    expect(port.pending).toBe(2);

    expect(port.cancelPending()).toBe(true);
    await drainUntil(port, () => port.pending === 0, 2_000);
    expect(port.pending).toBe(0);
    expect(port.cancelPending()).toBe(false);

    const afterwards: number[] = [];
    port.send(PACKET, time.now() + 20);
    await drainUntil(
      port,
      () => afterwards.length === 1,
      2_000,
      (timestampMs) => afterwards.push(timestampMs),
    );
    expect(afterwards).toHaveLength(1);
    expect(port.drainReleases(() => undefined)).toBe(0);
  }, 15_000);

  it('leaves the immediate lane alone: an immediate packet sent before a cancel is still released', async () => {
    const port = await openFake();
    port.send(PACKET, time.now() + 60_000);
    port.send(PACKET);
    expect(port.pending).toBe(2);

    expect(port.cancelPending()).toBe(true);
    await drainUntil(port, () => port.pending === 0, 2_000);

    expect(port.pending).toBe(0);
    expect(port.dropped).toBe(0);
  });
});

describe('closing', () => {
  it('resolves, drops what was scheduled, and ignores later sends', async () => {
    const port = await openFake();
    const timestampMs = time.now() + 100;
    port.send(PACKET, timestampMs);

    await port.close();
    port.send(PACKET, time.now());
    port.send(PACKET);

    expect(port.cancelPending()).toBe(false);
    expect(port.drainReleases(() => undefined)).toBe(0);
    await expect(port.close()).resolves.toBeUndefined();
  });
});

describe('a host that never closes its port', () => {
  it('still exits: the release thread does not keep the process alive', () => {
    // One line, since a newline in a `-e` argument does not survive Windows' command line; and no
    // `--input-type`, which a worker thread inherits from its parent and refuses.
    const script = [
      `import(process.env.NODE_MIDI_INDEX).then(async ({ createFakeMidiSystem }) => {`,
      `const time = { now: () => performance.now() };`,
      `const system = createFakeMidiSystem([{ name: 'A' }], { workerUrl: new URL(process.env.NODE_MIDI_WORKER) });`,
      `const port = await system.open('A', { time });`,
      `port.send(new Uint8Array([1, 2, 3]), time.now() + 60000);`,
      `})`,
    ].join(' ');

    const result = spawnSync(process.execPath, ['-e', script], {
      encoding: 'utf8',
      timeout: 20_000,
      env: {
        ...process.env,
        NODE_MIDI_INDEX: new URL('../dist/index.js', import.meta.url).href,
        NODE_MIDI_WORKER: workerUrl.href,
      },
    });

    expect(result.error).toBeUndefined();
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  }, 30_000);
});

describe('opening', () => {
  it('rejects MidiOutputInUseError for an output another program holds', async () => {
    const system = createFakeMidiSystem([{ name: 'busy', inUse: true }], { workerUrl });

    await expect(system.open('busy', { time })).rejects.toBeInstanceOf(MidiOutputInUseError);
  });

  it('rejects MidiOutputMissingError for an output that is not listed, or has been unplugged', async () => {
    const system = createFakeMidiSystem([{ name: 'A' }], { workerUrl });
    await expect(system.open('B', { time })).rejects.toBeInstanceOf(MidiOutputMissingError);

    system.setOutputs([]);
    await expect(system.open('A', { time })).rejects.toBeInstanceOf(MidiOutputMissingError);
  });

  it('rejects a plain error when the release thread cannot start', async () => {
    const system = createFakeMidiSystem([{ name: 'A' }], {
      workerUrl: new URL('../dist/release/not-there.worker.js', import.meta.url),
    });

    const failure = await system.open('A', { time }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(MidiOutputMissingError);
    expect(failure).not.toBeInstanceOf(MidiOutputInUseError);
  });

  it('opens the name and exposes it as both name and portId', async () => {
    const port = await openFake('Some Synth');

    expect(port.name).toBe('Some Synth');
    expect(port.portId).toBe('Some Synth');
    expect(port.supportsCancel).toBe(true);
  });
});

describe('a system that is watched', () => {
  it('sees a plug and an unplug', async () => {
    const system = createFakeMidiSystem([{ name: 'A' }]);
    const seen: (readonly string[])[] = [];
    const stop = system.watchOutputs((outputs) => seen.push(outputs), { intervalMs: 5 });

    system.setOutputs([{ name: 'A' }, { name: 'B' }]);
    await waitFor(() => seen.length === 1);
    system.setOutputs([{ name: 'B' }]);
    await waitFor(() => seen.length === 2);
    stop();

    expect(seen).toEqual([['A', 'B'], ['B']]);
  });
});

async function waitFor(condition: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition() && performance.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

describe('an output that fails while open', () => {
  /** A release thread that opens and then does what `body` says, in place of the real one. */
  function stubWorker(body: string): URL {
    const source = `import { parentPort } from 'node:worker_threads';\n${body}`;
    return new URL(`data:text/javascript,${encodeURIComponent(source)}`);
  }

  it('is reported once through onFailure, after which sends are ignored and close still resolves', async () => {
    const failures: Error[] = [];
    const system = createFakeMidiSystem([{ name: 'A' }], {
      workerUrl: stubWorker(
        `parentPort.postMessage({ type: 'opened' });\n` +
          `parentPort.postMessage({ type: 'output-failed', message: 'unplugged mid-send' });`,
      ),
    });
    const port = await system.open('A', { time, onFailure: (error) => failures.push(error) });
    open.push(port);

    await waitFor(() => failures.length > 0);
    await port.close();

    expect(failures).toHaveLength(1);
    expect(failures[0].message).toBe('unplugged mid-send');
    port.send(PACKET);
    expect(port.pending).toBe(0);
  });

  it('is reported when the release thread dies without saying why', async () => {
    const failures: Error[] = [];
    const system = createFakeMidiSystem([{ name: 'A' }], {
      workerUrl: stubWorker(`parentPort.postMessage({ type: 'opened' });`),
    });
    const port = await system.open('A', { time, onFailure: (error) => failures.push(error) });
    open.push(port);

    await waitFor(() => failures.length > 0);

    expect(failures).toHaveLength(1);
  });
});
