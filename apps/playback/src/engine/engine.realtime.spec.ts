import {
  ALL_VOICES,
  tuneId,
  type EngineClip,
  type EngineCommand,
  type EngineDeck,
  type EngineDeckState,
  type EngineState,
  type EngineStart,
  type EngineTune,
  type PlaybackInbound,
  type PlaybackOutbound,
  type TimingSnapshot,
  type TuneKey,
  type TuneStoreReply,
  type TuneStoreRequest,
} from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import { createFakeMidiSystem } from '@sidablist/node-midi';
import { afterEach, describe, expect, it } from 'vitest';
import { MASTER_AND_SERVANT, sidBytes } from '../__fixtures__/sids.js';
import { createPlaybackHost, type PlaybackHost } from '../host.js';
import { createNodeTime } from '../runtime/node-time.js';
import { createNodeWake } from '../runtime/node-wake.js';
import { stall } from '../runtime/stall.js';
import { nodeTimers } from '../runtime/timers.js';
import { beatTune } from '../testing/beat-tune.js';
import { aDevice, aWorkPool } from '../testing/doubles.js';

/**
 * Eight decks on real threads and a real clock, over what runs in production but the hardware.
 *
 * The timing bounds here are loose on purpose: CI cannot raise the process's priority and shares
 * its machine. The strict figures are taken in the running app, with the priority raised. Never
 * tighten these to what one fast machine shows.
 */

const MAX_LATE_SHARE = 0.01;
/**
 * Of the two launches on every deck made over a playing mix. The one before them, into silence, is
 * counted by the meters too, as the mix puts a line under it, and is taken off; a resume and Play
 * from where the decks stopped are not counted.
 */
const MIN_LAUNCHES = 12;
/** What the engine promises of a launch, so not loosened as the late share is. */
const MAX_LAUNCH_FRAMES = 1;

const DECKS: readonly EngineDeck[] = Array.from({ length: 8 }, (_, index) => ({
  id: `deck-${index + 1}`,
  device: `dev-${index + 1}`,
  sync: true,
  muted: false,
}));
const OUTPUTS = DECKS.map((_, index) => `Out ${index + 1}`);

const SCRIPTED = [
  beatTune({ mark: 11, beatFrames: 20, firstBeat: 4, beats: 16 }),
  beatTune({ mark: 22, beatFrames: 22, firstBeat: 7, beats: 16 }),
  beatTune({ mark: 33, beatFrames: 24, firstBeat: 6, beats: 16 }),
  beatTune({ mark: 44, beatFrames: 25, firstBeat: 3, beats: 16 }),
  beatTune({ mark: 55, beatFrames: 27, firstBeat: 9, beats: 16 }),
  beatTune({ mark: 66, beatFrames: 23, firstBeat: 0, beats: 16, beat: false }),
  beatTune({ mark: 77, beatFrames: 26, firstBeat: 5, beats: 16, turn: 'unknown' }),
];
/** A real tune, which storage has no scan record of, so that a worker scans it. */
const REAL: { readonly key: TuneKey; readonly bytes: Uint8Array } = {
  key: { sidHash: 'master', subtune: 1 },
  bytes: sidBytes(MASTER_AND_SERVANT),
};
const TUNES = [...SCRIPTED, REAL];

let host: PlaybackHost | null = null;

afterEach(async () => {
  await host?.dispose();
  host = null;
});

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

/** A clip for every deck, each launch moving the tunes one deck along. */
function everyDeck(number: number): (EngineStart & { readonly clip: EngineClip })[] {
  return DECKS.map((deck, index) => ({
    deck: deck.id,
    clip: {
      id: `launch-${number}-${index + 1}`,
      tune: TUNES[(index + number) % TUNES.length].key,
      voices: ALL_VOICES,
      ratio: null,
    },
  }));
}

