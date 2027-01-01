import type { EngineProgress, EngineState, PlaybackOutbound } from '@live-sid/core';
import type { TimeSource } from '@sidablist/core';
import type { HeardStart, PerformanceEngine } from './engine/index.js';
import type { PlaybackTimers } from './runtime/timers.js';
import { NEVER_LANDED_MS, type DeviceMeters } from './timing/device-meters.js';

/** The report tick: each kind of report goes at most once per UI frame. */
export const REPORT_TICK_MS = 16;
/** How often a `timing` snapshot is sent while anything plays. */
export const TIMING_EVERY_MS = 250;
/** How often `engine-progress` is sent while a clip plays and nothing about it changes. */
export const PROGRESS_EVERY_MS = 100;
/** How far a position may be from where the last report leads before it is reported at once. */
const PROGRESS_SLACK_FRAMES = 1.5;
/** The share a clip's speed must move by to count as changed: less is rounding in working it out. */
const SPEED_NOISE = 1e-6;

/** Whether any deck, a borrowing one too, plays something. */
export function anyClipPlays(state: EngineState): boolean {
  return state.decks.some((deck) => deck.clips.some((clip) => clip.status === 'playing'));
}

export interface ReportsDeps {
  readonly time: TimeSource;
  readonly timers: PlaybackTimers;
  readonly meters: DeviceMeters;
  readonly engine: Pick<PerformanceEngine, 'state' | 'takeTunes' | 'progressAt'>;
  /** Whether the device test plays. */
  readonly testing: () => boolean;
  /** To every link. */
  readonly send: (message: PlaybackOutbound) => void;
}

export interface Reports {
  /** Something may have changed: the tick runs until nothing plays, waits or is left to say. */
  changed(): void;
  /** A start was heard. */
  launched(start: HeardStart): void;
  /** The next tick sends the engine's state even if it says what the last one did. */
  restate(): void;
  /**
   * The engine's reports for a link about to be added. Sends what is due to the links there are
   * first, so that nothing the new one is told is still news to them.
   */
  greeting(): readonly PlaybackOutbound[];
  dispose(): void;
}

/**
 * What playback says on its own: the devices' activity, late frames and timing, and the engine's
 * state, tunes and progress. One tick, running only while there is something to report.
 */
export function createReports(deps: ReportsDeps): Reports {
  const { time, timers, meters, engine, send } = deps;
  let tick: unknown = null;
  let disposed = false;
  /** The state last sent, as text. */
  let sentState: string | null = null;
  let sentProgress: EngineProgress = { clips: [] };
  let sentProgressAtMs = 0;
  /** When timing was last sent, or began to be due; null while nothing plays. */
  let timingAtMs: number | null = null;
  /** Until then a launch may still be landing. */
  let landingUntilMs = 0;

  function sayState(state: EngineState): boolean {
    const text = JSON.stringify(state);
    if (text === sentState) return false;
    sentState = text;
    send({ kind: 'engine-state', state });
    return true;
  }

  function sayTunes(): boolean {
    const tunes = engine.takeTunes(false);
    if (tunes.length === 0) return false;
    send({ kind: 'engine-tunes', tunes, all: false });
    return true;
  }

  /** Whether the page would draw `progress` wrong from the last report, or that one is old. */
  function progressDue({ clips }: EngineProgress, nowMs: number): boolean {
    if (clips.length !== sentProgress.clips.length) return true;
    const sinceMs = nowMs - sentProgressAtMs;
    const wrong = clips.some((clip, index) => {
      const sent = sentProgress.clips[index];
      return (
        clip.deck !== sent.deck ||
        clip.clip !== sent.clip ||
        clip.lap !== sent.lap ||
        Math.abs(clip.framesPerMs - sent.framesPerMs) > sent.framesPerMs * SPEED_NOISE ||
        Math.abs(clip.position - (sent.position + sent.framesPerMs * sinceMs)) >
          PROGRESS_SLACK_FRAMES
      );
    });
    return wrong || (sinceMs >= PROGRESS_EVERY_MS && clips.some((clip) => clip.framesPerMs > 0));
  }

  function sayProgress(nowMs: number): boolean {
    const progress = engine.progressAt(nowMs);
    if (!progressDue(progress, nowMs)) return false;
    sentProgress = progress;
    sentProgressAtMs = nowMs;
    send({ kind: 'engine-progress', progress });
    return true;
  }

  /** Sends what has changed of the engine. True when anything was. */
  function sayEngine(state: EngineState, nowMs: number): boolean {
    const said = [sayState(state), sayTunes(), sayProgress(nowMs)];
    return said.includes(true);
  }

  function sayTiming(playing: boolean, nowMs: number): void {
    if (playing && timingAtMs === null) {
      timingAtMs = nowMs;
      return;
    }
    if (timingAtMs === null || (playing && nowMs - timingAtMs < TIMING_EVERY_MS)) return;
    send({ kind: 'timing', timing: meters.snapshot() });
    timingAtMs = playing ? nowMs : null;
  }

  function stopTick(): void {
    if (tick === null) return;
    timers.clearInterval(tick);
    tick = null;
  }

  function onTick(): void {
    const nowMs = time.now();
    const { frames, lates } = meters.drain();
    if (frames > 0) send({ kind: 'activity', frames });
    for (const latenessMs of lates) send({ kind: 'late-frame', latenessMs });

    const state = engine.state;
    const said = sayEngine(state, nowMs);
    const playing = deps.testing() || anyClipPlays(state) || nowMs < landingUntilMs;
    sayTiming(playing, nowMs);

    const waiting = state.decks.some((deck) => deck.waiting.length > 0);
    if (!playing && !waiting && !said && frames === 0) stopTick();
  }

  function changed(): void {
    if (disposed || tick !== null) return;
    tick = timers.setInterval(onTick, REPORT_TICK_MS);
  }

  return {
    changed,

    launched(start) {
      meters.launched(start);
      if (start.lineAtMs !== null) {
        landingUntilMs = Math.max(landingUntilMs, start.lineAtMs + NEVER_LANDED_MS);
      }
      changed();
    },

    restate() {
      sentState = null;
      changed();
    },

    greeting() {
      const nowMs = time.now();
      const state = engine.state;
      sayEngine(state, nowMs);
      return [
        { kind: 'engine-state', state },
        { kind: 'engine-tunes', tunes: engine.takeTunes(true), all: true },
        { kind: 'engine-progress', progress: engine.progressAt(nowMs) },
      ];
    },

    dispose() {
      disposed = true;
      stopTick();
    },
  };
}
