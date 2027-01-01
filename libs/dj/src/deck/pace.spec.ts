import type { HeldGrid } from '@sidablist/analysis';
import { createBeatClock, type BeatClock, type TempoLead } from '@sidablist/clock';
import { describe, expect, it } from 'vitest';
import type { DeckPicture } from '../messages/reports.js';
import { Rig } from '../testing/harness.js';
import type { HoldingSink, WireFrame } from '../testing/holding-sink.js';
import { psid } from '../testing/steady-tune.js';
import type { Deck } from './deck.js';
import type { DeckPace, TempoRatio } from './pace.js';

/** The µs a PAL tune that plays once a frame leaves between play calls, in milliseconds. */
const CALL_MS = 19.95;
/** At this tempo a call of a 24-frame beat is 20 ms, and a beat 480 ms. */
const BPM = 125;
const BEAT_MS = 60_000 / BPM;
const PAL_FRAME_CYCLES = 19_656;

/** INC $FB; LDA $FB; STA $D400: every call writes the count of calls. */
const COUNT = [0xe6, 0xfb, 0xa5, 0xfb, 0x8d, 0x00, 0xd4];
const COUNTER = [...COUNT, 0x60];
/** The counter behind thirteen empty loops of 256: about 16,700 cycles a call. */
const HEAVY = [0xa0, 0x0d, 0xa2, 0x00, 0xca, 0xd0, 0xfd, 0x88, 0xd0, 0xf8, ...COUNTER];

/** Sets CIA timer A to `cycles` between play calls. */
function latch(cycles: number): number[] {
  const value = cycles - 1;
  return [0xa9, value & 0xff, 0x8d, 0x04, 0xdc, 0xa9, value >> 8, 0x8d, 0x05, 0xdc];
}

/** A tune that CIA timer A paces: its init sets `cycles` between calls of `play`. */
function timed(cycles: number, play: readonly number[] = COUNTER): Uint8Array {
  const bytes = psid(play);
  bytes.set([0, 0, 0, 1], 0x12);
  bytes.set([...latch(cycles), 0x60], 0x7c);
  return bytes;
}

/** Once a frame for 49 calls, then twice. */
const DOUBLES_ITS_RATE = timed(PAL_FRAME_CYCLES, [
  ...COUNT,
  ...[0xc9, 50, 0xd0, 0x0a],
  ...latch(PAL_FRAME_CYCLES / 2),
  0x60,
]);

interface Setup {
  readonly tune?: Uint8Array;
  /** The grid followed; by default one of `beatFrames` with beat one on frame 0. */
  readonly grid?: HeldGrid;
  readonly beatFrames?: number;
  readonly ratio?: TempoRatio;
  readonly hold?: 'beat' | 'tempo';
  /** Asks for an align before the deck starts, for one that holds the tempo to start on the beat. */
  readonly align?: boolean;
  /** The frames the track laps in; none by default. */
  readonly loop?: number;
  readonly lookaheadMs?: number;
  /** False to leave the deck on its own speed. */
  readonly follow?: boolean;
}

interface Opened {
  readonly deck: Deck;
  readonly sink: HoldingSink;
}

/** Puts a tune in a deck given `clock`, sets its pace and starts it. */
async function addDeck(rig: Rig, clock: BeatClock, id: string, setup: Setup = {}): Promise<Opened> {
  const opened = rig.openDeck(id, setup.lookaheadMs ?? 60, { beatClock: clock, loops: false });
  const { deck } = opened;
  rig.addTune(id, setup.tune ?? psid(COUNTER));
  const trackLoop =
    setup.loop === undefined
      ? undefined
      : { loopStartFrame: 0, loopPeriodFrames: setup.loop, endedAtFrame: null };
  deck.receive({
    kind: 'load',
    deck: id,
    tune: id,
    subtune: 1,
    ends: 'stopped',
    ...(trackLoop === undefined ? {} : { trackLoop }),
  });
  await rig.settle();
  deck.repace((pace) => {
    pace.grid = setup.grid ?? { beatFrames: setup.beatFrames ?? 24, beatOneFrame: 0 };
    pace.hold = setup.hold ?? 'beat';
    pace.ratio = setup.ratio ?? 'normal';
    if (setup.follow !== false) pace.follow(clock.beatAt(rig.time.ms));
    if (setup.align === true) pace.align();
  });
  deck.receive({ kind: 'play', deck: id });
  await rig.settle();
  return opened;
}

