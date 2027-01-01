import { PAL_PHI2_HZ } from '@sidablist/core';
import { describe, expect, it } from 'vitest';
import { STILL_TIME_BASE64 } from '../__fixtures__/still-time.js';
import { decodeBundledTune } from '../__fixtures__/index.js';
import { createDj } from '../dj.js';
import { createInlineHeavyWork } from '../heavy-work/inline.js';
import type { DeckId } from '../messages/commands.js';
import type { DjReport } from '../messages/reports.js';
import { openTune } from '../open-tune.js';
import type { Dj } from '../plugs.js';
import { FakeTime, ManualWake } from '../testing/harness.js';
import { HoldingSink } from '../testing/holding-sink.js';
import { ALLOCATION_NOISE_BYTES, measureAllocation } from '../testing/measure-allocation.js';
import { MixRig } from '../testing/mix-rig.js';
import { createMixDj } from './mix-dj.js';

/** Wakes a pass fires: enough for a small object a wake to show above the noise. */
const WAKES = 20_000;
const LONG_RUN_MS = 120_000;

describe('a wake with nothing changed', { timeout: LONG_RUN_MS }, () => {
  it('allocates nothing on a desk with a start waiting and decks held', async () => {
    const rig = new MixRig();
    rig.add('a', 'b', 'c');
    await rig.play('a', 1);
    rig.mix({ kind: 'pause', deck: 'a' });
    const opening = rig.holdOpen(2);
    rig.ready('b', 2);
    rig.start(['b', 'next']);
    await rig.run(200);
    const { wake } = rig;
    expect(wake.running).toBe(true);
    const pictures = rig.pictures.length;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < WAKES; i++) wake.fire();
      },
      { warmup: 4 },
    );

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    expect(rig.pictures.length).toBe(pictures);
    opening.release();
    rig.dispose();
  });

  it('allocates nothing on a desk with a start waiting for a line beside a playing deck', async () => {
    const rig = new MixRig();
    rig.add('a', 'b');
    await rig.play('a', 1);
    rig.ready('b', 2, { grid: { beatFrames: 24, beatOneFrame: 3 } });
    await rig.settle();
    rig.startOn(64, ['b', 'next']);
    await rig.run(200);
    const { wake } = rig;
    expect(rig.deck('b').waiting?.lineAtMs).toBeGreaterThan(rig.time.ms);
    const pictures = rig.pictures.length;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < WAKES; i++) wake.fire();
      },
      { warmup: 4 },
    );

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    expect(rig.pictures.length).toBe(pictures);
    rig.dispose();
  });

  it('allocates nothing on a desk with a deck rendering ahead and nothing due', async () => {
    const rig = new MixRig();
    rig.add('a', 'b');
    await rig.play('a', 1);
    await rig.play('b', 2);
    const { wake } = rig;
    const pictures = rig.pictures.length;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < WAKES; i++) wake.fire();
      },
      { warmup: 4 },
    );

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    expect(rig.pictures.length).toBe(pictures);
    rig.dispose();
  });

  it('allocates nothing with a deck that leads without following and one that follows', async () => {
    const rig = new MixRig();
    rig.add('a', 'b');
    const grid = { beatFrames: 24, beatOneFrame: 0 };
    for (const [deck, mark] of [
      ['a', 1],
      ['b', 2],
    ] as const) {
      rig.ready(deck, mark, { grid });
      await rig.settle();
      rig.start([deck, 'next']);
      await rig.run(200);
    }
    rig.mix({ kind: 'lead', deck: 'a' });
    rig.mix({ kind: 'follow', deck: 'b', on: true });
    await rig.run(500);
    const { wake } = rig;
    const pictures = rig.pictures.length;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < WAKES; i++) wake.fire();
      },
      { warmup: 4 },
    );

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    expect(rig.pictures.length).toBe(pictures);
    expect(rig.picture()).toMatchObject({
      leader: 'a',
      decks: [{ onBeat: true }, { onBeat: true }],
    });
    rig.dispose();
  });

  it('allocates nothing in heardAt', async () => {
    const rig = new MixRig();
    rig.add('a');
    await rig.play('a', 1);
    const into = { tag: '', frame: 0, lap: 0, framesPerMs: 0 };
    let answered = 0;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < WAKES; i++) {
          if (rig.dj.heardAt('a', 1150 + (i % 50), into)) answered++;
        }
      },
      { warmup: 4 },
    );

    expect(answered).toBeGreaterThan(WAKES);
    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    rig.dispose();
  });
});

