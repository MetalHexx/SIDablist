import {
  NO_PLAYER_DEVICE,
  STOPPED_PLAYER,
  playability,
  type DeviceId,
  type PlaybackOutbound,
  type PlayerState,
} from '@live-sid/core';
import type { AnalysisScanner } from '@sidablist/analysis';
import {
  NTSC_FRAME_INTERVAL_US,
  NTSC_PHI2_HZ,
  PAL_FRAME_INTERVAL_US,
  PAL_PHI2_HZ,
  parseSidFile,
  type EngineLog,
  type TimeSource,
} from '@sidablist/core';
import { createDj, createInlineHeavyWork, type Dj, type Wake } from '@sidablist/dj';
import { createTuneResolver, type TuneIndexer, type TuneStore } from '@sidablist/tunes';
import type { OpenDevice } from '../devices/device-manager.js';
import type { PlaybackTimers } from '../runtime/timers.js';
import { REPORT_TICK_MS, TIMING_EVERY_MS } from '../test/test-runner.js';
import { LOOKAHEAD_MS, SCHEDULE_AHEAD_MS } from '../timing/ahead.js';
import { createTimingMeter, type TimingMeter } from '../timing/timing-meter.js';

const DECK = 'player';
const TUNE_PREFIX = 'sid:';

/** What the player says when storage cannot give the tune: removed, or its folder offline. */
export const TUNE_NOT_FOUND = 'The file could not be found. Its folder may be offline or removed.';

export interface PlayerDeps {
  readonly time: TimeSource;
  /** The player's own: `Wake.start` replaces its subscriber, so it cannot be the test runner's. */
  readonly wake: Wake;
  /** Holds the calling thread busy for `ms`. */
  readonly stall: (ms: number) => void;
  readonly timers: PlaybackTimers;
  readonly log?: EngineLog;
  readonly store: TuneStore;
  /** Scans a tune not yet indexed, off this thread. */
  readonly indexer: TuneIndexer;
  /** The deck's scanner, off this thread. */
  readonly scanner: AnalysisScanner;
  readonly send: (message: PlaybackOutbound) => void;
}

export interface Player {
  readonly state: PlayerState;
  /** The device the player is starting or playing on, or null. */
  readonly device: DeviceId | null;
  /**
   * Stops what plays, resolves the tune and plays it on `open`, reporting `starting`, then `playing`
   * or `failed`. Settles when it has started, failed or been superseded by a later `play` or `stop`.
   * `subtune` null plays the file's start subtune; `open` null fails with `NO_PLAYER_DEVICE`.
   */
  play(open: OpenDevice | null, sidHash: string, subtune: number | null): Promise<void>;
  /** Stops it and reports `stopped`; with nothing playing, only a `failed` state is cleared. */
  stop(): void;
  /** While a tune plays, holds the deck's thread long enough that frames are released late. */
  injectLateFrame(): void;
  dispose(): void;
}

