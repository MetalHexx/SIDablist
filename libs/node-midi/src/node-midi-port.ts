import { Worker } from 'node:worker_threads';
import type { MidiOutputPort } from '@sidablist/asid';
import type { EngineLog, TimeSource } from '@sidablist/core';
import { MidiOutputInUseError, MidiOutputMissingError } from './errors.js';
import { createLaneMemory, LaneProducer } from './release/lanes.js';
import type { ReleaseWorkerData, ReleaseWorkerMessage, WorkerBackend } from './release/protocol.js';

export interface NodeMidiPortOptions {
  /** The timeline `send`'s timestamps are on: the sink's `TimeSource`. */
  readonly time: TimeSource;
  readonly log?: EngineLog;
  /** The output failed while open (unplugged mid-send). Called once; the port then ignores sends. */
  readonly onFailure?: (error: Error) => void;
}

/**
 * A `MidiOutputPort` over a native output, released by a thread of its own. `send` copies the
 * packet into shared memory and wakes that thread, which puts each scheduled packet on the wire
 * at its timestamp: plain Windows MIDI has no scheduler of its own.
 */
export interface NodeMidiPort extends MidiOutputPort {
  /** The output's name; also `portId`. */
  readonly name: string;
  readonly supportsCancel: true;
  /** Packets accepted and not yet released. */
  readonly pending: number;
  /** Sends refused because a lane was full. */
  readonly dropped: number;
  /**
   * Hands each scheduled release recorded since the last call to `onRelease`, oldest first, and
   * returns how many. Both times are on the `TimeSource`'s timeline. Allocates nothing.
   */
  drainReleases(onRelease: (timestampMs: number, releasedAtMs: number) => void): number;
  /** Releases the output at once, dropping what is still scheduled. Later sends are ignored. Idempotent. */
  close(): Promise<void>;
}

export interface OpenRequest {
  readonly name: string;
  readonly backend: WorkerBackend;
  readonly workerUrl: URL;
  readonly options: NodeMidiPortOptions;
}

const openPorts = new Set<ReleaseThreadPort>();
let exitHookInstalled = false;

/** A best effort at a clean release if the host exits without closing; the OS frees the device regardless. */
function trackOpenPort(port: ReleaseThreadPort): void {
  openPorts.add(port);
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once('exit', () => {
    for (const open of openPorts) void open.close();
  });
}

class ReleaseThreadPort implements NodeMidiPort {
  readonly supportsCancel = true as const;
  readonly portId: string;
  private readonly lanes: LaneProducer;
  private readonly exited: Promise<void>;
  private state: 'open' | 'closed' | 'failed' = 'open';
  private warnedFull = false;

  constructor(
    readonly name: string,
    private readonly worker: Worker,
    memory: SharedArrayBuffer,
    private readonly options: NodeMidiPortOptions,
  ) {
    this.portId = name;
    this.lanes = new LaneProducer(memory);
    this.exited = new Promise((resolve) => {
      worker.once('exit', () => {
        this.fail(new Error('the release thread exited'));
        resolve();
      });
    });
    worker.on('message', (message: ReleaseWorkerMessage) => {
      if (message.type === 'output-failed') this.fail(new Error(message.message));
    });
    worker.on('error', (error) => this.fail(error));
    // The thread lives to serve sends, not to keep the host running; close() takes the reference back.
    worker.unref();
    trackOpenPort(this);
  }

  get pending(): number {
    return this.lanes.pending;
  }

  get dropped(): number {
    return this.lanes.dropped;
  }

  send(bytes: Uint8Array, timestampMs?: number): void {
    if (this.state !== 'open') return;
    // NaN is no moment at all, and the release thread would wait on it for good: send it at once.
    const accepted =
      timestampMs === undefined || timestampMs !== timestampMs
        ? this.lanes.writeImmediate(bytes)
        : this.lanes.writeScheduled(bytes, timestampMs);
    if (!accepted && !this.warnedFull) {
      this.warnedFull = true;
      this.options.log?.warn(
        `MIDI output "${this.name}": a send was dropped because the release thread is behind`,
      );
    }
  }

  cancelPending(): boolean {
    return this.state === 'open' && this.lanes.cancelScheduled();
  }

  drainReleases(onRelease: (timestampMs: number, releasedAtMs: number) => void): number {
    return this.lanes.drainReadings(onRelease);
  }

  close(): Promise<void> {
    if (this.state === 'open') this.state = 'closed';
    openPorts.delete(this);
    this.lanes.close();
    this.worker.ref();
    return this.exited;
  }

  private fail(error: Error): void {
    if (this.state !== 'open') return;
    this.state = 'failed';
    openPorts.delete(this);
    this.options.onFailure?.(error);
  }
}

/**
 * The caller's clock minus this thread's, from the closest of a few pairs of readings. A pause
 * between the two would shift every release of the port by its length for as long as it stays open,
 * and nothing the release thread measures would show it.
 */
function callerOffsetMs(time: TimeSource): number {
  let offsetMs = 0;
  let closestMs = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 5; i++) {
    const beforeMs = performance.now();
    const callerMs = time.now();
    const afterMs = performance.now();
    if (afterMs - beforeMs < closestMs) {
      closestMs = afterMs - beforeMs;
      offsetMs = callerMs - (beforeMs + afterMs) / 2;
    }
  }
  return offsetMs;
}

/**
 * Starts a release thread, has it open the named output, and resolves with the port once it has.
 * Rejects `MidiOutputInUseError` when the output refuses to open, `MidiOutputMissingError` when it
 * is gone by the time the thread looks, and a plain `Error` when the thread cannot run at all.
 */
export function openNodeMidiPort(request: OpenRequest): Promise<NodeMidiPort> {
  const { name, backend, workerUrl, options } = request;
  return new Promise((resolve, reject) => {
    const memory = createLaneMemory();
    const workerData: ReleaseWorkerData = {
      memory,
      name,
      backend,
      mainTimeOrigin: performance.timeOrigin,
      timeOffsetMs: callerOffsetMs(options.time),
    };
    const worker = new Worker(workerUrl, { workerData });

    function settle(): void {
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
    }
    function onMessage(message: ReleaseWorkerMessage): void {
      if (message.type === 'opened') {
        settle();
        resolve(new ReleaseThreadPort(name, worker, memory, options));
      } else if (message.type === 'open-failed') {
        settle();
        reject(
          message.reason === 'in-use'
            ? new MidiOutputInUseError(`MIDI output "${name}" is in use: ${message.message}`)
            : new MidiOutputMissingError(
                `MIDI output "${name}" cannot be opened: ${message.message}`,
              ),
        );
      }
    }
    function onError(error: Error): void {
      settle();
      reject(error);
    }
    function onExit(): void {
      settle();
      reject(new Error(`the release thread for MIDI output "${name}" exited before it opened`));
    }
    worker.on('message', onMessage);
    worker.on('error', onError);
    worker.on('exit', onExit);
  });
}
