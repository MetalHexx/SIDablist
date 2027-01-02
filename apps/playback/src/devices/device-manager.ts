import type { Device, DeviceId, DeviceState, DeviceStateEntry } from '@live-sid/core';
import { createAsidSink, type AsidSink } from '@sidablist/asid';
import { milliseconds, type EngineLog, type TimeSource } from '@sidablist/core';
import {
  MidiOutputInUseError,
  MidiOutputMissingError,
  type MidiSystem,
  type NodeMidiPort,
} from '@sidablist/node-midi';
import type { PlaybackTimers } from '../runtime/timers.js';
import { LOOKAHEAD_MS, SCHEDULE_AHEAD_MS } from '../timing/ahead.js';

/** How often an output another program holds is tried again. */
export const IN_USE_RETRY_MS = 2000;

/** A switched-on device that is open: its port and the one sink over it. */
export interface OpenDevice {
  readonly device: Device;
  readonly port: NodeMidiPort;
  readonly sink: AsidSink;
}

export interface DeviceManagerDeps {
  readonly midi: MidiSystem;
  /** The process's one timeline: the port converts its release times onto it. */
  readonly time: TimeSource;
  readonly timers: PlaybackTimers;
  readonly log?: EngineLog;
  /** The output list or a device's state changed; read `outputs` and `states`. */
  readonly onChange: () => void;
  /** A device that was available no longer is: switched off, dropped, unplugged or failed. */
  readonly onUnavailable: (device: DeviceId) => void;
}

export interface DeviceManager {
  readonly outputs: readonly string[];
  /** One entry per switched-on device. */
  readonly states: readonly DeviceStateEntry[];
  /** The handles of every device that is `available`. */
  readonly open: readonly OpenDevice[];
  /** Replaces the held devices with the switched-on ones of `devices`. */
  setDevices(devices: readonly Device[]): void;
  /** The device's handles while it is `available`, else null. */
  available(id: DeviceId): OpenDevice | null;
  /** Stops watching and closes every port. */
  dispose(): Promise<void>;
}

interface Held {
  device: Device;
  state: DeviceState;
  port: NodeMidiPort | null;
  sink: AsidSink | null;
  opening: boolean;
  /** Released while an open was in flight: the port it yields is closed on arrival. */
  gone: boolean;
}

/**
 * Watches the system's outputs and keeps each switched-on device's state, `available`, `missing`
 * or `in-use`, opening its output when it is present and closing it the moment it is not wanted.
 * It reports once each open in flight has settled, so a device that is about to be available is
 * never announced as missing first.
 */
