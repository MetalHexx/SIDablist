import type { HeldGrid } from '@sidablist/analysis';
import { milliseconds } from '@sidablist/core';
import { describe, expect, it } from 'vitest';
import type { DeckId } from '../messages/commands.js';
import {
  AHEAD_MS,
  MixRig,
  counting,
  countOf,
  framesOf,
  gateOpen,
  markOf,
  tagOf,
} from '../testing/mix-rig.js';
import type { TempoRatio } from './commands.js';
import type { MixStarted } from './reports.js';

const CALL_US = counting(1).playIntervalUs;
/** The time between a tune's play calls at its own speed. */
const CALL_MS = CALL_US / 1000;
/** The mix's beat at the tempo a desk starts with. */
const BEAT_MS = 500;
const EIGHT: readonly DeckId[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

interface Load {
  readonly deck: DeckId;
  readonly mark: number;
  /** The beat length of the tune in frames; a tune with no beat has none. */
  readonly beatFrames?: number;
  /** The frame of its first beat, or of a later one. */
  readonly beatOneFrame?: number;
  readonly ratio?: TempoRatio;
}

const gridOf = (beatFrames: number, beatOneFrame = 0): HeldGrid => ({ beatFrames, beatOneFrame });

/** A tune's own tempo under a grid of `beatFrames`. */
const bpmOf = (beatFrames: number): number => 60e6 / (beatFrames * CALL_US);

function desk(...ids: DeckId[]): MixRig {
  const rig = new MixRig();
  rig.add(...ids);
  return rig;
}

/** Readies the tunes and lets them open. */
async function ready(rig: MixRig, ...loads: Load[]): Promise<void> {
  for (const { deck, mark, beatFrames, beatOneFrame, ratio } of loads) {
    rig.ready(deck, mark, {
      ...(beatFrames === undefined ? {} : { grid: gridOf(beatFrames, beatOneFrame) }),
      ...(ratio === undefined ? {} : { ratio }),
    });
  }
  await rig.settle();
}

function follow(rig: MixRig, ...decks: DeckId[]): void {
  for (const deck of decks) rig.mix({ kind: 'follow', deck, on: true });
}

/** Starts a following tune of 25 frames a beat as the first sound of the mix: beat 0 is its top. */
async function leading(rig: MixRig, deck: DeckId = 'a', mark = 1): Promise<number> {
  follow(rig, deck);
  await ready(rig, { deck, mark, beatFrames: 25 });
  rig.start([deck, 'next']);
  await rig.run(200);
  return heardOf(rig, deck).beatAtMs!;
}

/** The latest `started` for the deck. */
function heardOf(rig: MixRig, deck: DeckId): MixStarted {
  const found = rig.starteds.filter((report) => report.deck === deck).pop();
  if (found === undefined) throw new Error(`deck ${deck} reported no start`);
  return found;
}

const sentTo = (rig: MixRig, deck: DeckId): number => framesOf(rig.port(deck)).length;

/** The stamp of the frame that plays tune frame `frame` of tune `mark`, among those from `since`. */
function stampOf(rig: MixRig, deck: DeckId, mark: number, frame: number, since = 0): number {
  const found = framesOf(rig.port(deck))
    .slice(since)
    .find((packet) => markOf(packet) === mark && countOf(packet) === (frame + 1) % 256);
  if (found === undefined) throw new Error(`deck ${deck} never played frame ${frame} of ${mark}`);
  return found.stampMs;
}

/** The first frame of tune `mark` on the deck's wire, among those from `since`. */
function firstOf(rig: MixRig, deck: DeckId, mark: number, since = 0) {
  const found = framesOf(rig.port(deck))
    .slice(since)
    .find((packet) => markOf(packet) === mark);
  if (found === undefined) throw new Error(`deck ${deck} never played tune ${mark}`);
  return { stampMs: found.stampMs, frame: countOf(found)! - 1 };
}

/** Holds the deck's first frame of tune `mark` to tune frame `frame`, stamped `atMs`. */
function expectFirst(
  rig: MixRig,
  deck: DeckId,
  mark: number,
  frame: number,
  atMs: number,
  since = 0,
): void {
  const first = firstOf(rig, deck, mark, since);
  expect(first.frame).toBe(frame);
  expect(Math.abs(first.stampMs - atMs)).toBeLessThan(1e-3);
}

/** How far `atMs` is from a whole number of beats after `beatZeroMs`. */
function offBeatMs(atMs: number, beatZeroMs: number, beatMs = BEAT_MS): number {
  const beats = (atMs - beatZeroMs) / beatMs;
  return Math.abs(beats - Math.round(beats)) * beatMs;
}

/** Runs until the desk has fixed the start waiting on the deck. */
async function untilFixed(rig: MixRig, deck: DeckId): Promise<void> {
  for (let i = 0; i < 2000 && rig.dj.stands(deck)?.waiting != null; i++) await rig.run(5);
  expect(rig.dj.stands(deck)?.waiting).toBeNull();
}

describe('a start on a line', () => {
  /** Tempos, ratios and lead-ins all apart, every one in reach of a mix at 120. */
  const SHAPES: readonly Omit<Load, 'deck' | 'mark'>[] = [
    { beatFrames: 25 },
    { beatFrames: 24, beatOneFrame: 1 },
    { beatFrames: 27.5, beatOneFrame: 5 },
    { beatFrames: 22, beatOneFrame: 9 },
    { beatFrames: 30, beatOneFrame: 13 + 2 * 30 },
    { beatFrames: 50, beatOneFrame: 41 },
    { beatFrames: 12.5, beatOneFrame: 11 },
    { beatFrames: 26, beatOneFrame: 23 },
  ];

  /** Reads every deck's first beat off its wire and holds it against the line it reported. */
  function expectOnOneLine(rig: MixRig, firstMark: number): number {
    const lineAtMs = heardOf(rig, 'a').lineAtMs!;
    for (const [i, deck] of EIGHT.entries()) {
      const { beatFrames, beatOneFrame = 0 } = SHAPES[i];
      const beat = beatOneFrame % beatFrames!;
      const stamp = stampOf(rig, deck, firstMark + i, beat);
      expect(Math.abs(stamp - lineAtMs), `deck ${deck}`).toBeLessThan(1e-3);
      const report = heardOf(rig, deck);
      expect(report).toMatchObject({ tag: tagOf(firstMark + i), from: 'next', beatAtMs: stamp });
      expect(Math.abs(report.lineAtMs! - lineAtMs)).toBeLessThan(1e-3);
    }
    return lineAtMs;
  }

  async function round(rig: MixRig, firstMark: number): Promise<void> {
    await ready(rig, ...EIGHT.map((deck, i) => ({ deck, mark: firstMark + i, ...SHAPES[i] })));
    rig.startOn(4, ...EIGHT.map((deck) => [deck, 'next'] as const));
  }

  it('puts eight first beats on it, over three rounds of take-overs', async () => {
    const rig = desk(...EIGHT);
    follow(rig, ...EIGHT);
    await round(rig, 1);
    await rig.run(4000);
    const lines = [expectOnOneLine(rig, 1)];

    for (const firstMark of [11, 21, 31]) {
      await round(rig, firstMark);
      await rig.run(4000);
      lines.push(expectOnOneLine(rig, firstMark));
    }

    for (const lineAtMs of lines)
      expect(offBeatMs(lineAtMs, lines[0], 4 * BEAT_MS)).toBeLessThan(1e-3);
    expect(rig.starteds).toHaveLength(32);
    rig.dispose();
  });

  it('puts them on it when the tempo moves during the wait, and shows it move', async () => {
    const rig = desk(...EIGHT);
    follow(rig, ...EIGHT);
    await round(rig, 1);
    await rig.run(4000);

    for (const [firstMark, bpm] of [
      [11, 131],
      [21, 108],
    ]) {
      await round(rig, firstMark);
      await rig.run(100);
      const before = rig.deck('a').waiting!.lineAtMs!;
      rig.mix({ kind: 'tempo', bpm });
      await rig.run(100);
      const after = rig.deck('a').waiting!.lineAtMs!;
      expect(after).not.toBe(before);
      await rig.run(4000);
      expect(Math.abs(expectOnOneLine(rig, firstMark) - after)).toBeLessThan(1e-3);
    }
    rig.dispose();
  });

  it('pressed too close to one, or ready after it, takes the next', async () => {
    const rig = desk('a', 'b', 'c');
    const zeroMs = await leading(rig);
    follow(rig, 'b', 'c');
    await ready(rig, { deck: 'b', mark: 2, beatFrames: 25 });
    /** When the fourth line falls, before the sink's schedule-ahead. */
    const dueMs = zeroMs - AHEAD_MS + 4 * BEAT_MS;
    await rig.run(dueMs - 5 - rig.time.ms);

    rig.startOn(1, ['b', 'next']);
    expect(rig.dj.stands('b')!.waiting!.lineAtMs).toBeCloseTo(zeroMs + 5 * BEAT_MS, 6);
    await rig.run(900);
    expect(Math.abs(heardOf(rig, 'b').beatAtMs! - zeroMs - 5 * BEAT_MS)).toBeLessThan(1e-3);

    const opening = rig.holdOpen(3);
    rig.ready('c', 3, { grid: gridOf(25) });
    rig.startOn(4, ['c', 'next']);
    await rig.run(100);
    expect(rig.dj.stands('c')!.waiting).toEqual({ from: 'next', tag: tagOf(3), lineAtMs: null });
    // Past the line it would have taken, had its tune been ready.
    await rig.run(zeroMs + 12 * BEAT_MS + 100 - rig.time.ms);
    opening.release();
    await rig.run(2500);

    expect(Math.abs(heardOf(rig, 'c').beatAtMs! - zeroMs - 16 * BEAT_MS)).toBeLessThan(1e-3);
    rig.dispose();
  });

  it('plays a tune at half and one at double, each on its own beat', async () => {
    const rig = desk('a', 'b', 'c');
    await leading(rig);
    follow(rig, 'b', 'c');
    await ready(
      rig,
      { deck: 'b', mark: 2, beatFrames: 50, beatOneFrame: 7, ratio: 'half' },
      { deck: 'c', mark: 3, beatFrames: 12.5, beatOneFrame: 2, ratio: 'double' },
    );

    rig.startOn(4, ['b', 'next'], ['c', 'next']);
    await rig.run(4000);

    const lineAtMs = heardOf(rig, 'b').lineAtMs!;
    expect(Math.abs(stampOf(rig, 'b', 2, 7) - lineAtMs)).toBeLessThan(1e-3);
    expect(Math.abs(stampOf(rig, 'c', 3, 2) - lineAtMs)).toBeLessThan(1e-3);
    // Two of the mix's beats to one of b's, and half of one to one of c's.
    expect(stampOf(rig, 'b', 2, 7 + 50) - lineAtMs).toBeCloseTo(2 * BEAT_MS, 6);
    expect(stampOf(rig, 'c', 3, 2 + 25) - lineAtMs).toBeCloseTo(BEAT_MS, 6);
    expect(rig.dj.stands('b')).toMatchObject({ ratio: 'half', onBeat: true });
    expect(rig.dj.stands('c')).toMatchObject({ ratio: 'double', onBeat: true });
    rig.dispose();
  });

  it('counts a first beat far into a tune back to its lead-in', async () => {
    const rig = desk('a', 'b');
    await leading(rig);
    follow(rig, 'b');
    await ready(rig, { deck: 'b', mark: 2, beatFrames: 25, beatOneFrame: 510 });

    rig.startOn(4, ['b', 'next']);
    await rig.run(3000);

    const report = heardOf(rig, 'b');
    expect(stampOf(rig, 'b', 2, 10)).toBe(report.beatAtMs);
    expect(Math.abs(report.beatAtMs! - report.lineAtMs!)).toBeLessThan(1e-3);
    expect(report.atMs).toBe(firstOf(rig, 'b', 2).stampMs);
    expect(report.lineAtMs! - report.atMs).toBeCloseTo(10 * CALL_MS * (bpmOf(25) / 120), 6);
    rig.dispose();
  });

  it('gives a deck that does not follow its own speed, with its first beat on the line', async () => {
    const rig = desk('a', 'b');
    await leading(rig);
    await ready(rig, { deck: 'b', mark: 2, beatFrames: 20, beatOneFrame: 14 });

    rig.startOn(4, ['b', 'next']);
    await rig.run(3000);

    const report = heardOf(rig, 'b');
    expect(Math.abs(report.beatAtMs! - report.lineAtMs!)).toBeLessThan(1e-3);
    expect(report.beatAtMs! - report.atMs).toBeCloseTo(14 * CALL_MS, 6);
    expect(rig.picture().bpm).toBe(120);
    rig.dispose();
  });

  it('over a leader that does not follow brings the new tempo, both first beats on it', async () => {
    const rig = desk('a', 'b');
    rig.mix({ kind: 'auto-lead', on: true });
    await ready(rig, { deck: 'a', mark: 1, beatFrames: 25 });
    rig.start(['a', 'next']);
    await rig.run(730);
    follow(rig, 'b');
    await ready(
      rig,
      { deck: 'a', mark: 2, beatFrames: 30, beatOneFrame: 23 },
      { deck: 'b', mark: 3, beatFrames: 25, beatOneFrame: 5 },
    );

    rig.startOn(4, ['a', 'next'], ['b', 'next']);
    await rig.run(4000);

    const [onA, onB] = [heardOf(rig, 'a'), heardOf(rig, 'b')];
    expect(Math.abs(onA.beatAtMs! - onA.lineAtMs!)).toBeLessThan(1e-3);
    expect(Math.abs(onB.beatAtMs! - onA.lineAtMs!)).toBeLessThan(1e-3);
    expect(rig.picture()).toMatchObject({
      leader: 'a',
      decks: [{ onBeat: true }, { onBeat: true }],
    });
    expect(rig.picture().bpm).toBeCloseTo(bpmOf(30), 9);
    rig.dispose();
  });

  it('is made by top on a playing deck, which plays again from there', async () => {
    const rig = desk('a');
    const zeroMs = await leading(rig);
    await rig.run(300);
    const sent = sentTo(rig, 'a');

    rig.startOn(4, ['a', 'top']);
    expect(rig.dj.stands('a')).toMatchObject({ state: 'playing', waiting: { from: 'top' } });
    await rig.run(2500);

    expect(heardOf(rig, 'a')).toMatchObject({ from: 'top', tag: tagOf(1) });
    expect(Math.abs(heardOf(rig, 'a').beatAtMs! - zeroMs - 4 * BEAT_MS)).toBeLessThan(1e-3);
    const restarted = framesOf(rig.port('a')).slice(sent);
    expect(restarted.filter((frame) => countOf(frame) === 1)).toHaveLength(1);
    rig.dispose();
  });

  it('is left for another by a second start on the waiting deck', async () => {
    const rig = desk('a');
    const zeroMs = await leading(rig);
    await ready(rig, { deck: 'a', mark: 2, beatFrames: 25 });

    rig.startOn(16, ['a', 'next']);
    await rig.run(100);
    rig.startOn(4, ['a', 'next']);
    await rig.run(9000);

    expect(Math.abs(heardOf(rig, 'a').beatAtMs! - zeroMs - 4 * BEAT_MS)).toBeLessThan(1e-3);
    expect(rig.starteds.map((report) => report.tag)).toEqual([tagOf(1), tagOf(2)]);
    expect(rig.warnings).toEqual([]);
    rig.dispose();
  });

  it('is cancelled while it waits', async () => {
    const rig = desk('a');
    await leading(rig);
    await ready(rig, { deck: 'a', mark: 2, beatFrames: 25 });

    rig.startOn(4, ['a', 'next']);
    await rig.run(100);
    rig.mix({ kind: 'cancel', deck: 'a' });
    await rig.run(2500);

    expect(rig.deck('a')).toMatchObject({ tag: tagOf(1), waiting: null, next: { state: 'ready' } });
    expect(framesOf(rig.port('a')).some((frame) => markOf(frame) === 2)).toBe(false);
    expect(rig.starteds).toHaveLength(1);
    rig.dispose();
  });

  it('of a deck that stands apart waits for nothing', async () => {
    const rig = desk('a', 'b');
    await leading(rig);
    await ready(rig, { deck: 'b', mark: 2, beatFrames: 25, beatOneFrame: 4 });
    rig.mix({ kind: 'apart', deck: 'b', on: true });
    const pressedMs = rig.time.ms;

    rig.startOn(16, ['b', 'next']);
    await rig.run(300);

    expect(firstOf(rig, 'b', 2)).toEqual({ stampMs: pressedMs + AHEAD_MS, frame: 0 });
    expect(heardOf(rig, 'b')).toMatchObject({ lineAtMs: null, beatAtMs: stampOf(rig, 'b', 2, 4) });
    rig.dispose();
  });
});

describe('a start that has been fixed', () => {
  it('stands as the new tune playing while the picture still shows it waiting', async () => {
    const rig = desk('a');
    const zeroMs = await leading(rig);
    await ready(rig, { deck: 'a', mark: 2, beatFrames: 25 });
    rig.startOn(4, ['a', 'next']);
    expect(rig.dj.stands('a')).toMatchObject({ tag: tagOf(1), waiting: { tag: tagOf(2) } });
    await untilFixed(rig, 'a');

    await rig.run(30);

    expect(rig.dj.stands('a')).toMatchObject({
      state: 'playing',
      tag: tagOf(2),
      next: null,
      waiting: null,
    });
    const shown = rig.deck('a');
    expect(shown).toMatchObject({ tag: tagOf(1), waiting: { from: 'next', tag: tagOf(2) } });
    expect(shown.waiting!.lineAtMs).toBeCloseTo(zeroMs + 4 * BEAT_MS, 6);
    await rig.run(300);
    expect(rig.dj.stands('a')).toEqual(rig.deck('a'));
    expect(rig.dj.stands('nobody')).toBeNull();
    rig.dispose();
  });

  it('paused 30 ms later holds the new tune at its first frame, and reports nothing', async () => {
    const rig = desk('a');
    await leading(rig);
    await ready(rig, { deck: 'a', mark: 2, beatFrames: 25 });
    rig.startOn(4, ['a', 'next']);
    await untilFixed(rig, 'a');
    await rig.run(30);

    rig.mix({ kind: 'cancel', deck: 'a' });
    rig.mix({ kind: 'pause', deck: 'a' });
    await rig.run(1000);

    expect(rig.warnings).toEqual(['dj: refused cancel: no start is waiting on deck a']);
    expect(rig.deck('a')).toMatchObject({
      state: 'paused',
      tag: tagOf(2),
      held: { frame: 0, lap: 0 },
    });
    expect(framesOf(rig.port('a')).some((frame) => markOf(frame) === 2)).toBe(false);
    expect(gateOpen(rig.port('a'))).toBe(false);
    expect(rig.starteds).toHaveLength(1);
    rig.dispose();
  });
});

describe('a start at once', () => {
  /** Starts b holding the beat, `offMs` from one of the clock's beats, and runs it for two seconds. */
  async function pressedNear(
    offMs: number,
  ): Promise<{ rig: MixRig; pressedMs: number; beatMs: number }> {
    const rig = desk('a', 'b');
    const zeroMs = await leading(rig);
    follow(rig, 'b');
    await ready(rig, { deck: 'b', mark: 2, beatFrames: 25, beatOneFrame: 3 });
    const pressedMs = zeroMs - AHEAD_MS + BEAT_MS + offMs;
    await rig.run(Math.round(pressedMs - rig.time.ms));
    expect(rig.time.ms).toBeCloseTo(pressedMs, 3);
    rig.start(['b', 'next']);
    await rig.run(2000);
    return { rig, pressedMs, beatMs: zeroMs + BEAT_MS };
  }

  it.each([-240, -120, -60, -40, -10])(
    'holding the beat, %d ms from one, lands its first beat there',
    async (offMs) => {
      const { rig, beatMs } = await pressedNear(offMs);

      const first = firstOf(rig, 'b', 2);
      expect(first.frame).toBeLessThanOrEqual(3);
      expect(Math.abs(stampOf(rig, 'b', 2, 3) - beatMs)).toBeLessThan(1e-3);
      rig.dispose();
    },
  );

  it.each([25, 60, 120, 220])(
    'holding the beat, %d ms behind one, sounds its first beat and is then brought onto it',
    async (offMs) => {
      const { rig, pressedMs, beatMs } = await pressedNear(offMs);

      expectFirst(rig, 'b', 2, 3, pressedMs + AHEAD_MS);
      for (const beats of [1, 2]) {
        const dueMs = stampOf(rig, 'b', 2, 3 + beats * 25);
        expect(Math.abs(dueMs - (beatMs + beats * BEAT_MS))).toBeLessThan(1e-3);
      }
      expect(rig.deck('b').onBeat).toBe(true);
      // No gate-off goes ahead of the frames it skips, so what it has struck rings on.
      const played = rig
        .port('b')
        .wire()
        .filter((packet) => packet.kind === 'frame');
      expect(played).toHaveLength(sentTo(rig, 'b'));
      rig.dispose();
    },
  );

  it('holding the tempo is due at the press, from its top', async () => {
    const rig = desk('a', 'b');
    await leading(rig);
    follow(rig, 'b');
    rig.mix({ kind: 'hold', what: 'tempo' });
    await ready(rig, { deck: 'b', mark: 2, beatFrames: 25, beatOneFrame: 3 });
    await rig.run(135);
    const pressedMs = rig.time.ms;

    rig.start(['b', 'next']);
    await rig.run(500);

    expect(firstOf(rig, 'b', 2)).toEqual({ stampMs: pressedMs + AHEAD_MS, frame: 0 });
    expect(heardOf(rig, 'b')).toMatchObject({ lineAtMs: null, atMs: pressedMs + AHEAD_MS });
    rig.dispose();
  });
});

describe('a tune carried on', () => {
  it('waits for the clock to reach the place in the beat it is held at', async () => {
    const rig = desk('a', 'b');
    const zeroMs = await leading(rig);
    await leadingSecond(rig);
    rig.mix({ kind: 'pause', deck: 'b' });
    await rig.run(330);
    const held = rig.deck('b').held!.frame;
    const sent = sentTo(rig, 'b');
    const pressedMs = rig.time.ms;

    rig.start(['b', 'here']);
    const dueMs = rig.dj.stands('b')!.waiting!.lineAtMs!;
    expect(dueMs - AHEAD_MS).toBeGreaterThanOrEqual(pressedMs);
    expect(dueMs - AHEAD_MS - pressedMs).toBeLessThan(BEAT_MS);
    await rig.run(1500);

    const resumed = firstOf(rig, 'b', 2, sent);
    expect(resumed.frame).toBe(held);
    expect(resumed.stampMs).toBeCloseTo(dueMs, 6);
    const report = heardOf(rig, 'b');
    expect(report).toMatchObject({ from: 'here', lineAtMs: null, atMs: resumed.stampMs });
    expect(offBeatMs(report.beatAtMs!, zeroMs)).toBeLessThan(1e-3);
    rig.dispose();
  });

  it('into silence gives the clock its place in the beat, and starts at once', async () => {
    const rig = desk('a', 'b');
    await leading(rig);
    await rig.run(130);
    rig.mix({ kind: 'pause', deck: 'a' });
    await rig.run(330);
    const held = rig.deck('a').held!.frame;
    const sent = sentTo(rig, 'a');
    const pressedMs = rig.time.ms;

    rig.start(['a', 'here']);
    await rig.run(800);

    expectFirst(rig, 'a', 1, held, pressedMs + AHEAD_MS, sent);
    const beatAtMs = heardOf(rig, 'a').beatAtMs!;
    expect(beatAtMs).toBe(stampOf(rig, 'a', 1, Math.ceil(held / 25) * 25, sent));
    follow(rig, 'b');
    await ready(rig, { deck: 'b', mark: 2, beatFrames: 25 });
    rig.startOn(1, ['b', 'next']);
    await rig.run(1000);
    expect(offBeatMs(heardOf(rig, 'b').beatAtMs!, beatAtMs)).toBeLessThan(1e-3);
    rig.dispose();
  });
});

/** A second following tune, started at once beside the leading one. */
async function leadingSecond(rig: MixRig): Promise<void> {
  follow(rig, 'b');
  await ready(rig, { deck: 'b', mark: 2, beatFrames: 25 });
  rig.start(['b', 'next']);
  await rig.run(730);
}

describe('a start into silence', () => {
  it('does not wait, and brings its tune’s tempo and beat', async () => {
    const rig = desk('a');
    rig.mix({ kind: 'auto-lead', on: true });
    await ready(rig, { deck: 'a', mark: 1, beatFrames: 20, beatOneFrame: 7 });
    const pressedMs = rig.time.ms;

    rig.startOn(16, ['a', 'next']);
    await rig.run(500);

    expectFirst(rig, 'a', 1, 0, pressedMs + AHEAD_MS);
    const report = heardOf(rig, 'a');
    expect(report.beatAtMs).toBe(stampOf(rig, 'a', 1, 7));
    expect(report.beatAtMs! - report.atMs).toBeCloseTo(7 * CALL_MS, 6);
    expect(report.lineAtMs).toBeCloseTo(report.beatAtMs!, 6);
    expect(rig.picture()).toMatchObject({ leader: 'a' });
    expect(rig.picture().bpm).toBeCloseTo(bpmOf(20), 9);
    rig.dispose();
  });

  it('brings a tempo outside the mix’s at the ratio that fits', async () => {
    const rig = desk('a');
    rig.mix({ kind: 'auto-lead', on: true });
    await ready(rig, { deck: 'a', mark: 1, beatFrames: 10 });

    rig.start(['a', 'next']);
    await rig.run(300);

    expect(rig.deck('a')).toMatchObject({ ratio: 'double' });
    expect(rig.picture().bpm).toBeCloseTo(bpmOf(10) / 2, 9);
    rig.dispose();
  });

  it('takes its beat from the first with one, and lines the rest up behind the longest lead-in', async () => {
    const rig = desk('a', 'b', 'c');
    rig.mix({ kind: 'auto-lead', on: true });
    await ready(
      rig,
      { deck: 'a', mark: 1 },
      { deck: 'b', mark: 2, beatFrames: 25, beatOneFrame: 5 },
      { deck: 'c', mark: 3, beatFrames: 22, beatOneFrame: 18 },
    );
    const pressedMs = rig.time.ms;

    rig.start(['a', 'next'], ['b', 'next'], ['c', 'next']);
    await rig.run(1000);

    // c's lead-in is the longest, so it starts at once and the others that much later.
    expectFirst(rig, 'c', 3, 0, pressedMs + AHEAD_MS);
    const lineAtMs = pressedMs + AHEAD_MS + 18 * CALL_MS;
    expect(Math.abs(stampOf(rig, 'c', 3, 18) - lineAtMs)).toBeLessThan(1e-3);
    expect(Math.abs(stampOf(rig, 'b', 2, 5) - lineAtMs)).toBeLessThan(1e-3);
    expect(Math.abs(firstOf(rig, 'a', 1).stampMs - lineAtMs)).toBeLessThan(1e-3);
    expect(heardOf(rig, 'a')).toMatchObject({ beatAtMs: null });
    expect(heardOf(rig, 'a').lineAtMs).toBeCloseTo(lineAtMs, 6);
    expect(rig.picture().leader).toBe('b');
    expect(rig.picture().bpm).toBeCloseTo(bpmOf(25), 9);
    rig.dispose();
  });

  it('with keepTempo leaves the mix’s tempo, which a leader then plays at', async () => {
    const rig = desk('a');
    rig.mix({ kind: 'auto-lead', on: true });
    rig.mix({ kind: 'tempo', bpm: 140 });
    await ready(rig, { deck: 'a', mark: 1, beatFrames: 25, beatOneFrame: 6 });
    const pressedMs = rig.time.ms;

    rig.mix({ kind: 'start', starts: [{ deck: 'a', from: 'next' }], beats: 0, keepTempo: true });
    await rig.run(1000);

    const beatFrameMs = 60_000 / 140 / 25;
    const report = heardOf(rig, 'a');
    expect(report.atMs).toBeCloseTo(pressedMs + AHEAD_MS, 3);
    expect(report.beatAtMs! - report.atMs).toBeCloseTo(6 * beatFrameMs, 6);
    expect(stampOf(rig, 'a', 1, 31) - report.beatAtMs!).toBeCloseTo(60_000 / 140, 6);
    expect(rig.picture()).toMatchObject({ leader: 'a', bpm: 140 });
    rig.dispose();
  });

  it('with auto-lead off follows the mix’s tempo, every first beat on one line', async () => {
    const rig = desk('a', 'b');
    follow(rig, 'a');
    await ready(
      rig,
      { deck: 'a', mark: 1, beatFrames: 20, beatOneFrame: 12 },
      { deck: 'b', mark: 2, beatFrames: 20, beatOneFrame: 4 },
    );

    rig.start(['a', 'next'], ['b', 'next']);
    await rig.run(1000);

    expect(rig.picture()).toMatchObject({ leader: null, bpm: 120 });
    // a follows at 25 ms a frame; b runs at its own speed.
    expect(heardOf(rig, 'a').beatAtMs! - heardOf(rig, 'a').atMs).toBeCloseTo(12 * 25, 6);
    expect(heardOf(rig, 'b').beatAtMs! - heardOf(rig, 'b').atMs).toBeCloseTo(4 * CALL_MS, 6);
    expect(Math.abs(heardOf(rig, 'a').beatAtMs! - heardOf(rig, 'b').beatAtMs!)).toBeLessThan(1e-3);
    rig.dispose();
  });
});

/** Holds the first beat of each deck's latest start to one line. */
function expectOnTheLine(rig: MixRig, ...decks: DeckId[]): void {
  const lineAtMs = heardOf(rig, decks[0]).lineAtMs!;
  for (const deck of decks) {
    const report = heardOf(rig, deck);
    expect(Math.abs(report.lineAtMs! - lineAtMs), `deck ${deck}'s line`).toBeLessThan(1e-3);
    expect(Math.abs(report.beatAtMs! - lineAtMs), `deck ${deck}'s beat`).toBeLessThan(1e-3);
  }
}

describe('a leader that brings its tempo on a line', () => {
  type Shape = Omit<Load, 'deck' | 'mark'>;
  /** Comes in 0.9 of a beat ahead at its own tempo, and half as far again at 24 frames a beat. */
  const SLOWER: Shape = { beatFrames: 40, beatOneFrame: 36, ratio: 'normal' };

  /** Readies a beatless tune and plays it, so that the mixer leads with something playing. */
  async function mixerLeading(rig: MixRig): Promise<void> {
    await ready(rig, { deck: 'c', mark: 9 });
    rig.start(['c', 'next']);
    await rig.run(730);
  }

  /**
   * Deck a leads without following, and takes over from itself on a line with b, which follows and
   * starts again from its top.
   */
  async function takingOver(
    rig: MixRig,
    oldFrames: number,
    leader: Shape,
    follower: Shape,
  ): Promise<void> {
    rig.mix({ kind: 'auto-lead', on: true });
    await ready(rig, { deck: 'a', mark: 1, beatFrames: oldFrames });
    rig.start(['a', 'next']);
    await rig.run(730);
    follow(rig, 'b');
    await ready(rig, { deck: 'b', mark: 2, ...follower });
    rig.start(['b', 'next']);
    await rig.run(1500);
    await ready(rig, { deck: 'a', mark: 3, ...leader });
    rig.startOn(4, ['a', 'next'], ['b', 'top']);
  }

  it.each<readonly [string, number, Shape, Shape]>([
    ['slower, the follower after it', 24, SLOWER, { beatFrames: 24 }],
    ['slower, the follower before it', 24, SLOWER, { beatFrames: 40, beatOneFrame: 38 }],
    ['slower, the follower just after it', 24, SLOWER, { beatFrames: 40, beatOneFrame: 28 }],
    ['faster', 40, { beatFrames: 17, beatOneFrame: 16 }, { beatFrames: 24 }],
    [
      'to where the follower is counted otherwise',
      40,
      { beatFrames: 30, beatOneFrame: 23 },
      { beatFrames: 24, beatOneFrame: 23 },
    ],
  ])(
    'taking over from itself has every first beat on it: %s',
    async (_, oldFrames, leader, follower) => {
      const rig = desk('a', 'b');
      await takingOver(rig, oldFrames, leader, follower);
      await rig.run(9000);

      expectOnTheLine(rig, 'a', 'b');
      expect(rig.picture()).toMatchObject({
        leader: 'a',
        decks: [{ onBeat: true }, { onBeat: true }],
      });
      expect(rig.picture().bpm).toBeCloseTo(bpmOf(leader.beatFrames!), 9);
      rig.dispose();
    },
  );

  it.each<readonly [string, readonly DeckId[], Shape]>([
    ['alone', ['a'], { beatFrames: 24 }],
    ['behind a follower', ['b', 'a'], { beatFrames: 40, beatOneFrame: 26, ratio: 'half' }],
    ['before a follower', ['a', 'b'], { beatFrames: 24 }],
  ])(
    'takes a free lead from the mixer as it starts %s, on the line',
    async (_, decks, follower) => {
      const rig = desk('a', 'b', 'c');
      rig.mix({ kind: 'auto-lead', on: true });
      await mixerLeading(rig);
      follow(rig, 'b');
      await ready(rig, { deck: 'a', mark: 1, ...SLOWER }, { deck: 'b', mark: 2, ...follower });

      rig.startOn(4, ...decks.map((deck) => [deck, 'next'] as const));
      await rig.run(9000);

      expectOnTheLine(rig, ...decks);
      expect(rig.picture().leader).toBe('a');
      expect(rig.picture().bpm).toBeCloseTo(bpmOf(40), 9);
      rig.dispose();
    },
  );

  /** Comes in before a leader of the `SLOWER` shape does. */
  const AHEAD_OF_IT: Shape = { beatFrames: 40, beatOneFrame: 28, ratio: 'half' };

  it.each(['beat', 'tempo'] as const)(
    'cancelled once a follower has come in leaves that one on its line, holding the %s',
    async (what) => {
      const rig = desk('a', 'b');
      rig.mix({ kind: 'hold', what });
      await takingOver(rig, 24, SLOWER, AHEAD_OF_IT);
      await untilFixed(rig, 'b');
      expect(rig.dj.stands('a')!.waiting).not.toBeNull();

      rig.mix({ kind: 'cancel', deck: 'a' });
      await rig.run(6000);

      expectOnTheLine(rig, 'b');
      expect(rig.picture().bpm).toBeCloseTo(bpmOf(24), 9);
      rig.dispose();
    },
  );

  it.each<readonly [number, Shape]>([
    [75, { beatFrames: 40, beatOneFrame: 38, ratio: 'half' }],
    [90, AHEAD_OF_IT],
  ])(
    'still to come in when the tempo is moved to %s keeps a follower under way on its line',
    async (bpm, follower) => {
      const rig = desk('a', 'b');
      await takingOver(rig, 24, SLOWER, follower);
      await untilFixed(rig, 'b');
      expect(rig.dj.stands('a')!.waiting).not.toBeNull();

      rig.mix({ kind: 'tempo', bpm });
      await rig.run(9000);

      expectOnTheLine(rig, 'a', 'b');
      rig.dispose();
    },
  );

  it('handed the lead by auto-lead turned on while it comes in keeps to its line', async () => {
    const rig = desk('a', 'c');
    await mixerLeading(rig);
    await ready(rig, { deck: 'a', mark: 1, ...SLOWER });
    rig.startOn(4, ['a', 'next']);
    await untilFixed(rig, 'a');

    rig.mix({ kind: 'auto-lead', on: true });
    await rig.run(3000);

    expectOnTheLine(rig, 'a');
    expect(rig.picture().leader).toBe('a');
    expect(rig.picture().bpm).toBeCloseTo(bpmOf(40), 9);
    rig.dispose();
  });
});

describe('the lead while a first sound is still coming in', () => {
  /** Comes in most of a beat before a tune that starts on its first. */
  const EARLY = { beatFrames: 25, beatOneFrame: 24 };

  it('is not shown on a deck before it is heard playing', async () => {
    const rig = desk('a', 'b');
    rig.mix({ kind: 'auto-lead', on: true });
    follow(rig, 'b');
    await ready(rig, { deck: 'a', mark: 1, ...EARLY }, { deck: 'b', mark: 2, beatFrames: 25 });

    rig.start(['a', 'next'], ['b', 'next']);
    await rig.run(200);

    expect(rig.picture()).toMatchObject({
      leader: null,
      decks: [{ state: 'playing' }, { state: 'empty' }],
    });
    await rig.run(1000);
    expect(rig.picture().leader).toBe('b');
    rig.dispose();
  });

  it('passes on from a leader that has started and then paused', async () => {
    const rig = desk('a', 'b');
    rig.mix({ kind: 'auto-lead', on: true });
    follow(rig, 'a');
    await ready(rig, { deck: 'a', mark: 1, ...EARLY }, { deck: 'b', mark: 2, beatFrames: 25 });
    rig.start(['a', 'next'], ['b', 'next']);
    await rig.run(100);

    rig.mix({ kind: 'pause', deck: 'a' });
    await rig.run(100);

    // A leading deck would narrow the reach.
    expect(rig.picture()).toMatchObject({ leader: null, reach: { min: 40, max: 240 } });
    await rig.run(1000);
    expect(rig.picture().leader).toBe('b');
    rig.dispose();
  });
});

describe('a start still waiting when everything else falls silent', () => {
  it('happens at once when the last other deck stops, on the wake and not in the stop', async () => {
    const rig = desk('a', 'b');
    await leading(rig);
    follow(rig, 'b');
    await ready(rig, { deck: 'b', mark: 2, beatFrames: 25 });
    rig.startOn(16, ['b', 'next']);
    await rig.run(200);
    const stoppedMs = rig.time.ms;

    rig.mix({ kind: 'stop', deck: 'a' });
    expect(rig.dj.stands('b')).toMatchObject({ state: 'empty', waiting: { from: 'next' } });
    await rig.run(500);

    expectFirst(rig, 'b', 2, 0, stoppedMs + AHEAD_MS);
    expect(heardOf(rig, 'b').beatAtMs).toBeCloseTo(stoppedMs + AHEAD_MS, 3);
    rig.dispose();
  });

  it.each<readonly DeckId[]>([
    ['a', 'b', 'c'],
    ['a', 'c', 'b'],
    ['b', 'a', 'c'],
    ['b', 'c', 'a'],
    ['c', 'a', 'b'],
    ['c', 'b', 'a'],
  ])('is cancelled by its own stop, every deck stopped in one turn: %s %s %s', async (...order) => {
    const rig = desk('a', 'b', 'c');
    await leading(rig);
    await leadingSecond(rig);
    await ready(rig, { deck: 'b', mark: 3, beatFrames: 25 }, { deck: 'c', mark: 4 });
    rig.startOn(16, ['b', 'next'], ['c', 'next']);
    await rig.run(200);

    for (const deck of order) rig.mix({ kind: 'stop', deck });
    await rig.run(9000);

    expect(rig.picture().playing).toBe(false);
    for (const deck of order) {
      expect(rig.deck(deck).waiting).toBeNull();
      expect(gateOpen(rig.port(deck))).toBe(false);
    }
    expect(framesOf(rig.port('b')).some((frame) => markOf(frame) === 3)).toBe(false);
    expect(framesOf(rig.port('c'))).toEqual([]);
    expect(rig.warnings).toEqual([]);
    rig.dispose();
  });
});

describe('a start into silence on a clock that moves between reads', () => {
  /** Moves `rig` on a little at every read, as a real clock does. */
  function creep({ time }: MixRig): void {
    time.now = () => milliseconds((time.ms += 0.01));
  }

  it('does not wait for the line it was asked for', async () => {
    const rig = desk('a');
    creep(rig);
    follow(rig, 'a');
    await ready(rig, { deck: 'a', mark: 1, beatFrames: 25, beatOneFrame: 12 });

    rig.startOn(16, ['a', 'next']);
    await rig.run(200);

    expect(rig.deck('a').state).toBe('playing');
    rig.dispose();
  });

  it('does not wait once the last other deck stops', async () => {
    const rig = desk('a', 'b');
    creep(rig);
    await leading(rig);
    follow(rig, 'b');
    await ready(rig, { deck: 'b', mark: 2, beatFrames: 25, beatOneFrame: 12 });
    rig.startOn(16, ['b', 'next']);
    await rig.run(200);

    rig.mix({ kind: 'stop', deck: 'a' });
    await rig.run(500);

    expect(rig.deck('b').state).toBe('playing');
    rig.dispose();
  });
});
