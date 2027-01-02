import {
  IDLE_ENGINE,
  type ClipProgress,
  type EngineState,
  type EngineTune,
  type PlaybackOutbound,
} from '@live-sid/core';
import { describe, expect, it } from 'vitest';
import { REPORT_TICK_MS, TIMING_EVERY_MS, createReports } from './reports.js';
import { FakeTime, ManualTimers } from './testing/doubles.js';
import { createDeviceMeters } from './timing/device-meters.js';

const PLAYING: EngineState = {
  ...IDLE_ENGINE,
  decks: [
    {
      id: 'deck-1',
      device: 'dev-1',
      borrows: false,
      output: 'ready',
      clips: [
        {
          id: 'a',
          tune: { sidHash: 'abc', subtune: 1 },
          voices: [0, 1, 2],
          ratio: null,
          status: 'playing',
          playsAt: 'normal',
        },
      ],
      waiting: [],
      bpm: 120,
      onBeat: true,
      can: { sync: true, lead: true, halve: false, double: false },
      failure: null,
      held: null,
    },
  ],
};

/**
 * The reports over real meters with no device, manual timers and an engine that says what the spec
 * sets: it stands in for the performance engine so that a jump or a lap happens exactly when asked.
 */
function setup() {
  const time = new FakeTime();
  const timers = new ManualTimers();
  const sent: PlaybackOutbound[] = [];
  const engine = {
    state: IDLE_ENGINE as EngineState,
    changedTunes: [] as EngineTune[],
    /** The clip's progress, moving with time from `atMs`; null with no clip. */
    clip: null as (ClipProgress & { readonly atMs: number }) | null,
  };
  const reports = createReports({
    time,
    timers,
    meters: createDeviceMeters({ open: () => [], cpuUsage: () => ({ user: 0, system: 0 }), time }),
    engine: {
      get state() {
        return engine.state;
      },
      takeTunes: (all) => (all ? [] : engine.changedTunes.splice(0)),
      progressAt(nowMs) {
        if (engine.clip === null) return { clips: [] };
        const { atMs, ...clip } = engine.clip;
        return {
          clips: [{ ...clip, position: clip.position + clip.framesPerMs * (nowMs - atMs) }],
        };
      },
    },
    testing: () => false,
    send: (message) => sent.push(message),
  });

  const of = <K extends PlaybackOutbound['kind']>(kind: K) =>
    sent.filter((m): m is Extract<PlaybackOutbound, { kind: K }> => m.kind === kind);

  /** Fires the report tick every 16 ms for `ms`, as long as it runs. */
  function run(ms: number): void {
    for (let elapsed = 0; elapsed < ms; elapsed += REPORT_TICK_MS) {
      time.ms += REPORT_TICK_MS;
      timers.fire(REPORT_TICK_MS);
    }
  }

  function startClip(): void {
    engine.state = PLAYING;
    engine.clip = {
      deck: 'deck-1',
      clip: 'a',
      position: 0,
      lap: 0,
      framesPerMs: 0.05,
      atMs: time.ms,
    };
    reports.changed();
  }

  /** What one more tick sends of progress after `change`. */
  function afterTick(change: () => void): number {
    const before = of('engine-progress').length;
    change();
    run(REPORT_TICK_MS);
    return of('engine-progress').length - before;
  }

  return { time, timers, sent, engine, reports, of, run, startClip, afterTick };
}

