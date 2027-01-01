import type { ChipModel, DeviceId, PlaybackOutbound } from '@live-sid/core';
import { NTSC_PHI2_HZ, PAL_PHI2_HZ, type EngineLog, type TimeSource } from '@sidablist/core';
import { createDj, createInlineHeavyWork, type Dj, type Wake } from '@sidablist/dj';
import type { OpenDevice } from '../devices/device-manager.js';
import { LOOKAHEAD_MS } from '../timing/ahead.js';
import { buildTestTune, testStepAt } from '../test-tune/test-tune.js';

const DECK = 'test';
const TUNE_PREFIX = 'test-tune:';

export interface TestRunnerDeps {
  readonly time: TimeSource;
  readonly wake: Wake;
  readonly log?: EngineLog;
  readonly send: (message: PlaybackOutbound) => void;
  /** The test stopped by itself: its device is free again. */
  readonly onFailed: (device: DeviceId) => void;
}

export interface TestRunner {
  /** The device under test, or null. */
  readonly device: DeviceId | null;
  /** The step of `TEST_STEPS` sounding, or null between steps and when no test plays. */
  readonly step: number | null;
  /** Stops any running test, then plays the test tune on `open` until `stop`. */
  start(open: OpenDevice): void;
  stop(): void;
  dispose(): void;
}

interface Active {
  readonly open: OpenDevice;
  lastStep: number | null;
}

function chipModel(tune: string): ChipModel {
  const model = tune.startsWith(TUNE_PREFIX) ? tune.slice(TUNE_PREFIX.length) : '';
  if (model === '6581' || model === '8580') return model;
  throw new Error(`unknown tune "${tune}"`);
}

/**
 * Plays the built-in test tune on one device at a time, through a DJ deck on the device's ASID
 * sink, and reports the step that sounds. The device is the caller's to lend.
 */
export function createTestRunner(deps: TestRunnerDeps): TestRunner {
  let active: Active | null = null;

  const dj: Dj = createDj({
    time: deps.time,
    wake: deps.wake,
    heavyWork: createInlineHeavyWork(),
    fetchTune: async (tune) => buildTestTune({ model: chipModel(tune) }),
    ...(deps.log && { log: deps.log }),
    report: (message) => {
      const current = active;
      if (current === null) return;
      if (message.kind === 'update') {
        // The report object is reused for every frame: read it, keep none of it.
        const step = testStepAt(message.position);
        if (step !== current.lastStep) {
          current.lastStep = step;
          deps.send({ kind: 'test-state', device: current.open.device.id, step });
        }
      } else if (message.kind === 'load-failed') {
        deps.log?.error(`test tune "${message.tune}" failed to load: ${message.reason}`);
        // Stopping from inside the deck's own report would take the deck away mid-wake.
        queueMicrotask(() => {
          if (active !== current) return;
          runner.stop();
          deps.onFailed(current.open.device.id);
        });
      }
    },
  });

  const runner: TestRunner = {
    get device() {
      return active?.open.device.id ?? null;
    },

    get step() {
      return active?.lastStep ?? null;
    },

    start(open) {
      runner.stop();
      const { device, sink } = open;
      active = { open, lastStep: null };

      dj.send({ kind: 'add-deck', deck: DECK });
      dj.setOutput(DECK, {
        sink,
        targetClockHz: device.clock === 'pal' ? PAL_PHI2_HZ : NTSC_PHI2_HZ,
        lookaheadMs: LOOKAHEAD_MS,
      });
      dj.send({
        kind: 'load',
        deck: DECK,
        tune: `${TUNE_PREFIX}${device.chips[0] ?? '6581'}`,
        subtune: 1,
        ends: 'playing',
      });
      deps.send({ kind: 'test-state', device: device.id, step: null });
    },

    stop() {
      if (active === null) return;
      dj.send({ kind: 'stop', deck: DECK });
      dj.setOutput(DECK, null);
      dj.send({ kind: 'remove-deck', deck: DECK });
      active = null;
      deps.send({ kind: 'test-state', device: null, step: null });
    },

    dispose() {
      runner.stop();
      dj.dispose();
    },
  };
  return runner;
}