const EIGHT: readonly DeckId[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
/**
 * Ticks of 20 ms a pass runs eight decks for, about a frame of each deck a tick: few enough that the
 * boxed due times fill no young generation.
 */
const TICKS = 1_000;
/** Passes each desk runs before either is measured. */
const MIXED_PASSES = 4;
/**
 * The speed of the plain decks. A following deck's interval is a fraction of a microsecond off a
 * whole one, which its report boxes; the plain decks are given a speed that does the same, so the
 * two differ only in what following costs.
 */
const PLAIN_SPEED = 1.001;
/** As `FOLLOWING_BYTES_A_FRAME` of the deck's specs: half of one boxed double. */
const FOLLOWING_BYTES_A_FRAME = 8;
const GRID = { beatFrames: 24, beatOneFrame: 0 };

/**
 * Eight decks of one desk playing one tune into sinks that keep nothing, with report plugs that do
 * no more than count: the plain desk, or the mix desk with every deck following.
 */
async function eightDecks(desk: 'plain' | 'following') {
  const bytes = decodeBundledTune(STILL_TIME_BASE64);
  const opened = openTune(bytes, 1, { grid: GRID });
  const time = new FakeTime();
  const wake = new ManualWake();
  const sinks = EIGHT.map(() => new HoldingSink({ retain: false }));
  const seen = { frames: 0, pictures: 0 };
  const plugs = {
    time,
    wake,
    heavyWork: createInlineHeavyWork(),
    fetchTune: () => Promise.resolve(bytes),
    report: (message: DjReport): void => {
      if (message.kind === 'update') seen.frames++;
    },
  };
  const add = (dj: Dj): void => {
    EIGHT.forEach((deck, i) => {
      dj.send({ kind: 'add-deck', deck });
      dj.setOutput(deck, { sink: sinks[i], targetClockHz: PAL_PHI2_HZ, lookaheadMs: 60 });
    });
  };
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
  const run = (ticks: number): void => {
    for (let i = 0; i < ticks; i++) {
      time.ms += 20;
      for (const sink of sinks) sink.advanceTo(time.ms);
      wake.fire();
    }
  };

  let dj: Dj;
  let mix: ReturnType<typeof createMixDj> | null = null;
  if (desk === 'plain') {
    dj = createDj(plugs);
    add(dj);
    for (const deck of EIGHT) {
      dj.send({ kind: 'load', deck, tune: 'still-time', subtune: 1, ends: 'playing' });
    }
  } else {
    mix = createMixDj({
      ...plugs,
      fetchOpened: () => Promise.resolve(opened),
      mixReport: () => {
        seen.pictures++;
      },
    });
    dj = mix;
    add(dj);
    mix.mix({ kind: 'auto-lead', on: true });
    for (const deck of EIGHT) {
      mix.mix({ kind: 'follow', deck, on: true });
      const load = { tune: 'still-time', subtune: 1, trackLoop: null, grid: GRID, ratio: null };
      mix.mix({ kind: 'ready', deck, tag: deck, ...load });
    }
    await settle();
    mix.mix({ kind: 'start', starts: EIGHT.map((deck) => ({ deck, from: 'next' })), beats: 0 });
  }
  const ticks = async (count: number): Promise<void> => {
    for (let i = 0; i < count; i++) {
      await settle();
      run(1);
    }
  };
  await ticks(50);
  if (mix === null) {
    for (const deck of EIGHT) dj.send({ kind: 'speed', deck, value: PLAIN_SPEED });
    await ticks(50);
  }
  return { dj, mix, time, run, seen };
}

/** What `TICKS` ticks of `decks` allocate for each frame rendered. */
async function bytesAFrame(decks: Awaited<ReturnType<typeof eightDecks>>): Promise<number> {
  const { run, seen } = decks;
  const passes: number[] = [];
  const { heapGrowthBytes, scavenges } = await measureAllocation(
    () => {
      const before = seen.frames;
      run(TICKS);
      passes.push(seen.frames - before);
    },
    { warmup: 8 },
  );
  const frames = passes.at(-1)!;
  expect(frames).toBeGreaterThanOrEqual(TICKS * EIGHT.length);
  // A collection would take back what it is the growth of the heap that measures.
  expect(scavenges).toBe(0);
  return heapGrowthBytes / frames;
}

describe('eight decks rendering', { timeout: LONG_RUN_MS }, () => {
  it('allocates no more a frame with all eight following than eight plain decks do', async () => {
    const plain = await eightDecks('plain');
    const following = await eightDecks('following');
    // What the engine boxes on the frame path turns on what it has seen there, so it sees both desks
    // before either is measured.
    for (let i = 0; i < MIXED_PASSES; i++) {
      plain.run(TICKS);
      following.run(TICKS);
    }
    const plainBytes = await bytesAFrame(plain);
    plain.dj.dispose();
    const pictures = following.seen.pictures;
    const followingBytes = await bytesAFrame(following);

    expect(following.seen.pictures).toBe(pictures);
    for (const deck of EIGHT) {
      expect(following.mix!.stands(deck)).toMatchObject({ follows: true, onBeat: true });
    }
    expect(followingBytes, `${followingBytes} against ${plainBytes}`).toBeLessThan(
      plainBytes + FOLLOWING_BYTES_A_FRAME,
    );
    following.dj.dispose();
  });

  it('allocates nothing in heardAt over eight following decks', async () => {
    const { mix, time, dj } = await eightDecks('following');
    const into = { tag: '', frame: 0, lap: 0, framesPerMs: 0 };
    let answered = 0;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < WAKES; i++) {
          if (mix!.heardAt(EIGHT[i % EIGHT.length], time.ms - (i % 50), into)) answered++;
        }
      },
      { warmup: 4 },
    );

    expect(answered).toBeGreaterThan(WAKES);
    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    dj.dispose();
  });
});
