import type { ClipMove, EngineClip } from '@live-sid/core';
import { afterEach, describe, expect, it } from 'vitest';
import { beatTune, type BeatTune } from '../testing/beat-tune.js';
import { aDeck, clipOf, createEngineRig, type EngineRig } from '../testing/engine-rig.js';

const DECKS = [1, 2, 3];
const THREE = DECKS.map((deck) => aDeck(deck));
/** The longest frame heard, and the 10 ms a take-over keeps between its gate-off and the new tune. */
const APART_MS = 21 + 10;
/** Past every line: eight beats at the slowest tempo here, and more. */
const EVERY_LINE_MS = 6000;

const tunes = [
  beatTune({ mark: 11, beatFrames: 24, firstBeat: 6, beats: 8 }),
  beatTune({ mark: 22, beatFrames: 25, firstBeat: 3, beats: 8 }),
  beatTune({ mark: 33, beatFrames: 26, firstBeat: 9, beats: 8 }),
  beatTune({ mark: 44, beatFrames: 24, firstBeat: 0, beats: 8 }),
];
/** Tunes with no record, each scanned when first launched. */
const unscanned = [55, 66, 77, 88, 99, 111].map((mark) =>
  beatTune({ mark, beatFrames: 24, firstBeat: 0, beats: 4 }),
);

const WAYS = [
  'launch',
  'launch at once',
  'launch of a tune being scanned',
  'restart',
  'resume',
  'pause',
  'stop',
  'stop all',
  'play',
  'a playing clip moved in',
  'two moved in',
  'the playing clip moved out',
  'the playing and the latest clip moved out',
  'the clip gone',
] as const;
type Way = (typeof WAYS)[number];

const STATES = [
  'idle',
  'playing',
  'paused',
  'playing with one waiting',
  'playing with one being scanned',
] as const;
type State = (typeof STATES)[number];

/** An interface over the rig: it knows its clips, and where it last put each. */
async function aStage() {
  const rig = await createEngineRig({ holdScans: true });
  await rig.ready(...tunes);
  for (const tune of unscanned) await rig.store.putBytes(tune.key.sidHash, tune.bytes);
  rig.send({ kind: 'mix', auto: true, hold: 'beat' });
  rig.arrange(THREE);

  const marks = new Map<string, number>();
  const home = new Map<string, number>();
  const held: BeatTune[] = [];
  let clips = 0;
  let scans = 0;

  function clip(tune: BeatTune): EngineClip {
    const made = clipOf(`k${++clips}`, tune);
    marks.set(made.id, tune.mark);
    return made;
  }

  function launch(deck: number, wait: number, tune = tunes[clips % tunes.length]): void {
    const made = clip(tune);
    home.set(made.id, deck);
    rig.launch(wait, [deck, made]);
  }

  function launchUnscanned(deck: number): void {
    const tune = unscanned[scans++ % unscanned.length];
    held.push(tune);
    launch(deck, 4, tune);
  }

  /** The clip the deck plays, else the last the interface put there. */
  function clipOn(deck: number): string | undefined {
    return rig.playing(deck)[0] ?? [...home].reverse().find(([, on]) => on === deck)?.[0];
  }

  function move(moves: readonly (readonly [clip: string, deck: number])[]): void {
    for (const [moved, deck] of moves) home.set(moved, deck);
    rig.arrange(
      THREE,
      moves.map(([moved, deck]): ClipMove => ({ clip: moved, to: `deck-${deck}` })),
    );
  }

  function moveIn(deck: number, count: number): void {
    const playing = DECKS.filter((other) => other !== deck).flatMap((other) => rig.playing(other));
    move(playing.slice(0, count).map((moved) => [moved, deck]));
  }

  function run(way: Way, deck: number): void {
    const id = `deck-${deck}`;
    switch (way) {
      case 'launch':
        return launch(deck, 4);
      case 'launch at once':
        return launch(deck, 0);
      case 'launch of a tune being scanned':
        return launchUnscanned(deck);
      case 'restart':
      case 'pause':
      case 'stop':
        return rig.send({ kind: way, deck: id });
      case 'resume':
        return rig.send({ kind: way, deck: id, wait: 0 });
      case 'stop all':
        return rig.send({ kind: 'stop', deck: null });
      case 'play':
        return rig.send({ kind: 'play', from: 'where-it-stopped' });
      case 'a playing clip moved in':
        return moveIn(deck, 1);
      case 'two moved in':
        return moveIn(deck, 2);
      case 'the playing clip moved out': {
        const moved = clipOn(deck);
        if (moved !== undefined) move([[moved, (deck % DECKS.length) + 1]]);
        return;
      }
      case 'the playing and the latest clip moved out': {
        // The latest is the one that waits, if any does. The playing one is listed first.
        const playing = rig.playing(deck)[0];
        const latest = [...home].reverse().find(([id, on]) => on === deck && id !== playing)?.[0];
        move(
          [playing, latest].flatMap((moved, index): [string, number][] =>
            moved === undefined ? [] : [[moved, ((deck + index) % DECKS.length) + 1]],
          ),
        );
        return;
      }
      case 'the clip gone': {
        const gone = clipOn(deck);
        if (gone === undefined) return;
        home.delete(gone);
        return rig.arrange(THREE, [], [gone]);
      }
    }
  }

  /** Lets every held scan go on, and waits for its tune. */
  async function release(): Promise<void> {
    for (const tune of held.splice(0)) {
      const ready = () =>
        rig.engine
          .takeTunes(true)
          .some((made) => made.tune.sidHash === tune.key.sidHash && made.status === 'ready');
      for (let i = 0; i < 1000 && !ready(); i++) {
        rig.work.release(tune.key);
        await rig.turn();
      }
      expect(ready()).toBe(true);
    }
  }

  /** Deck 1 in this state, with the other decks playing or never used. */
  async function set(state: State, others: boolean): Promise<void> {
    const first: (readonly [number, EngineClip])[] = [];
    if (state !== 'idle') first.push([1, clip(tunes[0])]);
    if (others) first.push([2, clip(tunes[1])], [3, clip(tunes[2])]);
    for (const [deck, made] of first) home.set(made.id, deck);
    rig.launch(0, ...first);
    await rig.run(1000);
    if (state === 'paused') run('pause', 1);
    if (state === 'playing with one waiting') launch(1, 8);
    if (state === 'playing with one being scanned') launchUnscanned(1);
    await rig.run(100);
  }

  /** Nothing waits, and every device sounds exactly what is reported of it. */
  async function settle(): Promise<void> {
    await rig.run(100);
    await release();
    await rig.run(EVERY_LINE_MS);

    const { decks } = rig.engine.state;
    expect(decks.map((deck) => deck.waiting)).toEqual([[], [], []]);
    expect(decks.filter((deck) => deck.clips.length > 1)).toEqual([]);
    const reported = decks.flatMap((deck) => deck.clips.map((made) => made.id));
    expect(new Set(reported).size).toBe(reported.length);
    // Each is where the interface last put it: a clip moved while it waited was let go.
    const placed = decks.flatMap((deck) => deck.clips.map((made) => [made.id, deck.id]));
    expect(placed).toEqual(reported.map((id) => [id, `deck-${home.get(id)}`]));

    const heard = DECKS.map((deck) => rig.playing(deck)[0]);
    // A lap's wrap closes every gate for one frame, so a sounding device is looked at twice.
    expect(DECKS.map((deck) => rig.mark(deck) ?? rig.chip(deck).markAt(rig.time.ms - 25))).toEqual(
      heard.map((id) => (id === undefined ? null : marks.get(id))),
    );
    const silent = DECKS.filter((_, index) => heard[index] === undefined);
    const sent = () => silent.map((deck) => rig.chip(deck).packets().length);
    expect(silent.map((deck) => rig.chip(deck).gatesOpenAt(rig.time.ms))).not.toContain(true);
    const before = sent();
    await rig.run(500);
    expect(sent()).toEqual(before);

    for (const deck of DECKS) expectUnbroken(deck);
    expect(rig.warnings).toEqual([]);
    expect(rig.errors).toEqual([]);
  }

  /** Between a start and a stop no two frames are far apart, and neither cuts a sounding note. */
  function expectUnbroken(deck: number): void {
    let last: number | null = null;
    let open = false;
    for (const step of rig.chip(deck).steps()) {
      if (step.kind === 'frame') {
        if (last !== null) expect(step.atMs - last).toBeLessThan(APART_MS);
        last = step.atMs;
        open = step.gatesOpen;
      } else {
        expect({ deck, [step.kind]: step.atMs, gatesOpen: open }).toMatchObject({
          gatesOpen: false,
        });
        last = null;
      }
    }
  }

  return { rig, run, set, settle, release };
}

