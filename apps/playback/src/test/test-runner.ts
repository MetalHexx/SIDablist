import type { ChipModel, DeviceId, PlaybackOutbound } from '@live-sid/core';
import {
  NTSC_FRAME_INTERVAL_US,
  NTSC_PHI2_HZ,
  PAL_FRAME_INTERVAL_US,
  PAL_PHI2_HZ,
  type EngineLog,
  type TimeSource,
} from '@sidablist/core';
import { createDj, createInlineHeavyWork, type Dj, type Wake } from '@sidablist/dj';
import { SCHEDULE_AHEAD_MS, type OpenDevice } from '../devices/device-manager.js';
import type { PlaybackTimers } from '../runtime/timers.js';
import { createTimingMeter, type TimingMeter } from '../timing/timing-meter.js';
import { buildTestTune, testStepAt } from '../test-tune/test-tune.js';

/**
 * How far ahead the test deck renders. Tuned together with `SCHEDULE_AHEAD_MS` and the meter's
 * late line: the proof's listening decides them.
 */
export const LOOKAHEAD_MS = 60;

/** The report tick: activity goes at most once per UI frame. */
export const REPORT_TICK_MS = 16;

/** How often a `timing` snapshot is sent while a test plays. */
export const TIMING_EVERY_MS = 250;

const DECK = 'test';
const TUNE_PREFIX = 'test-tune:';

export interface TestRunnerDeps {
  readonly time: TimeSource;
  readonly wake: Wake;
  /** Holds the calling thread busy for `ms`. */
  readonly stall: (ms: number) => void;
  readonly timers: PlaybackTimers;
  readonly log?: EngineLog;
  readonly send: (message: PlaybackOutbound) => void;
}

export interface TestRunner {
  /** The device under test, or null. */
  readonly device: DeviceId | null;
  /** The step of `TEST_STEPS` sounding, or null between steps and when no test plays. */
  readonly step: number | null;
  /** Stops any running test, then plays the test tune on `open` until `stop`. */
  start(open: OpenDevice): void;
  stop(): void;
  /** While a test plays, holds the deck's thread long enough that frames are released late. */
  injectLateFrame(): void;
  dispose(): void;
}

interface Active {
  readonly open: OpenDevice;
  readonly frameMs: number;
  lastStep: number | null;
  lastTimingAtMs: number;
}

function chipModel(tune: string): ChipModel {
  const model = tune.startsWith(TUNE_PREFIX) ? tune.slice(TUNE_PREFIX.length) : '';
  if (model === '6581' || model === '8580') return model;
  throw new Error(`unknown tune "${tune}"`);
}

/**
 * Plays the built-in test tune on one device at a time, through a DJ deck on the device's ASID
 * sink, and reports what the device is doing: the step, the activity, the timing and late frames.
 */
export function createTestRunner(deps: TestRunnerDeps): TestRunner {
  const meter: TimingMeter = createTimingMeter();
  const lates: number[] = [];
  let active: Active | null = null;
  let tick: unknown = null;

  const onRelease = (timestampMs: number, releasedAtMs: number): void => {
    if (meter.record(timestampMs, releasedAtMs)) lates.push(releasedAtMs - timestampMs);
  };

  const sendTiming = (): void => {
    deps.send({ kind: 'timing', timing: meter.snapshot() });
    if (active !== null) active.lastTimingAtMs = deps.time.now();
  };

  /** Moves what the port released since the last call into the meter and out to the UI. */
  const drain = (): void => {
    if (active === null) return;
    lates.length = 0;
    const frames = active.open.port.drainReleases(onRelease);
    if (frames > 0) deps.send({ kind: 'activity', frames });
    for (const latenessMs of lates) deps.send({ kind: 'late-frame', latenessMs });
  };

  const onTick = (): void => {
    if (active === null) return;
    drain();
    if (deps.time.now() - active.lastTimingAtMs >= TIMING_EVERY_MS) sendTiming();
  };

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
          if (active === current) runner.stop();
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
      const intervalUs = device.clock === 'pal' ? PAL_FRAME_INTERVAL_US : NTSC_FRAME_INTERVAL_US;
      active = {
        open,
        frameMs: intervalUs / 1000,
        lastStep: null,
        lastTimingAtMs: deps.time.now(),
      };
      meter.reset();
      lates.length = 0;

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
      tick = deps.timers.setInterval(onTick, REPORT_TICK_MS);
      deps.send({ kind: 'test-state', device: device.id, step: null });
    },

    stop() {
      if (active === null) return;
      drain();
      sendTiming();
      deps.timers.clearInterval(tick);
      tick = null;
      dj.send({ kind: 'stop', deck: DECK });
      dj.setOutput(DECK, null);
      dj.send({ kind: 'remove-deck', deck: DECK });
      active = null;
      deps.send({ kind: 'test-state', device: null, step: null });
    },

    injectLateFrame() {
      if (active === null) return;
      deps.stall(LOOKAHEAD_MS + SCHEDULE_AHEAD_MS + 2 * active.frameMs);
    },

    dispose() {
      runner.stop();
      dj.dispose();
    },
  };
  return runner;
}