interface Active {
  readonly open: OpenDevice;
  readonly tune: string;
  readonly bytes: Uint8Array;
  readonly frameMs: number;
  /** The whole second last sent as the position, so the UI hears one a second. */
  lastSecond: number;
  lastTimingAtMs: number;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Plays one library tune at a time on one device, through a DJ deck of its own on the device's
 * sink, and reports its state, its elapsed time and what the device is doing: the activity, the
 * timing and late frames, as the test runner does.
 *
 * Resolving goes through the library's resolver over `deps.store`: it scans a tune not yet indexed
 * on `deps.indexer` and stores the record. The engine streams SID 1 only, so a multi-SID tune on a
 * device with enough chips plays its first chip.
 */
export function createPlayer(deps: PlayerDeps): Player {
  const meter: TimingMeter = createTimingMeter();
  const lates: number[] = [];
  const resolver = createTuneResolver(deps.store, deps.indexer);
  const inline = createInlineHeavyWork();
  let state: PlayerState = STOPPED_PLAYER;
  let active: Active | null = null;
  let tick: unknown = null;
  /** Bumped by every `play` and `stop`: an `await` that finds it moved belongs to a play that is over. */
  let generation = 0;

  const setState = (next: PlayerState): void => {
    if (
      next.status === state.status &&
      next.sidHash === state.sidHash &&
      next.subtune === state.subtune &&
      next.device === state.device &&
      next.reason === state.reason
    )
      return;
    state = next;
    deps.send({ kind: 'player-state', state });
  };

  const onRelease = (timestampMs: number, releasedAtMs: number): void => {
    if (meter.record(timestampMs, releasedAtMs)) lates.push(releasedAtMs - timestampMs);
  };

  const sendTiming = (current: Active): void => {
    deps.send({ kind: 'timing', timing: meter.snapshot() });
    current.lastTimingAtMs = deps.time.now();
  };

  /** Moves what the port released since the last call into the meter and out to the UI. */
  const drain = (current: Active): void => {
    lates.length = 0;
    const frames = current.open.port.drainReleases(onRelease);
    if (frames > 0) deps.send({ kind: 'activity', frames });
    for (const latenessMs of lates) deps.send({ kind: 'late-frame', latenessMs });
  };

  const onTick = (): void => {
    const current = active;
    if (current === null) return;
    drain(current);
    if (deps.time.now() - current.lastTimingAtMs >= TIMING_EVERY_MS) sendTiming(current);
  };

  /** Takes the deck and the report tick away, reporting nothing of the player's own state. */
  const halt = (): void => {
    generation++;
    const current = active;
    if (current === null) return;
    drain(current);
    sendTiming(current);
    deps.timers.clearInterval(tick);
    tick = null;
    dj.send({ kind: 'stop', deck: DECK });
    dj.setOutput(DECK, null);
    dj.send({ kind: 'remove-deck', deck: DECK });
    active = null;
  };

  const stopWith = (next: PlayerState): void => {
    halt();
    setState(next);
  };

  const dj: Dj = createDj({
    time: deps.time,
    wake: deps.wake,
    heavyWork: { replayRunner: inline.replayRunner, scanner: deps.scanner },
    fetchTune: async (tune) => {
      if (active === null || tune !== active.tune) throw new Error(`unknown tune "${tune}"`);
      return active.bytes;
    },
    ...(deps.log && { log: deps.log }),
    report: (message) => {
      const current = active;
      if (current === null) return;
      if (message.kind === 'update') {
        // The report object is reused for every frame: read it, keep none of it.
        const elapsedMs = (message.position * message.intervalUs) / 1000;
        const second = Math.floor(elapsedMs / 1000);
        if (second !== current.lastSecond) {
          current.lastSecond = second;
          deps.send({ kind: 'player-position', elapsedMs: Math.round(elapsedMs) });
        }
      } else if (message.kind === 'load-failed') {
        deps.log?.error(`tune "${message.tune}" failed to load: ${message.reason}`);
        // Stopping from inside the deck's own report would take the deck away mid-wake.
        queueMicrotask(() => {
          if (active === current) stopWith({ ...state, status: 'failed', reason: message.reason });
        });
      }
    },
  });

  const player: Player = {
    get state() {
      return state;
    },

    get device() {
      return state.status === 'starting' || state.status === 'playing' ? state.device : null;
    },

    async play(open, sidHash, subtune) {
      halt();
      const run = generation;
      if (open === null) {
        setState({ status: 'failed', sidHash, subtune, device: null, reason: NO_PLAYER_DEVICE });
        return;
      }
      const device = open.device;
      const current = (): boolean => generation === run;
      const show = (status: 'starting' | 'failed', shown: number | null, reason?: string): void =>
        setState({
          status,
          sidHash,
          subtune: shown,
          device: device.id,
          reason: reason ?? null,
        });
      show('starting', subtune);

      let resolved = subtune;
      try {
        if (resolved === null) {
          const bytes = await deps.store.getBytes(sidHash);
          if (!current()) return;
          if (bytes === null) {
            show('failed', null, TUNE_NOT_FOUND);
            return;
          }
          resolved = parseSidFile(bytes).startSong;
        }
        const playable = await resolver.resolve(
          { sidHash, subtune: resolved },
          {
            onScanStart: () => {
              if (current()) show('starting', resolved);
            },
          },
        );
        if (!current()) return;
        if (playable === null) {
          show('failed', resolved, TUNE_NOT_FOUND);
          return;
        }

        const file = parseSidFile(playable.bytes);
        const refusal = playability({ sids: file.chips.length, fm: file.fm }, device);
        if (refusal !== null) {
          show('failed', resolved, refusal);
          return;
        }

        const tune = `${TUNE_PREFIX}${sidHash}`;
        active = {
          open,
          tune,
          bytes: playable.bytes,
          frameMs: (device.clock === 'pal' ? PAL_FRAME_INTERVAL_US : NTSC_FRAME_INTERVAL_US) / 1000,
          lastSecond: -1,
          lastTimingAtMs: deps.time.now(),
        };
        meter.reset();
        lates.length = 0;
        dj.send({ kind: 'add-deck', deck: DECK });
        dj.setOutput(DECK, {
          sink: open.sink,
          targetClockHz: device.clock === 'pal' ? PAL_PHI2_HZ : NTSC_PHI2_HZ,
          lookaheadMs: LOOKAHEAD_MS,
        });
        dj.send({ kind: 'load', deck: DECK, tune, subtune: resolved, ends: 'playing' });
        tick = deps.timers.setInterval(onTick, REPORT_TICK_MS);
        setState({
          status: 'playing',
          sidHash,
          subtune: resolved,
          device: device.id,
          reason: null,
        });
      } catch (error) {
        if (!current()) return;
        deps.log?.error(`could not play ${sidHash}: ${describe(error)}`);
        halt();
        show('failed', resolved, describe(error));
      }
    },

    stop() {
      stopWith(STOPPED_PLAYER);
    },

    injectLateFrame() {
      if (active === null) return;
      deps.stall(LOOKAHEAD_MS + SCHEDULE_AHEAD_MS + 2 * active.frameMs);
    },

    dispose() {
      halt();
      dj.dispose();
    },
  };
  return player;
}