interface Scene extends Opened {
  readonly rig: Rig;
  readonly clock: BeatClock;
  readonly lead: TempoLead;
}

/** One deck on its own rig and clock. */
async function scene(setup: Setup = {}): Promise<Scene> {
  const rig = new Rig();
  const clock = createBeatClock({ bpm: BPM });
  const lead = clock.takeLead('spec');
  return { rig, clock, lead, ...(await addDeck(rig, clock, 'a', setup)) };
}

/** Makes a change to a deck's pace and lets it land. */
async function repace(rig: Rig, deck: Deck, change: (pace: DeckPace) => void): Promise<void> {
  deck.repace(change);
  await rig.microtasks();
}

/** The picture of a deck the rig opened, which its desk knows nothing of. */
function picture(rig: Rig, deck: Deck): DeckPicture {
  deck.request({ kind: 'describe', deck: deck.id });
  return rig.ofKind('picture', deck.id).at(-1)!;
}

/** The voice control registers, which a gate-off alone writes, and with nothing. */
const CONTROLS = [4, 11, 18];

/** The tune's frames that reached the sink, the engine's gate-off frames left out. */
function tuneFrames(sink: HoldingSink): WireFrame[] {
  return sink.wire.filter(
    (item): item is WireFrame =>
      item.kind === 'frame' &&
      !(
        item.registers.length === CONTROLS.length &&
        item.registers.every((register) => CONTROLS.includes(register)) &&
        item.values.every((value) => value === 0)
      ),
  );
}

/** How far a frame on the wire is from the nearest beat, in the clock's beats. */
function beatsOut(
  clock: BeatClock,
  frame: WireFrame,
  grid: { readonly beatFrames: number; readonly beatOneFrame: number },
  ratio: TempoRatio = 'normal',
): number {
  const clockBeats = ratio === 'half' ? 2 : ratio === 'normal' ? 1 : 0.5;
  const grain = Math.min(clockBeats, 1);
  const tuneBeat = ((frame.frameNumber - grid.beatOneFrame) * clockBeats) / grid.beatFrames;
  const apart = tuneBeat - clock.beatAt(frame.dueAtMs);
  return apart - grain * Math.round(apart / grain);
}

const GRID = { beatFrames: 24, beatOneFrame: 0 };

/** The farthest any of `frames` is from a beat. */
function worstOut(
  clock: BeatClock,
  frames: readonly WireFrame[],
  grid = GRID,
  ratio: TempoRatio = 'normal',
): number {
  expect(frames.length).toBeGreaterThan(0);
  return frames.reduce(
    (worst, frame) => Math.max(worst, Math.abs(beatsOut(clock, frame, grid, ratio))),
    0,
  );
}

/** The milliseconds from each frame to the next. */
function spacings(frames: readonly WireFrame[]): number[] {
  return frames.slice(1).map((frame, i) => frame.dueAtMs - frames[i].dueAtMs);
}

/** Every frame is due `ms` after the one before. */
function expectSpacing(frames: readonly WireFrame[], ms: number): void {
  expect(frames.length).toBeGreaterThan(2);
  for (const spacing of spacings(frames)) expect(spacing).toBeCloseTo(ms, 6);
}

/** The frames either side of the first lap on the wire. */
function firstLap(sink: HoldingSink): { last: WireFrame; next: WireFrame } {
  const frames = tuneFrames(sink);
  const at = frames.findIndex((frame, i) => i > 0 && frame.frameNumber < frames[i - 1].frameNumber);
  expect(at).toBeGreaterThan(0);
  return { last: frames[at - 1], next: frames[at] };
}