let stage: Awaited<ReturnType<typeof aStage>>;
afterEach(() => stage.rig.dispose());

/** A take-over on deck 1: its device stays in one run from the moment the ways were given. */
async function expectTakenOver(rig: EngineRig, ways: () => void): Promise<void> {
  const transport = rig.chip(1).transport().length;
  ways();
  await stage.settle();
  expect(rig.playing(1)).toHaveLength(1);
  expect(rig.chip(1).transport()).toHaveLength(transport);
}

describe('each way in alone', () => {
  describe.each([true, false])('with the other decks playing: %s', (others) => {
    it.each(STATES.flatMap((state) => WAYS.map((way) => [way, state] as const)))(
      '%s, on a deck %s',
      async (way, state) => {
        stage = await aStage();
        await stage.set(state, others);
        const takesOver =
          state !== 'idle' && state !== 'paused' && (way === 'launch' || way === 'launch at once');
        if (takesOver) {
          await expectTakenOver(stage.rig, () => stage.run(way, 1));
        } else {
          stage.run(way, 1);
          await stage.settle();
        }
      },
    );
  });
});

describe('every pair of ways in one turn on a playing deck', () => {
  it.each(WAYS.flatMap((first) => WAYS.map((second) => [first, second] as const)))(
    '%s, then %s',
    async (first, second) => {
      stage = await aStage();
      await stage.set('playing', true);
      stage.run(first, 1);
      stage.run(second, 1);
      await stage.settle();
    },
  );
});

/** A small seeded generator (mulberry32): the same seed, the same run. */
function random(seed: number): (below: number) => number {
  let state = seed + 1;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * below);
  };
}

describe('six ways at random gaps over three decks', () => {
  it.each(Array.from({ length: 200 }, (_, seed) => seed))('seed %i', async (seed) => {
    const pick = random(seed);
    stage = await aStage();
    await stage.set(STATES[pick(STATES.length)], pick(4) > 0);
    const done: string[] = [];
    try {
      for (let step = 0; step < 6; step++) {
        const way = WAYS[pick(WAYS.length)];
        const deck = DECKS[pick(DECKS.length)];
        const gap = pick(4) === 0 ? 0 : pick(31) * 10;
        done.push(`${way} on deck ${deck}, then ${gap} ms`);
        stage.run(way, deck);
        await stage.rig.run(gap);
        if (pick(4) === 0) await stage.release();
      }
      await stage.settle();
    } catch (error) {
      console.log(`seed ${seed}:\n${done.join('\n')}`);
      throw error;
    }
  });
});
