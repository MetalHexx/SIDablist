import type {
  DeviceTypeInfo,
  Link,
  PlaybackInbound,
  PlaybackOutbound,
  TuneStoreReply,
  TuneStoreRequest,
} from '@live-sid/core';
import type { EngineLog, TimeSource } from '@sidablist/core';
import type { Wake } from '@sidablist/dj';
import type { MidiSystem } from '@sidablist/node-midi';
import type { WorkerAnalysis } from './analysis/worker-analysis.js';
import { createDeviceManager } from './devices/device-manager.js';
import { DEVICE_TYPES } from './device-types/index.js';
import { createPlayer } from './player/player.js';
import type { PlaybackTimers } from './runtime/timers.js';
import { createTestRunner } from './test/test-runner.js';
import { createTuneStoreClient } from './tunes/tune-store-client.js';

export interface PlaybackHostDeps {
  readonly midi: MidiSystem;
  /** The process's one timeline: the sink, the decks, the port and the meter all read it. */
  readonly time: TimeSource;
  /** The test deck's wake. */
  readonly wake: Wake;
  /**
   * The player's own: `Wake.start` replaces the previous subscriber and a `Dj` stops its wake when
   * it is disposed, so two desks on one wake take each other's ticks. Both run on `time`.
   */
  readonly playerWake: Wake;
  /** Holds the calling thread busy for `ms`; tests advance fake time instead. */
  readonly stall: (ms: number) => void;
  readonly timers: PlaybackTimers;
  readonly log?: EngineLog;
  /** Indexes tunes and scans for the player's deck, off this thread. The host owns it from here: `dispose` ends it. */
  readonly analysis: WorkerAnalysis;
}

export interface PlaybackHost {
  /** Serves a link. Several may be connected; every outbound message goes to all of them. */
  connect(link: Link<PlaybackInbound, PlaybackOutbound>): void;
  /** Reads tunes and scan records over `link` to storage from now on; what waits on the previous link is rejected. */
  connectStorage(link: Link<TuneStoreReply, TuneStoreRequest>): void;
  /** Stops any test and the player, closes every port and ends the analysis worker. */
  dispose(): Promise<void>;
}

const DEVICE_TYPE_INFO: readonly DeviceTypeInfo[] = DEVICE_TYPES.map(({ id, label }) => ({
  id,
  label,
}));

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

  const playerState = (): PlaybackOutbound => ({ kind: 'player-state', state: player.state });

  const runner = createTestRunner({
    time: deps.time,
    wake: deps.wake,
    stall: deps.stall,
    timers: deps.timers,
    ...(deps.log && { log: deps.log }),
    send: broadcast,
  });

  const store = createTuneStoreClient();

  const player = createPlayer({
    time: deps.time,
    wake: deps.playerWake,
    stall: deps.stall,
    timers: deps.timers,
    ...(deps.log && { log: deps.log }),
    store,
    indexer: deps.analysis.indexer,
    scanner: deps.analysis.scanner,
    send: broadcast,
  });

  const manager = createDeviceManager({
    midi: deps.midi,
    time: deps.time,
    timers: deps.timers,
    ...(deps.log && { log: deps.log }),
    onChange: () => broadcast(outputsMessage()),
    onUnavailable: (device) => {
      if (runner.device === device) runner.stop();
      if (player.device === device) player.stop();
    },
  });

  const handle = (message: PlaybackInbound): void => {
    switch (message.kind) {
      case 'devices':
        manager.setDevices(message.devices);
        break;
      case 'test': {
        if (!message.on) {
          if (runner.device === message.device) runner.stop();
          break;
        }
        const open = manager.available(message.device);
        if (open === null) {
          deps.log?.warn(`test: device ${message.device} is not available`);
          break;
        }
        player.stop();
        runner.start(open);
        break;
      }
      case 'play':
        runner.stop();
        player
          .play(manager.available(message.device), message.sidHash, message.subtune)
          .catch((error: unknown) => deps.log?.error(`play failed: ${String(error)}`));
        break;
      case 'stop-player':
        player.stop();
        break;
      case 'inject-late-frame':
        runner.injectLateFrame();
        player.injectLateFrame();
        break;
      default: {
        // A new inbound kind in `apps/core` fails to compile here instead of being ignored.
        const unhandled: never = message;
        void unhandled;
      }
    }
  };

  return {
    connect(link) {
      links.set(link, link.onMessage(handle));
      link.send({ kind: 'device-types', types: DEVICE_TYPE_INFO });
      link.send(outputsMessage());
      link.send(testState());
      link.send(playerState());
    },

    connectStorage(link) {
      store.connect(link);
    },

    async dispose() {
      runner.dispose();
      player.dispose();
      deps.analysis.dispose();
      await manager.dispose();
      for (const unsubscribe of links.values()) unsubscribe();
      links.clear();
    },
  };
}