describe('a following deck', () => {
  it(
    'keeps eight decks of different beat lengths on the beat for ten minutes of laps and tempo changes',
    { timeout: 120_000 },
    async () => {
      const rig = new Rig();
      const clock = createBeatClock({ bpm: BPM });
      const lead = clock.takeLead('spec');
      // Beat lengths in frames, and what each track laps: whole beats, 16 and a half, 16 and a quarter.
      const decks = [
        { beatFrames: 18, loop: 297 },
        { beatFrames: 20, loop: 320 },
        { beatFrames: 21, loop: 336 },
        { beatFrames: 24, loop: 390 },
        { beatFrames: 25, loop: 200 },
        { beatFrames: 27, loop: 864 },
        { beatFrames: 30, loop: 495 },
        { beatFrames: 32, loop: 520 },
      ];
      const opened: Opened[] = [];
      for (const [i, setup] of decks.entries()) {
        opened.push(await addDeck(rig, clock, `d${i}`, setup));
      }
      const tempos = [118, 132, 110, 135, 125];
      const checked = decks.map(() => 0);
      const laps = decks.map(() => 0);
      let worst = 0;

      for (let second = 0; second < 600; second++) {
        // A tempo change is dated past what the decks hold, as a clock's leader dates it.
        if (second % 20 === 10) {
          lead.setTempo(tempos[((second - 10) / 20) % tempos.length], rig.time.ms + 100);
        }
        rig.advance(1000, 15);
        for (const [i, { sink }] of opened.entries()) {
          const frames = tuneFrames(sink);
          for (const [j, frame] of frames.entries()) {
            const grid = { beatFrames: decks[i].beatFrames, beatOneFrame: 0 };
            worst = Math.max(worst, Math.abs(beatsOut(clock, frame, grid)));
            if (j > 0 && frame.frameNumber < frames[j - 1].frameNumber) laps[i]++;
          }
          checked[i] += frames.length;
          sink.wire.length = 0;
        }
        rig.reports.length = 0;
      }

      expect(worst).toBeLessThan(0.001);
      for (const count of checked) expect(count).toBeGreaterThan(20_000);
      for (const count of laps) expect(count).toBeGreaterThan(20);
      expect(rig.warnings).toEqual([]);
      rig.dispose();
    },
  );

  it('comes back onto the beat after a lap of 16 and a half beats, waiting on the tie', async () => {
    const { rig, clock, sink } = await scene({ loop: 396 });
    rig.advance(10_000);

    const { last, next } = firstLap(sink);
    // The gate-off's slot, this frame's own, and half a beat waited rather than run.
    expect(next.frameNumber).toBe(0);
    expect(next.dueAtMs - last.dueAtMs).toBeCloseTo(40 + BEAT_MS / 2, 6);
    expect(worstOut(clock, tuneFrames(sink))).toBeLessThan(1e-9);
    rig.dispose();
  });

  it('stays half a beat off after a lap of 16 and a half beats holding the tempo', async () => {
    const { rig, clock, deck, sink } = await scene({ loop: 396, hold: 'tempo', align: true });
    rig.advance(10_000);

    const { last, next } = firstLap(sink);
    expect(next.frameNumber).toBe(0);
    expect(next.dueAtMs - last.dueAtMs).toBeCloseTo(40, 6);
    const frames = tuneFrames(sink);
    const lap = frames.indexOf(next);
    expect(worstOut(clock, frames.slice(0, lap))).toBeLessThan(1e-9);
    for (const frame of frames.slice(lap)) {
      expect(Math.abs(beatsOut(clock, frame, GRID))).toBeCloseTo(0.5, 9);
    }
    expect(Math.abs(deck.pace.offBeat() ?? 0)).toBeCloseTo(0.5, 9);
    rig.dispose();
  });

  it.each([
    // The lap, the frame played after it and what the deck waited, in frames.
    { name: 'runs forward when behind', loop: 390, play: COUNTER, landed: 6, waited: 0 },
    { name: 'waits when ahead', loop: 402, play: COUNTER, landed: 0, waited: 6 },
    { name: 'runs a light tune a long way', loop: 394, play: COUNTER, landed: 10, waited: 0 },
    {
      name: 'waits for the next beat with a heavy tune',
      loop: 394,
      play: HEAVY,
      landed: 0,
      waited: 14,
    },
  ])('$name', async ({ loop, play, landed, waited }) => {
    const { rig, clock, sink } = await scene({ loop, tune: psid(play) });
    rig.advance(10_000);

    const { last, next } = firstLap(sink);
    expect(next.frameNumber).toBe(landed);
    expect(next.dueAtMs - last.dueAtMs).toBeCloseTo((2 + waited) * 20, 6);
    expect(worstOut(clock, tuneFrames(sink))).toBeLessThan(1e-9);
    rig.dispose();
  });

  it.each([
    { bpm: 260, limit: 1.7, hold: 'beat' as const },
    { bpm: 260, limit: 1.7, hold: 'tempo' as const },
    { bpm: 30, limit: 0.3, hold: 'beat' as const },
    { bpm: 30, limit: 0.3, hold: 'tempo' as const },
  ])(
    'plays at $limit at $bpm, off the beat, and follows again, holding the $hold',
    async ({ bpm, limit, hold }) => {
      const { rig, clock, lead, deck, sink } = await scene({ hold, align: true });
      rig.advance(1000);
      lead.setTempo(bpm, rig.time.ms + 100);
      rig.advance(500);
      sink.wire.length = 0;
      for (let i = 0; i < 20; i++) {
        rig.advance(70);
        expect(Math.abs(deck.pace.offBeat() ?? 0)).toBeGreaterThan(1 / 48);
      }
      expect(picture(rig, deck).tempo.effective).toBe(limit);
      expectSpacing(tuneFrames(sink), CALL_MS / limit);

      lead.setTempo(BPM, rig.time.ms + 100);
      rig.advance(1500);
      sink.wire.length = 0;
      rig.advance(1000);
      const frames = tuneFrames(sink);
      expectSpacing(frames, 20);
      const outs = frames.map((frame) => beatsOut(clock, frame, GRID));
      if (hold === 'beat') {
        expect(worstOut(clock, frames)).toBeLessThan(1e-9);
      } else {
        for (const out of outs) expect(out).toBeCloseTo(outs[0], 9);
        expect(Math.abs(outs[0])).toBeGreaterThan(1 / 48);
      }
      rig.dispose();
    },
  );

  it('laps at a limit without aligning, as a deck on its own speed does', async () => {
    // Four beats, which a deck held at a limit comes round to at any point of a beat.
    const { rig, lead, sink } = await scene({ loop: 96 });
    rig.advance(1000);
    lead.setTempo(260, rig.time.ms + 100);
    rig.advance(500);
    sink.wire.length = 0;
    rig.advance(4000);

    const frames = tuneFrames(sink);
    const numbers = frames.map((frame) => frame.frameNumber);
    expect(numbers.filter((number) => number === 0).length).toBeGreaterThan(2);
    // Every lap starts at the top and no wait or run forward breaks the calls up.
    for (let i = 1; i < numbers.length; i++) {
      expect([numbers[i - 1] + 1, 0]).toContain(numbers[i]);
    }
    for (const spacing of spacings(frames)) {
      // A lap's gate-off takes the slot of one call.
      expect(spacing / (CALL_MS / 1.7)).toBeCloseTo(spacing > CALL_MS ? 2 : 1, 6);
    }
    rig.dispose();
  });

  it.each(['beat', 'tempo'] as const)(
    'carries on from now after a stall of 700 ms, holding the %s',
    async (hold) => {
      const { rig, clock, sink } = await scene({ hold, align: true });
      rig.advance(1000);
      rig.time.ms += 700;
      const resumedAt = rig.time.ms;
      rig.tick();
      rig.advance(1000);

      const after = tuneFrames(sink).filter((frame) => frame.dueAtMs >= resumedAt);
      // No burst of the frames that fell due while it stood: one a call, both ends of the second.
      expect(after.length).toBeLessThanOrEqual(1000 / 20 + 1);
      expect(after.length).toBeGreaterThan(30);
      expectSpacing(after, 20);
      if (hold === 'beat') expect(worstOut(clock, after)).toBeLessThan(1e-9);
      else expect(Math.abs(beatsOut(clock, after[0], GRID))).toBeGreaterThan(0.1);
      rig.dispose();
    },
  );

  it('has no beat outside the grid span, and aligns as play enters it', async () => {
    const grid = { beatFrames: 24, beatOneFrame: 207, startFrame: 200, endFrame: 600 };
    const { rig, clock, lead, deck, sink } = await scene({ grid });
    rig.advance(2000);

    expect(deck.pace.offBeat()).toBeNull();
    const before = tuneFrames(sink);
    expectSpacing(before, 20);
    expect(before.map((frame) => frame.frameNumber)).toEqual(before.map((_, i) => i));

    rig.advance(11_000);
    const inside = tuneFrames(sink).filter(
      (frame) => frame.frameNumber >= 200 && frame.frameNumber < 600,
    );
    expect(inside.length).toBeGreaterThan(350);
    expect(worstOut(clock, inside, grid)).toBeLessThan(1e-9);

    rig.advance(2000);
    expect(deck.pace.offBeat()).toBeNull();
    sink.wire.length = 0;
    lead.setTempo(100, rig.time.ms + 100);
    rig.advance(500);
    sink.wire.length = 0;
    rig.advance(1000);
    const past = tuneFrames(sink);
    expect(past[0].frameNumber).toBeGreaterThan(600);
    // Still at the clock's tempo, and never moved for a beat.
    expectSpacing(past, 60_000 / 100 / 24);
    expect(spacings(past).length).toBe(past.length - 1);
    expect(past.map((frame) => frame.frameNumber - past[0].frameNumber)).toEqual(
      past.map((_, i) => i),
    );
    rig.dispose();
  });

  it.each([
    { ratio: 'half' as const, beatFrames: 32 },
    { ratio: 'double' as const, beatFrames: 18 },
  ])('sits on the beat at $ratio', async ({ ratio, beatFrames }) => {
    const loop = beatFrames * 16 + beatFrames / 2 + 1;
    const { rig, clock, sink } = await scene({ ratio, beatFrames, loop });
    rig.advance(20_000);

    const frames = tuneFrames(sink);
    const grid = { beatFrames, beatOneFrame: 0 };
    firstLap(sink);
    // A lap lands between two calls of the tune, so the worst is what one wait or run leaves: none.
    expect(worstOut(clock, frames, grid, ratio)).toBeLessThan(1e-9);
    const clockBeats = ratio === 'half' ? 2 : 0.5;
    expect(frames[1].dueAtMs - frames[0].dueAtMs).toBeCloseTo(
      (BEAT_MS * clockBeats) / beatFrames,
      6,
    );
    rig.dispose();
  });

  it.each([
    { name: 'four times a frame', cycles: PAL_FRAME_CYCLES / 4, beatFrames: 96 },
    { name: 'less than once a frame', cycles: PAL_FRAME_CYCLES * 2, beatFrames: 12 },
  ])('follows a tune that plays $name', async ({ cycles, beatFrames }) => {
    const { rig, clock, deck, sink } = await scene({
      tune: timed(cycles),
      beatFrames,
      loop: beatFrames * 16 + beatFrames / 4,
    });
    rig.advance(20_000);

    firstLap(sink);
    const frames = tuneFrames(sink);
    expect(worstOut(clock, frames, { beatFrames, beatOneFrame: 0 })).toBeLessThan(1e-9);
    expect(frames[1].dueAtMs - frames[0].dueAtMs).toBeCloseTo(BEAT_MS / beatFrames, 6);
    expect(picture(rig, deck).tempo.effective).toBeCloseTo(
      ((CALL_MS * cycles) / PAL_FRAME_CYCLES / BEAT_MS) * beatFrames,
      3,
    );
    rig.dispose();
  });

  it.each(['beat', 'tempo'] as const)(
    'keeps its next due time when the beat is moved, holding the %s',
    async (hold) => {
      const { rig, clock, lead, sink } = await scene({ hold, align: true });
      rig.advance(1000);
      lead.placeBeat(clock.beatAt(rig.time.ms) + 0.3, rig.time.ms);
      await rig.microtasks();
      rig.advance(1000);

      const frames = tuneFrames(sink);
      const later = frames.filter((frame) => frame.dueAtMs > rig.time.ms - 500);
      if (hold === 'beat') {
        expect(worstOut(clock, later)).toBeLessThan(1e-9);
      } else {
        expectSpacing(frames, 20);
        for (const frame of later) {
          expect(Math.abs(beatsOut(clock, frame, GRID))).toBeCloseTo(0.3, 9);
        }
      }
      rig.dispose();
    },
  );

  it.each([
    // Outside the grid the speed heard stays; inside it the time between calls does.
    { where: 'outside the grid', startFrame: 1000, ms: 10, speed: 0.9975 },
    { where: 'inside the grid', startFrame: 0, ms: 20, speed: 0.49875 },
  ])('takes a rate change of the tune $where', async ({ startFrame, ms, speed }) => {
    const grid = { beatFrames: 24, beatOneFrame: startFrame, startFrame, endFrame: null };
    const { rig, deck, sink } = await scene({ grid, tune: DOUBLES_ITS_RATE });
    rig.advance(2000);
    sink.wire.length = 0;
    rig.advance(1000);

    expectSpacing(tuneFrames(sink), ms);
    expect(picture(rig, deck).tempo.effective).toBeCloseTo(speed, 9);
    rig.dispose();
  });

  it.each(['beat', 'tempo'] as const)('takes a seek, holding the %s', async (hold) => {
    const { rig, clock, deck, sink } = await scene({ hold, align: true });
    deck.receive({ kind: 'targets', deck: 'a', frames: [1000] });
    await rig.settle();
    rig.advance(1000);
    deck.receive({ kind: 'seek', deck: 'a', frame: 1000 });
    await rig.microtasks();
    sink.wire.length = 0;
    rig.advance(2000);

    const landed = tuneFrames(sink).filter((frame) => frame.frameNumber >= 1000);
    expect(landed.length).toBeGreaterThan(50);
    // Judged on the seek's gate-off, so the first frame of the tune from there is on the beat.
    if (hold === 'beat') expect(worstOut(clock, landed)).toBeLessThan(1e-9);
    else expect(Math.abs(beatsOut(clock, landed.at(-1)!, GRID))).toBeGreaterThan(0.1);
    rig.dispose();
  });

  it('is back on the beat when it plays again after a pause', async () => {
    const { rig, clock, deck, sink } = await scene();
    rig.advance(1000);
    deck.receive({ kind: 'pause', deck: 'a' });
    rig.advance(1234);
    sink.wire.length = 0;
    const resumedAt = rig.time.ms;
    deck.receive({ kind: 'play', deck: 'a' });
    await rig.settle();
    rig.advance(1000);

    const after = tuneFrames(sink);
    expect(after[0].dueAtMs).toBeGreaterThanOrEqual(resumedAt - 10);
    expect(worstOut(clock, after)).toBeLessThan(1e-9);
    expectSpacing(after, 20);
    rig.dispose();
  });

  it('is brought back to the beat once the hand has let the record go', async () => {
    const { rig, clock, deck, sink } = await scene();
    rig.advance(1000);
    deck.receive({ kind: 'hand-touch', deck: 'a', atMs: rig.time.ms });
    await rig.microtasks();
    rig.advance(300);
    deck.receive({ kind: 'hand-move', deck: 'a', travelFrames: -5, atMs: rig.time.ms });
    await rig.microtasks();
    rig.advance(100);
    deck.receive({ kind: 'hand-lift', deck: 'a', atMs: rig.time.ms, gripSeconds: 0.2 });
    await rig.microtasks();
    rig.advance(2000);
    sink.wire.length = 0;
    rig.advance(1000);

    expect(picture(rig, deck).hand).toBe('up');
    expect(worstOut(clock, tuneFrames(sink))).toBeLessThan(1e-9);
    rig.dispose();
  });

  it('aligns once on its own speed, and keeps that speed', async () => {
    const { rig, clock, deck, sink } = await scene({ follow: false });
    rig.advance(1000);
    await repace(rig, deck, (pace) => pace.align());
    sink.wire.length = 0;
    rig.advance(200);

    const after = tuneFrames(sink).filter((frame) => frame.dueAtMs > rig.time.ms - 100);
    expectSpacing(after, CALL_MS);
    // It was on the beat as it aligned, and its own speed drifts from there.
    expect(Math.abs(beatsOut(clock, after[0], GRID))).toBeLessThan(0.002);
    rig.dispose();
  });

  it('takes a new grid and a new ratio from the next frame', async () => {
    const { rig, deck, sink } = await scene();
    rig.advance(500);
    await repace(rig, deck, (pace) => (pace.grid = { beatFrames: 30, beatOneFrame: 0 }));
    rig.advance(500);
    sink.wire.length = 0;
    rig.advance(500);
    expectSpacing(tuneFrames(sink), BEAT_MS / 30);
    expect(picture(rig, deck).tempo.effective).toBeCloseTo((CALL_MS * 30) / BEAT_MS, 9);

    await repace(rig, deck, (pace) => (pace.ratio = 'half'));
    rig.advance(500);
    sink.wire.length = 0;
    rig.advance(500);
    expectSpacing(tuneFrames(sink), (BEAT_MS * 2) / 30);
    rig.dispose();
  });

  it('keeps the speed it had when told to run on its own', async () => {
    const { rig, lead, deck, sink } = await scene();
    rig.advance(1000);
    await repace(rig, deck, (pace) => pace.own());
    lead.setTempo(100, rig.time.ms + 100);
    rig.advance(500);
    sink.wire.length = 0;
    rig.advance(1000);

    expectSpacing(tuneFrames(sink), 20);
    expect(picture(rig, deck).tempo.effective).toBeCloseTo(0.9975, 9);
    rig.dispose();
  });

  it('is left on its own speed until it is told to follow', async () => {
    const { rig, lead, sink } = await scene({ follow: false });
    rig.advance(500);
    lead.setTempo(100, rig.time.ms);
    rig.advance(500);

    expectSpacing(tuneFrames(sink), CALL_MS);
    rig.dispose();
  });

  it('gives a deck rewound again and again the frames and due times of one that ran straight', async () => {
    const run = async (rewinding: boolean, loop: number): Promise<Scene> => {
      const played = await scene({ loop, lookaheadMs: 200 });
      const { rig, clock, lead, deck } = played;
      const moveBeat = (): void => lead.placeBeat(clock.beatAt(rig.time.ms) + 0.3, rig.time.ms);
      const ahead = (bpm: number) => (): void => lead.setTempo(bpm, rig.time.ms + 250);
      const change = (apply: (pace: DeckPace) => void) => (): void => deck.repace(apply);
      const moments: Record<number, () => void> = {
        1000: ahead(132),
        3000: ahead(260),
        4000: ahead(BPM),
        5000: moveBeat,
        9000: change((pace) => (pace.hold = 'tempo')),
        9400: moveBeat,
        10_000: change((pace) => pace.align()),
        11_000: change((pace) => (pace.hold = 'beat')),
        12_000: change((pace) => (pace.ratio = 'half')),
        12_400: change((pace) => pace.align()),
        // A beat named for the next frame, then the clock's count moved while it is still held.
        13_000: () => {
          const beat = clock.beatAt(deck.nextDueMs) + 0.1;
          deck.repace((pace) => pace.follow(beat));
        },
        13_040: moveBeat,
        // A stall that leaves the deck waiting, so its first frame after is held and taken back.
        14_000: () => {
          rig.time.ms += 560;
          rig.tick();
        },
      };
      for (let at = 0; at < 18_000; at += 40) {
        rig.advance(40);
        moments[at]?.();
        await rig.microtasks();
        // A nudge of nothing changes nothing, but takes the held frames back to render again.
        if (rewinding) deck.receive({ kind: 'nudge', deck: 'a', amount: 0 });
        await rig.microtasks();
      }
      return played;
    };

    // A lap the deck runs forward from, and one it waits after.
    for (const loop of [390, 396]) {
      const straight = await run(false, loop);
      const rewound = await run(true, loop);

      const expected = straight.rig.frames();
      const actual = rewound.rig.frames();
      expect(picture(straight.rig, straight.deck).timing.rewinds).toBe(0);
      expect(picture(rewound.rig, rewound.deck).timing.rewinds).toBeGreaterThan(300);
      expect(picture(rewound.rig, rewound.deck).timing.ringShort).toBe(0);
      // Still paced at the end: at half, and on the beat.
      expect(rewound.deck.pace.offBeat()).toBeCloseTo(0, 9);
      expect(picture(rewound.rig, rewound.deck).tempo.effective).toBeCloseTo(0.49875, 9);
      expect(actual.length).toBe(expected.length);
      for (const [i, frame] of actual.entries()) {
        expect(frame.frameNumber).toBe(expected[i].frameNumber);
        expect(frame.dueAtMs).toBeCloseTo(expected[i].dueAtMs, 6);
        expect(frame.registers).toEqual(expected[i].registers);
        expect(frame.values).toEqual(expected[i].values);
      }
      straight.rig.dispose();
      rewound.rig.dispose();
    }
  });
});
