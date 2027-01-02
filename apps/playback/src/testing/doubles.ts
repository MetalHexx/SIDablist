import { availableParallelism } from 'node:os';
import type { Device } from '@live-sid/core';
import { milliseconds, type TimeSource } from '@sidablist/core';
import type { Wake } from '@sidablist/dj';
import {
  MidiOutputInUseError,
  MidiOutputMissingError,
  type MidiSystem,
  type NodeMidiPort,
  type NodeMidiPortOptions,
} from '@sidablist/node-midi';
import type { PlaybackTimers } from '../runtime/timers.js';
import { createWorkPool, type WorkPool } from '../work/work-pool.js';

/** Spec-only. Time that moves when a spec says so. */
export class FakeTime implements TimeSource {
  ms = 1000;

  now(): ReturnType<TimeSource['now']> {
    return milliseconds(this.ms);
  }
}

/** Spec-only. A wake the spec fires by hand. */
export class ManualWake implements Wake {
  periodUs: number | null = null;
  private callback: (() => void) | null = null;

  start(periodUs: number, onWake: () => void): void {
    this.periodUs = periodUs;
    this.callback = onWake;
  }

  stop(): void {
    this.periodUs = null;
    this.callback = null;
  }

  fire(): void {
    this.callback?.();
  }
}

/** Spec-only. Interval timers a spec fires by hand, by period. */
export class ManualTimers implements PlaybackTimers {
  private next = 1;
  private readonly active = new Map<number, { fn: () => void; ms: number }>();

  setInterval(fn: () => void, ms: number): unknown {
    const handle = this.next++;
    this.active.set(handle, { fn, ms });
    return handle;
  }

  clearInterval(handle: unknown): void {
    this.active.delete(handle as number);
  }

  /** Runs every interval of this period once. */
  fire(ms: number): void {
    for (const timer of [...this.active.values()]) if (timer.ms === ms) timer.fn();
  }

  running(ms: number): number {
    return [...this.active.values()].filter((timer) => timer.ms === ms).length;
  }
}

export interface SentPacket {
  readonly bytes: readonly number[];
  readonly timestampMs: number | undefined;
  /** When it reaches the wire: its timestamp, or, sent at once, when it was sent. */
  readonly atMs: number;
}

/**
 * Spec-only. A port that records what it is sent. A scheduled packet is "released" at its
 * timestamp, or at the moment it was sent if that has already passed, as a release thread would;
 * `cancelPending` withdraws the ones not yet released, so they never count as sent.
 */
export class DoublePort implements NodeMidiPort {
  readonly portId: string;
  readonly supportsCancel = true as const;
  readonly pending = 0;
  readonly dropped = 0;
  readonly sent: SentPacket[] = [];
  closed = false;
  private releases: { packet: SentPacket; timestampMs: number; releasedAtMs: number }[] = [];

  constructor(
    readonly name: string,
    private readonly time: TimeSource,
    private readonly options: NodeMidiPortOptions,
  ) {
    this.portId = name;
  }

  send(bytes: Uint8Array, timestampMs?: number): void {
    if (this.closed) return;
    const atMs = timestampMs ?? this.time.now();
    const packet: SentPacket = { bytes: Array.from(bytes), timestampMs, atMs };
    this.sent.push(packet);
    if (timestampMs !== undefined) {
      this.releases.push({
        packet,
        timestampMs,
        releasedAtMs: Math.max(timestampMs, this.time.now()),
      });
    }
  }

  cancelPending(): boolean {
    const now = this.time.now();
    const withdrawn = this.releases.filter((release) => release.releasedAtMs > now);
    if (withdrawn.length === 0) return false;
    this.releases = this.releases.filter((release) => release.releasedAtMs <= now);
    for (const { packet } of withdrawn) this.sent.splice(this.sent.indexOf(packet), 1);
    return true;
  }

  drainReleases(onRelease: (timestampMs: number, releasedAtMs: number) => void): number {
    const now = this.time.now();
    const released = this.releases.filter((release) => release.releasedAtMs <= now);
    this.releases = this.releases.filter((release) => release.releasedAtMs > now);
    for (const release of released) onRelease(release.timestampMs, release.releasedAtMs);
    return released.length;
  }

  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }

  /** The output failed while open. */
  fail(message = 'unplugged'): void {
    this.options.onFailure?.(new Error(message));
  }

  /** The ASID message kind of every packet sent, in order. */
  kinds(): number[] {
    return this.sent.map((packet) => packet.bytes[2]);
  }

  /** Packets whose ASID message kind is `kind`. */
  packets(kind: number): SentPacket[] {
    return this.sent.filter((packet) => packet.bytes[2] === kind);
  }
}

/** Spec-only. An in-memory `MidiSystem`: outputs plugged by hand, ports that only record. */
export class DoubleMidi implements MidiSystem {
  readonly listingFailed = false;
  readonly ports: DoublePort[] = [];
  private outputs: string[];
  private readonly inUse = new Set<string>();
  private readonly watchers = new Set<(outputs: readonly string[]) => void>();

  constructor(
    private readonly time: TimeSource,
    outputs: readonly string[] = [],
  ) {
    this.outputs = [...outputs];
  }

  listOutputs(): readonly string[] {
    return [...this.outputs];
  }

  watchOutputs(onChange: (outputs: readonly string[]) => void): () => void {
    this.watchers.add(onChange);
    return () => this.watchers.delete(onChange);
  }

  open(name: string, options: NodeMidiPortOptions): Promise<NodeMidiPort> {
    if (!this.outputs.includes(name)) {
      return Promise.reject(new MidiOutputMissingError(`no MIDI output is named "${name}"`));
    }
    if (this.inUse.has(name)) {
      return Promise.reject(new MidiOutputInUseError(`MIDI output "${name}" is in use`));
    }
    const port = new DoublePort(name, this.time, options);
    this.ports.push(port);
    return Promise.resolve(port);
  }

  plug(name: string): void {
    if (!this.outputs.includes(name)) this.set([...this.outputs, name]);
  }

  unplug(name: string): void {
    this.set(this.outputs.filter((output) => output !== name));
  }

  setInUse(name: string, inUse: boolean): void {
    if (inUse) this.inUse.add(name);
    else this.inUse.delete(name);
  }

  /** The ports opened on `name`, newest last. */
  portsOn(name: string): DoublePort[] {
    return this.ports.filter((port) => port.name === name);
  }

  private set(outputs: string[]): void {
    this.outputs = outputs;
    for (const watcher of [...this.watchers]) watcher(this.listOutputs());
  }
}

export function aDevice(overrides: Partial<Device> = {}): Device {
  return {
    id: 'dev-1',
    output: 'TeensyROM',
    name: 'My C64',
    type: 'teensyrom',
    clock: 'pal',
    chips: ['6581'],
    on: true,
    ...overrides,
  };
}

/**
 * Spec-only. The work pool over the built `dist/analysis.worker.js`: its opening thread starts at
 * once. `pnpm test` builds first.
 */
export function aWorkPool(): WorkPool {
  return createWorkPool({
    workerUrl: new URL('../../dist/analysis.worker.js', import.meta.url),
    cores: availableParallelism(),
  });
}

/** Lets the microtasks a link hop or an open promise leaves behind run. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
