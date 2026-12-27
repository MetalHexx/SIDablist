import type { DeviceTypeInfo, Link, PlaybackInbound, PlaybackOutbound } from '@live-sid/core';
import type { EngineLog, TimeSource } from '@sidablist/core';
import type { Wake } from '@sidablist/dj';
import type { MidiSystem } from '@sidablist/node-midi';
import { createDeviceManager } from './devices/device-manager.js';
import { DEVICE_TYPES } from './device-types/index.js';
import type { PlaybackTimers } from './runtime/timers.js';
import { createTestRunner } from './test/test-runner.js';

export interface PlaybackHostDeps {
  readonly midi: MidiSystem;
  /** The process's one timeline: the sink, the deck, the port and the meter all read it. */
  readonly time: TimeSource;
  readonly wake: Wake;
  /** Holds the calling thread busy for `ms`; tests advance fake time instead. */
  readonly stall: (ms: number) => void;
  readonly timers: PlaybackTimers;
  readonly log?: EngineLog;
}

export interface PlaybackHost {
  /** Serves a link. Several may be connected; every outbound message goes to all of them. */
  connect(link: Link<PlaybackInbound, PlaybackOutbound>): void;
  /** Stops any test and closes every port. */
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

  const runner = createTestRunner({
    time: deps.time,
    wake: deps.wake,
    stall: deps.stall,
    timers: deps.timers,
    ...(deps.log && { log: deps.log }),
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
        runner.start(open);
        break;
      }
      case 'inject-late-frame':
        runner.injectLateFrame();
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
    },

    async dispose() {
      runner.dispose();
      await manager.dispose();
      for (const unsubscribe of links.values()) unsubscribe();
      links.clear();
    },
  };
}