export function createDeviceManager(deps: DeviceManagerDeps): DeviceManager {
  const held = new Map<DeviceId, Held>();
  const closing = new Set<Promise<void>>();
  const opens = new Set<Promise<void>>();
  let outputs = deps.midi.listOutputs();
  let retry: unknown = null;
  let disposed = false;
  let announced = signature();

  function states(): DeviceStateEntry[] {
    return [...held.entries()].map(([device, entry]) => ({ device, state: entry.state }));
  }

  function available(id: DeviceId): OpenDevice | null {
    const entry = held.get(id);
    if (entry?.state !== 'available' || entry.port === null || entry.sink === null) return null;
    return { device: entry.device, port: entry.port, sink: entry.sink };
  }

  function signature(): string {
    return JSON.stringify([outputs, states()]);
  }

  function flush(): void {
    if (disposed || opens.size > 0) return;
    const now = signature();
    if (now === announced) return;
    announced = now;
    deps.onChange();
  }

  function closePort(entry: Held): void {
    const port = entry.port;
    entry.port = null;
    entry.sink = null;
    if (port !== null) closePortOf(port);
  }

  function closePortOf(port: NodeMidiPort): void {
    const done = port.close().catch((error: unknown) => {
      deps.log?.error(`MIDI output "${port.name}" did not close cleanly: ${String(error)}`);
    });
    closing.add(done);
    void done.finally(() => closing.delete(done));
  }

  function lose(entry: Held, state: DeviceState): void {
    const wasAvailable = entry.state === 'available';
    entry.state = state;
    if (wasAvailable) deps.onUnavailable(entry.device.id);
    closePort(entry);
  }

  function release(entry: Held): void {
    held.delete(entry.device.id);
    entry.gone = true;
    if (entry.state === 'available') deps.onUnavailable(entry.device.id);
    closePort(entry);
  }

  function open(entry: Held): void {
    const name = entry.device.output;
    entry.opening = true;
    const attempt = deps.midi
      .open(name, {
        time: deps.time,
        ...(deps.log && { log: deps.log }),
        onFailure: (error) => {
          if (entry.gone || entry.port === null) return;
          deps.log?.error(`MIDI output "${name}" failed: ${error.message}`);
          lose(entry, 'missing');
          flush();
        },
      })
      .then(
        (port) => {
          entry.opening = false;
          if (entry.gone || disposed) {
            closePortOf(port);
          } else if (!outputs.includes(name)) {
            closePortOf(port);
            entry.state = 'missing';
          } else {
            entry.port = port;
            entry.sink = createAsidSink(port, {
              time: deps.time,
              scheduleAheadMs: milliseconds(SCHEDULE_AHEAD_MS),
              // So that frames not yet heard can be taken back.
              holdMs: milliseconds(LOOKAHEAD_MS),
              ...(deps.log && { log: deps.log }),
            });
            entry.state = 'available';
          }
        },
        (error: unknown) => {
          entry.opening = false;
          if (entry.gone) return;
          if (error instanceof MidiOutputInUseError) {
            entry.state = 'in-use';
          } else {
            entry.state = 'missing';
            if (!(error instanceof MidiOutputMissingError)) {
              deps.log?.error(`MIDI output "${name}" cannot be opened: ${String(error)}`);
            }
          }
        },
      )
      .finally(() => {
        opens.delete(attempt);
        syncRetry();
        flush();
      });
    opens.add(attempt);
  }

  function syncRetry(): void {
    const needed = !disposed && [...held.values()].some((entry) => entry.state === 'in-use');
    if (needed && retry === null) {
      retry = deps.timers.setInterval(() => {
        for (const entry of held.values()) {
          if (entry.state === 'in-use' && !entry.opening && outputs.includes(entry.device.output)) {
            open(entry);
          }
        }
      }, IN_USE_RETRY_MS);
    } else if (!needed && retry !== null) {
      deps.timers.clearInterval(retry);
      retry = null;
    }
  }

  function reconcile(): void {
    for (const entry of held.values()) {
      if (!outputs.includes(entry.device.output)) {
        if (entry.state !== 'missing') lose(entry, 'missing');
      } else if (entry.port === null && !entry.opening && entry.state !== 'in-use') {
        open(entry);
      }
    }
    syncRetry();
    flush();
  }

  const unwatch = deps.midi.watchOutputs((next) => {
    outputs = next;
    reconcile();
  });

  return {
    get outputs() {
      return outputs;
    },
    get states() {
      return states();
    },
    get open() {
      return [...held.keys()].flatMap((id) => available(id) ?? []);
    },
    setDevices(devices) {
      if (disposed) return;
      const wanted = new Map<DeviceId, Device>();
      for (const device of devices) if (device.on) wanted.set(device.id, device);
      for (const entry of [...held.values()]) {
        const next = wanted.get(entry.device.id);
        if (next === undefined || next.output !== entry.device.output) release(entry);
        else entry.device = next;
      }
      for (const device of wanted.values()) {
        if (!held.has(device.id)) {
          held.set(device.id, {
            device,
            state: 'missing',
            port: null,
            sink: null,
            opening: false,
            gone: false,
          });
        }
      }
      reconcile();
    },
    available,
    async dispose() {
      if (disposed) return;
      disposed = true;
      unwatch();
      if (retry !== null) deps.timers.clearInterval(retry);
      retry = null;
      for (const entry of held.values()) {
        entry.gone = true;
        closePort(entry);
      }
      held.clear();
      await Promise.all([...opens]);
      await Promise.all([...closing]);
    },
  };
}
