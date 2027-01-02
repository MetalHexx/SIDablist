import {
  readPlaybackInbound,
  type DeviceId,
  type DeviceTypeInfo,
  type Link,
  type PlaybackInbound,
  type PlaybackOutbound,
  type TuneStoreReply,
  type TuneStoreRequest,
} from '@live-sid/core';
import type { EngineLog, TimeSource } from '@sidablist/core';
import type { Wake } from '@sidablist/dj';
import type { MidiSystem } from '@sidablist/node-midi';
import { createDeviceManager } from './devices/device-manager.js';
import { DEVICE_TYPES } from './device-types/index.js';
import { createPerformanceEngine } from './engine/index.js';
import { anyClipPlays, createReports } from './reports.js';
import type { PlaybackTimers } from './runtime/timers.js';
import { createTestRunner } from './test/test-runner.js';
import { LOOKAHEAD_MS, SCHEDULE_AHEAD_MS } from './timing/ahead.js';
import { createDeviceMeters } from './timing/device-meters.js';
import { createTuneStoreClient } from './tunes/tune-store-client.js';
import type { WorkPool } from './work/work-pool.js';

/** How far past everything played ahead the injected late frame holds the thread. */
const STALL_PAST_MS = 40;
/** How much of a refused message's kind is logged. */
const LOGGED_KIND_LENGTH = 40;

export interface PlaybackHostDeps {
  readonly midi: MidiSystem;
  /** The process's one timeline: the sink, the decks, the port and the meters all read it. */
  readonly time: TimeSource;
  /** The test deck's wake. */
  readonly wake: Wake;
  /**
   * The engine's own: `Wake.start` replaces the previous subscriber and a `Dj` stops its wake when
   * it is disposed, so two desks on one wake take each other's ticks. Both run on `time`.
   */
  readonly engineWake: Wake;
  /** Holds the calling thread busy for `ms`; tests advance fake time instead. */
  readonly stall: (ms: number) => void;
  readonly timers: PlaybackTimers;
  /** Processor time the process has used, in microseconds. */
  readonly cpuUsage: () => { readonly user: number; readonly system: number };
  readonly log?: EngineLog;
  /** Opens, replays and scans for the engine, off this thread. The host owns it from here: `dispose` ends it. */
  readonly work: WorkPool;
}

export interface PlaybackHost {
  /** Serves a link. Several may be connected; every outbound message goes to all of them. */
  connect(link: Link<PlaybackInbound, PlaybackOutbound>): void;
  /** Reads tunes and scan records over `link` to storage from now on; what waits on the previous link is rejected. */
  connectStorage(link: Link<TuneStoreReply, TuneStoreRequest>): void;
  /** Stops any test and every deck, closes every port and ends the worker threads. */
  dispose(): Promise<void>;
}

const DEVICE_TYPE_INFO: readonly DeviceTypeInfo[] = DEVICE_TYPES.map(({ id, label }) => ({
  id,
  label,
}));

function kindOf(message: unknown): string {
  const { kind } = (message ?? {}) as { kind?: unknown };
  return typeof kind === 'string' ? kind.slice(0, LOGGED_KIND_LENGTH) : 'none';
}

export function createPlaybackHost(deps: PlaybackHostDeps): PlaybackHost {
  const links = new Map<Link<PlaybackInbound, PlaybackOutbound>, () => void>();

  const broadcast = (message: PlaybackOutbound): void => {
    for (const link of links.keys()) link.send(message);
  };

  const outputsMessage = (): PlaybackOutbound => ({
    kind: 'outputs',
    outputs: manager.outputs,
    states: manager.states,
  });

  const testState = (): PlaybackOutbound => ({
    kind: 'test-state',
    device: runner.device,
    step: runner.step,
  });

  const manager = createDeviceManager({
    midi: deps.midi,
    time: deps.time,
    timers: deps.timers,
    ...(deps.log && { log: deps.log }),
    onChange: () => {
      engine.devicesChanged();
      broadcast(outputsMessage());
    },
    onUnavailable: (device) => engine.deviceLost(device),
  });

  const store = createTuneStoreClient();

  const meters = createDeviceMeters({
    open: () => manager.open,
    cpuUsage: deps.cpuUsage,
    time: deps.time,
  });

  // Before the engine, which says it has changed as it is being made, so it is reached through here.
  const reports = createReports({
    time: deps.time,
    timers: deps.timers,
    meters,
    engine: {
      get state() {
        return engine.state;
      },
      takeTunes: (all) => engine.takeTunes(all),
      progressAt: (nowMs) => engine.progressAt(nowMs),
    },
    testing: () => runner.device !== null,
    send: broadcast,
  });

  const engine = createPerformanceEngine({
    time: deps.time,
    wake: deps.engineWake,
    work: deps.work,
    store,
    devices: manager,
    ...(deps.log && { log: deps.log }),
    onChange: () => reports.changed(),
    onStarted: (start) => reports.launched(start),
  });

  const runner = createTestRunner({
    time: deps.time,
    wake: deps.wake,
    ...(deps.log && { log: deps.log }),
    send: broadcast,
    onFailed: (device) => {
      engine.giveBack(device);
      reports.changed();
    },
  });

  function stopTest(): void {
    const device = runner.device;
    if (device === null) return;
    runner.stop();
    engine.giveBack(device);
  }

  /** Borrows the device from the engine, which takes it back by stopping the test. */
  function startTest(device: DeviceId): void {
    stopTest();
    const open = engine.lend(device, () => runner.stop());
    if (open === null) {
      deps.log?.warn(`test: device ${device} is not free`);
      broadcast(testState());
      return;
    }
    runner.start(open);
  }

  const handle = (message: PlaybackInbound): void => {
    switch (message.kind) {
      case 'devices':
        manager.setDevices(message.devices);
        // A changed setting alone changes no device's state, so the manager says nothing of it.
        engine.devicesChanged();
        break;
      case 'test':
        if (message.on) startTest(message.device);
        else if (runner.device === message.device) stopTest();
        // A loan says nothing of itself, and may have changed a deck.
        reports.changed();
        break;
      case 'engine':
        engine.handle(message.command);
        // A launch that fails as the last one did leaves the state as it was: still say it.
        if (message.command.kind === 'launch') reports.restate();
        break;
      case 'inject-late-frame':
        if (runner.device !== null || anyClipPlays(engine.state)) {
          deps.stall(LOOKAHEAD_MS + SCHEDULE_AHEAD_MS + STALL_PAST_MS);
        }
        break;
      case 'reset-timing':
        meters.reset();
        break;
      default: {
        // A new inbound kind in `apps/core` fails to compile here instead of being ignored.
        const unhandled: never = message;
        void unhandled;
      }
    }
  };

  /** The door: nothing it refuses is acted on. */
  const receive = (value: unknown): void => {
    const message = readPlaybackInbound(value);
    if (message === null) deps.log?.warn(`refused a message of kind "${kindOf(value)}"`);
    else handle(message);
  };

  return {
    connect(link) {
      const engineReports = reports.greeting();
      links.set(link, link.onMessage(receive));
      link.send({ kind: 'device-types', types: DEVICE_TYPE_INFO });
      link.send(outputsMessage());
      link.send(testState());
      for (const message of engineReports) link.send(message);
    },

    connectStorage(link) {
      store.connect(link);
    },

    async dispose() {
      runner.dispose();
      reports.dispose();
      // Every deck falls silent as it goes, so before the ports close.
      engine.dispose();
      deps.work.dispose();
      await manager.dispose();
      for (const unsubscribe of links.values()) unsubscribe();
      links.clear();
    },
  };
}