describe('createReports', () => {
  it('says nothing when nothing changes, and stops its own tick', () => {
    const { timers, sent, reports, run } = setup();
    reports.changed();
    run(100);
    expect(timers.running(REPORT_TICK_MS)).toBe(0);
    sent.length = 0;
    reports.changed();
    run(100);
    expect(sent).toEqual([]);
    expect(timers.running(REPORT_TICK_MS)).toBe(0);
  });

  it('says the state once a tick however many changes there were, and the tunes that changed', () => {
    const { engine, reports, of, run } = setup();
    reports.changed();
    run(100);
    const before = of('engine-state').length;
    for (const bpm of [121, 122, 123]) {
      engine.state = { ...IDLE_ENGINE, bpm };
      reports.changed();
    }
    engine.changedTunes.push({ tune: { sidHash: 'abc', subtune: 1 }, status: 'scanning' });
    run(100);
    expect(of('engine-state').slice(before)).toEqual([
      { kind: 'engine-state', state: { ...IDLE_ENGINE, bpm: 123 } },
    ]);
    expect(of('engine-tunes')).toMatchObject([{ all: false, tunes: [{ status: 'scanning' }] }]);
  });

  it('keeps ticking while a deck waits', () => {
    const { timers, engine, reports, run } = setup();
    const [deck] = PLAYING.decks;
    const [clip] = deck.clips;
    engine.state = {
      ...PLAYING,
      decks: [{ ...deck, clips: [], waiting: [{ ...clip, until: 'ready' }] }],
    };
    reports.changed();
    run(1000);
    expect(timers.running(REPORT_TICK_MS)).toBe(1);
  });

  it('says the state again when asked to, though it has not changed', () => {
    const { reports, of, run } = setup();
    reports.changed();
    run(100);
    const before = of('engine-state').length;
    reports.restate();
    run(100);
    expect(of('engine-state')).toHaveLength(before + 1);
  });

  it('sends progress about ten times a second while a clip plays', () => {
    const { of, run, startClip } = setup();
    startClip();
    run(2000);
    expect(of('engine-progress').length).toBeGreaterThanOrEqual(17);
    expect(of('engine-progress').length).toBeLessThanOrEqual(21);
  });

  it('sends progress at once when the page would draw it wrong, and empty when the clip goes', () => {
    const { time, engine, reports, of, run, startClip, afterTick } = setup();
    expect(afterTick(startClip)).toBe(1);
    run(32);
    const clip = () => {
      if (engine.clip === null) throw new Error('no clip');
      return engine.clip;
    };
    expect(afterTick(() => (engine.clip = { ...clip(), position: clip().position + 1 }))).toBe(0);
    expect(afterTick(() => (engine.clip = { ...clip(), position: clip().position + 2 }))).toBe(1);
    expect(afterTick(() => (engine.clip = { ...clip(), lap: 1 }))).toBe(1);
    expect(afterTick(() => (engine.clip = { ...clip(), clip: 'b' }))).toBe(1);
    // A speed worked out again differs in its last digits: that is no change.
    const speed = () => clip().framesPerMs;
    expect(afterTick(() => (engine.clip = { ...clip(), framesPerMs: speed() + 1e-16 }))).toBe(0);
    expect(afterTick(() => (engine.clip = { ...clip(), framesPerMs: 0, atMs: time.ms }))).toBe(1);
    // Paused, there is nothing to keep saying.
    const paused = of('engine-progress').length;
    run(500);
    expect(of('engine-progress')).toHaveLength(paused);

    expect(
      afterTick(() => {
        engine.clip = null;
        engine.state = IDLE_ENGINE;
        reports.changed();
      }),
    ).toBe(1);
    expect(of('engine-progress').at(-1)?.progress).toEqual({ clips: [] });
  });

  it('sends timing every 250 ms while something plays, and once more when it ends', () => {
    const { timers, engine, of, run, startClip } = setup();
    startClip();
    run(TIMING_EVERY_MS);
    expect(of('timing')).toHaveLength(0);
    run(1000);
    expect(of('timing')).toHaveLength(4);
    engine.clip = null;
    engine.state = IDLE_ENGINE;
    run(1000);
    expect(of('timing')).toHaveLength(5);
    expect(timers.running(REPORT_TICK_MS)).toBe(0);
  });

  it('reports a launch that never landed, though nothing plays any more', () => {
    const { time, timers, reports, of, run } = setup();
    reports.launched({ device: 'dev-1', lineAtMs: time.ms, landsAtMs: time.ms, frameMs: 20 });
    run(2000);
    expect(of('timing').at(-1)?.timing).toMatchObject({ launches: 1, worstLaunchMs: 1000 });
    expect(timers.running(REPORT_TICK_MS)).toBe(0);
  });

  it('greets with everything, after telling the links there are what they have not heard', () => {
    const { sent, engine, reports } = setup();
    engine.state = { ...IDLE_ENGINE, bpm: 150 };
    const greeting = reports.greeting();
    expect(greeting.map((message) => message.kind)).toEqual([
      'engine-state',
      'engine-tunes',
      'engine-progress',
    ]);
    expect(greeting[1]).toMatchObject({ all: true });
    expect(sent).toEqual([{ kind: 'engine-state', state: engine.state }]);
  });
});