/** The host with eight available devices, its storage, and the page's end of its link. */
async function aPerformance() {
  const errors: string[] = [];
  host = createPlaybackHost({
    midi: createFakeMidiSystem(OUTPUTS.map((name) => ({ name }))),
    time: createNodeTime(),
    wake: createNodeWake(),
    engineWake: createNodeWake(),
    stall,
    timers: nodeTimers,
    cpuUsage: () => process.cpuUsage(),
    work: aWorkPool(),
    log: { warn: () => undefined, error: (message) => void errors.push(message) },
  });

  const [storeEnd, storage] = createLinkPair<TuneStoreReply, TuneStoreRequest>();
  const records = new Map(SCRIPTED.map((tune) => [tuneId(tune.key), tune.record]));
  storage.onMessage((request) => {
    switch (request.kind) {
      case 'get-bytes':
        storage.send({ kind: 'bytes', id: request.id, bytes: null });
        break;
      case 'get-index':
        storage.send({
          kind: 'index',
          id: request.id,
          record: records.get(tuneId(request)) ?? null,
        });
        break;
      case 'put-index':
        storage.send({ kind: 'stored', id: request.id });
        break;
    }
  });
  host.connectStorage(storeEnd);

  const [playbackEnd, ui] = createLinkPair<PlaybackInbound, PlaybackOutbound>();
  const tunes = new Map<string, EngineTune['status']>();
  let state: EngineState | null = null;
  let timing: TimingSnapshot | null = null;
  let timings = 0;
  let activities = 0;
  let available = 0;
  ui.onMessage((message) => {
    switch (message.kind) {
      case 'outputs':
        available = message.states.filter((entry) => entry.state === 'available').length;
        break;
      case 'engine-state':
        state = message.state;
        break;
      case 'engine-tunes':
        for (const entry of message.tunes) tunes.set(tuneId(entry.tune), entry.status);
        break;
      case 'timing':
        timing = message.timing;
        timings++;
        break;
      case 'activity':
        activities++;
        break;
    }
  });
  host.connect(playbackEnd);

  const send = (command: EngineCommand): void => ui.send({ kind: 'engine', command });
  const decks = (): readonly EngineDeckState[] => state?.decks ?? [];
  const deck = (id: string): EngineDeckState | undefined =>
    decks().find((entry) => entry.id === id);
  const plays = (id: string, clip: string): boolean =>
    deck(id)?.clips.some((entry) => entry.id === clip && entry.status === 'playing') === true;

  ui.send({
    kind: 'devices',
    devices: OUTPUTS.map((output, index) => aDevice({ id: `dev-${index + 1}`, output })),
  });
  await until(() => available === DECKS.length, 'eight available devices');

  send({ kind: 'mix', auto: true, hold: 'beat' });
  send({ kind: 'arrange', decks: DECKS, moves: [], gone: [] });
  for (const { key, bytes } of TUNES) send({ kind: 'give-tune', sidHash: key.sidHash, bytes });
  send({ kind: 'ready-tunes', tunes: TUNES.map((tune) => tune.key) });
  await until(
    () => TUNES.every((tune) => tunes.get(tuneId(tune.key)) === 'ready'),
    'eight ready tunes',
    30_000,
  );

  return {
    errors,
    send,
    decks,
    deck,
    plays,
    bpm: () => state?.bpm ?? 0,
    again: () => state?.again ?? [],
    timing: () => timing,
    timings: () => timings,

    /** Launches on every deck and waits until each is heard. */
    async launch(number: number): Promise<void> {
      const starts = everyDeck(number);
      send({ kind: 'launch', wait: 4, starts });
      await until(
        () => starts.every((start) => plays(start.deck, start.clip.id)),
        `launch ${number} on every deck`,
      );
    },

    /**
     * Stops every deck and checks that nothing more is released. The silence stays well inside the
     * two seconds after which the meters start their figures again.
     */
    async stopEverything(): Promise<void> {
      send({ kind: 'stop', deck: null });
      await until(
        () => decks().every((entry) => entry.clips.length === 0 && entry.waiting.length === 0),
        'every deck to stop',
      );
      await sleep(300);
      const before = activities;
      await sleep(400);
      // Nothing drains the ports once the report tick has stopped; a command starts it again, so
      // that whatever was released meanwhile is said.
      send({ kind: 'stop', deck: null });
      await sleep(100);
      expect(activities).toBe(before);
    },
  };
}

describe('the engine with eight decks on real time', () => {
  it('keeps time through launches, a pause, a move, a dragged tempo, a stop and Play', async () => {
    const r = await aPerformance();

    await r.launch(1);
    await sleep(1000);
    const intoSilence = r.timing()!.launches;
    await r.launch(2);
    await sleep(500);
    await r.launch(3);
    const last = everyDeck(3);

    r.send({ kind: 'pause', deck: 'deck-3' });
    await until(() => r.deck('deck-3')?.clips[0]?.status === 'paused', 'the pause');
    await sleep(300);
    r.send({ kind: 'resume', deck: 'deck-3', wait: 0 });
    await until(() => r.plays('deck-3', last[2].clip.id), 'the resume');

    const moved = last[0].clip.id;
    r.send({ kind: 'arrange', decks: DECKS, moves: [{ clip: moved, to: 'deck-2' }], gone: [] });
    await until(
      () => r.plays('deck-2', moved) && r.deck('deck-1')?.clips.length === 0,
      'the clip to move',
    );

    const bpms = Array.from({ length: 30 }, (_, index) => 118 + (index % 15));
    for (const bpm of bpms) {
      r.send({ kind: 'tempo', bpm });
      await sleep(33);
    }
    await until(() => Math.abs(r.bpm() - bpms[bpms.length - 1]) < 0.5, 'the last tempo');
    await sleep(300);

    await r.stopEverything();
    const again = r.again();
    // Every deck but the one the clip left.
    expect(again).toHaveLength(DECKS.length - 1);
    r.send({ kind: 'play', from: 'where-it-stopped' });
    await until(() => again.every(({ deck, clip }) => r.plays(deck, clip)), 'Play to bring back');
    await sleep(1000);

    const reports = r.timings();
    await r.stopEverything();
    await until(() => r.timings() > reports, 'the last timing');

    const timing = r.timing()!;
    expect(timing.released).toBeGreaterThan(0);
    expect(timing.lateFrames).toBeLessThanOrEqual(timing.released * MAX_LATE_SHARE);
    expect(timing.launches - intoSilence).toBeGreaterThanOrEqual(MIN_LAUNCHES);
    expect(timing.worstLaunchFrames).toBeLessThanOrEqual(MAX_LAUNCH_FRAMES);
    expect(r.decks().flatMap((entry) => entry.failure ?? [])).toEqual([]);
    expect(r.errors).toEqual([]);
  }, 60_000);
});
