import type { HeldGrid } from '@sidablist/analysis';
import { describe, expect, it } from 'vitest';
import type { DeckId, TrackLoop } from '../messages/commands.js';
import {
  AHEAD_MS,
  LOOKAHEAD_MS,
  MixRig,
  counting,
  countOf,
  framesOf,
  hanging,
} from '../testing/mix-rig.js';
import type { TempoRatio } from './commands.js';
import { MIX_MAX_BPM, MIX_MIN_BPM } from './tempo-desk.js';

const CALL_US = counting(1).playIntervalUs;
/** The time between a tune's play calls at its own speed. */
const CALL_MS = CALL_US / 1000;
/** Long enough for whatever was decided to have been heard. */
const HEARD_MS = 150;

/** The beat length under which a `counting` tune's own tempo is `bpm`. */
const beatFramesAt = (bpm: number): number => 60e6 / (bpm * CALL_US);
const gridAt = (bpm: number): HeldGrid => ({ beatFrames: beatFramesAt(bpm), beatOneFrame: 0 });

interface Load {
  /** The tune's own tempo; null for a tune with no beat. */
  readonly bpm: number | null;
  readonly ratio?: TempoRatio;
  readonly trackLoop?: TrackLoop;
}

/** Readies a tune on the deck and starts it. */
async function play(rig: MixRig, deck: DeckId, mark: number, load: Load): Promise<void> {
  const { bpm, ratio, trackLoop } = load;
  rig.ready(deck, mark, {
    ...(bpm === null ? {} : { grid: gridAt(bpm) }),
    ...(ratio === undefined ? {} : { ratio }),
    ...(trackLoop === undefined ? {} : { trackLoop }),
  });
  await rig.settle();
  rig.start([deck, 'next']);
  await rig.run(HEARD_MS);
}

function desk(...ids: DeckId[]): MixRig {
  const rig = new MixRig();
  rig.add(...ids);
  return rig;
}

const follow = (rig: MixRig, deck: DeckId, on = true): void =>
  rig.mix({ kind: 'follow', deck, on });
const tempo = (rig: MixRig, bpm: number): void => rig.mix({ kind: 'tempo', bpm });
const lead = (rig: MixRig, deck: DeckId | null): void => rig.mix({ kind: 'lead', deck });
const autoLead = (rig: MixRig, on = true): void => rig.mix({ kind: 'auto-lead', on });

/** The mean time between the deck's last frames. */
function spacingMs(rig: MixRig, deck: DeckId, count = 20): number {
  const frames = framesOf(rig.port(deck)).slice(-count - 1);
  return (frames[frames.length - 1].stampMs - frames[0].stampMs) / (frames.length - 1);
}

interface Call {
  readonly atMs: number;
  /** The tune frame, counted on past the counter's wrap. */
  readonly position: number;
}

/** Every frame the deck has sent, and where in its tune each is. */
function callsOf(rig: MixRig, deck: DeckId): Call[] {
  let position = -1;
  let last = 0;
  return framesOf(rig.port(deck)).map((frame) => {
    const count = countOf(frame)!;
    position += (count - last + 256) % 256;
    last = count;
    return { atMs: frame.stampMs, position };
  });
}

interface Counted {
  readonly deck: DeckId;
  readonly bpm: number;
  /** The mix's beats to one of the tune's. */
  readonly clockBeats?: number;
}

/** The furthest two decks' beats stand apart over the last `forMs`, in the mix's beats. */
function apartBeats(rig: MixRig, a: Counted, b: Counted, forMs: number): number {
  const fromMs = rig.time.ms - forMs;
  const beats = (of: Counted, position: number): number =>
    (position * (of.clockBeats ?? 1)) / beatFramesAt(of.bpm);
  const grain = Math.min(a.clockBeats ?? 1, b.clockBeats ?? 1, 1);
  const other = callsOf(rig, b.deck);
  let furthest = 0;
  let compared = 0;
  for (const call of callsOf(rig, a.deck)) {
    if (call.atMs < fromMs) continue;
    const next = other.findIndex((candidate) => candidate.atMs > call.atMs);
    if (next <= 0) continue;
    const [before, after] = [other[next - 1], other[next]];
    if (after.position - before.position !== 1) continue;
    const between = (call.atMs - before.atMs) / (after.atMs - before.atMs);
    const apart = beats(a, call.position) - beats(b, before.position + between);
    furthest = Math.max(furthest, Math.abs(apart - grain * Math.round(apart / grain)));
    compared++;
  }
  expect(compared).toBeGreaterThan(3);
  return furthest;
}

/** One play call in the mix's beats, with float noise. */
const frameBeats = (bpm: number, clockBeats = 1): number => clockBeats / beatFramesAt(bpm) + 1e-6;

describe('the tempo', () => {
  it('is held to the mix limits while the mixer leads', async () => {
    const rig = desk('a');

    for (const [asked, held] of [
      [10, MIX_MIN_BPM],
      [1000, MIX_MAX_BPM],
      [133.5, 133.5],
    ]) {
      tempo(rig, asked);
      await rig.settle();
      expect(rig.picture()).toMatchObject({ bpm: held, reach: { min: 40, max: 240 } });
    }
    rig.dispose();
  });

  it.each<readonly [string, number, number, number]>([
    ['its fastest', 100, 40, 170],
    ['its slowest', 200, 60, 240],
  ])('is narrowed by the leader, here at %s', async (_, own, min, max) => {
    const rig = desk('a');
    await play(rig, 'a', 1, { bpm: own, ratio: 'normal' });
    lead(rig, 'a');
    await rig.run(HEARD_MS);
    const { reach } = rig.picture();
    expect(reach.min).toBeCloseTo(min, 6);
    expect(reach.max).toBeCloseTo(max, 6);

    tempo(rig, 1000);
    await rig.run(500);
    expect(rig.picture().bpm).toBeCloseTo(max, 6);
    expect(spacingMs(rig, 'a', 5)).toBeCloseTo((CALL_MS * own) / max, 6);
    tempo(rig, 1);
    await rig.run(1000);
    expect(rig.picture().bpm).toBeCloseTo(min, 6);
    expect(spacingMs(rig, 'a', 5)).toBeCloseTo((CALL_MS * own) / min, 6);
    rig.dispose();
  });

  it('lands a lookahead ahead, on every deck at once', async () => {
    const rig = desk('a');
    follow(rig, 'a');
    await play(rig, 'a', 1, { bpm: 120 });
    const at = rig.time.ms;

    tempo(rig, 150);
    await rig.run(HEARD_MS);

    const frames = framesOf(rig.port('a'));
    for (let i = 1; i < frames.length; i++) {
      const due = frames[i - 1].stampMs - AHEAD_MS;
      if (due < at) continue;
      const interval = frames[i].stampMs - frames[i - 1].stampMs;
      if (due + interval <= at + LOOKAHEAD_MS) expect(interval).toBeCloseTo(CALL_MS, 6);
      else if (due >= at + LOOKAHEAD_MS) expect(interval).toBeCloseTo((CALL_MS * 120) / 150, 6);
    }
    rig.dispose();
  });

  it('dragged 500 times over eight decks rewinds none and loses no beat', async () => {
    const tunes = [70, 100, 120, 125, 140, 150, 96, 180];
    const ids = tunes.map((_, i) => `deck ${i}`);
    const rig = desk(...ids);
    for (const [i, bpm] of tunes.entries()) {
      follow(rig, ids[i]);
      await play(rig, ids[i], i + 1, { bpm });
    }
    let takenBack = 0;
    for (const id of ids) {
      const { sink } = rig.output(id);
      const replaceFrom = sink.replaceFrom.bind(sink);
      sink.replaceFrom = (from) => {
        takenBack++;
        return replaceFrom(from);
      };
    }
    const pictures = rig.pictures.length;

    for (let i = 0; i < 500; i++) {
      tempo(rig, 100 + 25 * (1 - Math.cos(i / 40)));
      await rig.run(5);
    }
    await rig.run(HEARD_MS);

    expect(takenBack).toBe(0);
    const offBeat = rig.pictures
      .slice(pictures)
      .flatMap((picture) => picture.decks.filter((deck) => !deck.onBeat));
    expect(offBeat).toEqual([]);
    const counted = rig.picture().decks.map((deck, i) => ({
      deck: deck.deck,
      bpm: tunes[i],
      clockBeats: { half: 2, normal: 1, double: 0.5 }[deck.ratio!],
    }));
    for (const other of counted.slice(1)) {
      const limit = Math.max(
        frameBeats(counted[0].bpm, counted[0].clockBeats),
        frameBeats(other.bpm, other.clockBeats),
      );
      expect(apartBeats(rig, counted[0], other, 2500), other.deck).toBeLessThanOrEqual(limit);
    }
    rig.dispose();
  });
});

describe('follow', () => {
  it.each(['beat', 'tempo'] as const)(
    'turned on in the middle of a beat puts the deck on it, holding the %s',
    async (what) => {
      const rig = desk('a', 'b');
      rig.mix({ kind: 'hold', what });
      follow(rig, 'a');
      await play(rig, 'a', 1, { bpm: 120 });
      await rig.run(130);
      await play(rig, 'b', 2, { bpm: 100 });
      const a = { deck: 'a', bpm: 120 };
      const b = { deck: 'b', bpm: 100 };
      expect(rig.deck('b')).toMatchObject({ onBeat: false, bpm: expect.closeTo(100, 6) });

      follow(rig, 'b');
      await rig.run(1500);

      expect(rig.deck('b')).toMatchObject({ follows: true, onBeat: true, bpm: 120 });
      expect(apartBeats(rig, b, a, 800)).toBeLessThanOrEqual(frameBeats(100));
      expect(rig.picture().hold).toBe(what);
      rig.dispose();
    },
  );

  it('puts a deck started between beats on the beat, and is shown no sooner than heard', async () => {
    const rig = desk('a', 'b');
    follow(rig, 'a');
    follow(rig, 'b');
    await play(rig, 'a', 1, { bpm: 120 });
    await rig.run(130);
    rig.ready('b', 2, { grid: gridAt(120) });
    await rig.settle();
    rig.pictures.length = 0;

    rig.start(['b', 'next']);
    await rig.run(1000);

    const first = framesOf(rig.port('b'))[0];
    const shown = rig.pictures.find((picture) => picture.decks[1].state === 'playing')!;
    expect(shown.atMs).toBeGreaterThanOrEqual(first.stampMs);
    expect(rig.deck('b').onBeat).toBe(true);
    const a = { deck: 'a', bpm: 120 };
    expect(apartBeats(rig, { deck: 'b', bpm: 120 }, a, 400)).toBeLessThanOrEqual(frameBeats(120));
    rig.dispose();
  });

  it('turned off gives a deck that does not lead its own speed from the next frame', async () => {
    const rig = desk('a');
    follow(rig, 'a');
    await play(rig, 'a', 1, { bpm: 100 });
    expect(spacingMs(rig, 'a', 5)).toBeCloseTo((CALL_MS * 100) / 120, 6);

    follow(rig, 'a', false);
    await rig.run(500);

    expect(rig.deck('a')).toMatchObject({ follows: false, onBeat: false });
    expect(rig.deck('a').bpm).toBeCloseTo(100, 6);
    expect(spacingMs(rig, 'a', 5)).toBeCloseTo(CALL_MS, 6);
    rig.dispose();
  });

  it('is ignored by a deck that stands apart', async () => {
    const rig = desk('a');
    rig.mix({ kind: 'apart', deck: 'a', on: true });
    follow(rig, 'a');
    await play(rig, 'a', 1, { bpm: 100 });

    expect(rig.deck('a')).toMatchObject({ follows: false, onBeat: false });
    expect(spacingMs(rig, 'a')).toBeCloseTo(CALL_MS, 6);
    expect(rig.warnings).toEqual([]);
    rig.dispose();
  });

  it('plays a tune that cannot follow at its own speed, until the tempo is in its reach', async () => {
    const rig = desk('a');
    tempo(rig, 200);
    follow(rig, 'a');
    await play(rig, 'a', 1, { bpm: 40 });
    expect(rig.deck('a')).toMatchObject({ follows: true, canFollow: false, canLead: true });
    expect(spacingMs(rig, 'a')).toBeCloseTo(CALL_MS, 6);

    tempo(rig, 120);
    await rig.run(2000);

    expect(rig.deck('a')).toMatchObject({ canFollow: true, ratio: 'half', onBeat: true, bpm: 60 });
    rig.dispose();
  });

  it('takes up a tune that could not follow when the lead brings its tempo into reach', async () => {
    const rig = desk('a', 'b');
    tempo(rig, 200);
    follow(rig, 'a');
    await play(rig, 'a', 1, { bpm: 50 });
    await play(rig, 'b', 2, { bpm: 150 });
    expect(rig.deck('a').canFollow).toBe(false);

    lead(rig, 'b');
    await rig.run(2000);

    expect(rig.picture().bpm).toBeCloseTo(150, 6);
    expect(rig.deck('a')).toMatchObject({ ratio: 'half', onBeat: true });
    expect(rig.deck('a').bpm).toBeCloseTo(75, 6);
    rig.dispose();
  });

  it('stays with a tune whose output is changed, and with the tempo set just before', async () => {
    const rig = desk('a');
    tempo(rig, 100);
    follow(rig, 'a');
    await play(rig, 'a', 1, { bpm: 120 });
    rig.mix({ kind: 'ratio', deck: 'a', ratio: 'double' });
    await rig.run(40);
    const wire = rig.wire();

    rig.dj.setOutput('a', wire.output);
    rig.wires.set('a', wire);
    await rig.run(1000);

    expect(rig.deck('a')).toMatchObject({ follows: true, ratio: 'double', onBeat: true });
    expect(spacingMs(rig, 'a')).toBeCloseTo(CALL_MS * 0.6, 6);
    rig.dispose();
  });

  it('holding the tempo keeps off the beat a lap left it, and holding the beat again comes back', async () => {
    const rig = desk('a', 'b');
    rig.mix({ kind: 'hold', what: 'tempo' });
    follow(rig, 'a');
    follow(rig, 'b');
    await play(rig, 'a', 1, { bpm: 125 });
    await play(rig, 'b', 2, {
      bpm: 125,
      trackLoop: { loopStartFrame: 0, loopPeriodFrames: 64, endedAtFrame: null },
    });
    await rig.run(2000);
    expect(rig.deck('b').onBeat).toBe(false);

    rig.mix({ kind: 'hold', what: 'beat' });
    await rig.run(600);

    expect(rig.deck('b').onBeat).toBe(true);
    rig.dispose();
  });
});

describe('ratio', () => {
  it('lets a 70 BPM tune play at its own speed beside a mix at 140, and lead it there', async () => {
    for (const follows of [true, false]) {
      const rig = desk('a', 'b');
      tempo(rig, 140);
      follow(rig, 'a');
      if (follows) follow(rig, 'b');
      await play(rig, 'a', 1, { bpm: 140 });
      await play(rig, 'b', 2, { bpm: 70 });
      // Past the one gap in which a start behind the beat is brought onto it.
      await rig.run(HEARD_MS);
      expect(rig.deck('b').ratio).toBe('half');
      expect(rig.deck('b').bpm).toBeCloseTo(70, 6);
      expect(spacingMs(rig, 'b', 5)).toBeCloseTo(CALL_MS, 6);

      lead(rig, 'b');
      await rig.run(HEARD_MS);

      expect(rig.picture().leader).toBe('b');
      expect(rig.picture().bpm).toBeCloseTo(140, 6);
      expect(spacingMs(rig, 'b', 5)).toBeCloseTo(CALL_MS, 6);
      expect(rig.warnings).toEqual([]);
      rig.dispose();
    }
  });

  it('is kept as the tempo moves, and says which steps are in reach', async () => {
    const rig = desk('a', 'b');
    follow(rig, 'a');
    await play(rig, 'a', 1, { bpm: 120 });
    await play(rig, 'b', 2, { bpm: 120 });
    expect(rig.deck('a')).toMatchObject({ ratio: 'normal', canHalve: true, canDouble: false });
    // A deck that neither follows nor leads has no step to take.
    expect(rig.deck('b')).toMatchObject({ canHalve: false, canDouble: false });

    tempo(rig, 80);
    await rig.run(HEARD_MS);
    expect(rig.deck('a')).toMatchObject({ ratio: 'normal', canDouble: true, canHalve: true });

    rig.mix({ kind: 'ratio', deck: 'a', ratio: 'double' });
    await rig.run(500);
    expect(rig.deck('a')).toMatchObject({ ratio: 'double', bpm: 160, canDouble: false });
    expect(spacingMs(rig, 'a', 5)).toBeCloseTo(CALL_MS * 0.75, 6);
    rig.dispose();
  });

  it('out of reach is refused, and null has one picked', async () => {
    const rig = desk('a', 'b');
    follow(rig, 'a');
    await play(rig, 'a', 1, { bpm: 120 });
    await play(rig, 'b', 2, { bpm: null });

    rig.mix({ kind: 'ratio', deck: 'a', ratio: 'double' });
    rig.mix({ kind: 'ratio', deck: 'b', ratio: 'half' });
    expect(rig.warnings).toEqual([
      'dj: refused ratio: double is out of reach of deck a',
      'dj: refused ratio: deck b holds no tune with a beat',
    ]);
    rig.mix({ kind: 'ratio', deck: 'a', ratio: 'half' });
    await rig.run(HEARD_MS);
    expect(rig.deck('a').ratio).toBe('half');
    rig.mix({ kind: 'ratio', deck: 'a', ratio: null });
    await rig.run(HEARD_MS);

    expect(rig.deck('a').ratio).toBe('normal');
    expect(rig.deck('b')).toMatchObject({
      bpm: null,
      ratio: null,
      canFollow: false,
      canLead: false,
    });
    rig.dispose();
  });

  it.each<readonly [TempoRatio, TempoRatio]>([
    ['half', 'half'],
    ['double', 'normal'],
  ])('a load keeps at %s is %s at its start at 120', async (kept, used) => {
    const rig = desk('a');
    await play(rig, 'a', 1, { bpm: 120, ratio: kept });

    expect(rig.deck('a').ratio).toBe(used);
    rig.dispose();
  });

  it('changed on a following deck aligns it again', async () => {
    const rig = desk('a', 'b');
    follow(rig, 'a');
    follow(rig, 'b');
    await play(rig, 'a', 1, { bpm: 120 });
    await play(rig, 'b', 2, { bpm: 120 });
    await rig.run(500);

    rig.mix({ kind: 'ratio', deck: 'b', ratio: 'half' });
    await rig.run(2000);

    expect(rig.deck('b')).toMatchObject({ ratio: 'half', bpm: 60, onBeat: true });
    expect(spacingMs(rig, 'b')).toBeCloseTo(CALL_MS * 2, 6);
    const halved = { deck: 'b', bpm: 120, clockBeats: 2 };
    const whole = { deck: 'a', bpm: 120 };
    expect(apartBeats(rig, halved, whole, 800)).toBeLessThanOrEqual(frameBeats(120, 2));
    rig.dispose();
  });

  it('changed just before a hand-over is still in force after it', async () => {
    const rig = desk('a', 'b');
    follow(rig, 'a');
    follow(rig, 'b');
    tempo(rig, 100);
    await play(rig, 'a', 1, { bpm: 120 });
    expect(rig.deck('a').ratio).toBe('normal');

    rig.mix({ kind: 'ratio', deck: 'a', ratio: 'double' });
    await rig.run(40);
    rig.mix({ kind: 'hand-over', moves: [{ from: 'a', to: 'b' }] });
    await rig.run(1000);

    expect(rig.deck('b')).toMatchObject({ state: 'playing', ratio: 'double', onBeat: true });
    expect(spacingMs(rig, 'b')).toBeCloseTo(CALL_MS * 0.6, 6);
    rig.dispose();
  });
});

describe('the lead', () => {
  it('goes with auto-lead to a deck that starts, and stays on through everything', async () => {
    const rig = desk('a', 'b');
    const leads = async (leader: DeckId | null): Promise<void> => {
      await rig.run(HEARD_MS);
      expect(rig.picture()).toMatchObject({ leader, autoLead: true });
    };
    autoLead(rig);
    await play(rig, 'a', 1, { bpm: 100 });
    await leads('a');
    expect(rig.picture().bpm).toBeCloseTo(100, 6);

    rig.mix({ kind: 'pause', deck: 'a' });
    await leads(null);
    rig.start(['a', 'here']);
    await leads('a');
    await play(rig, 'b', 2, { bpm: 130 });
    await leads('a');
    lead(rig, 'b');
    await leads('b');
    lead(rig, null);
    await leads('b');
    rig.mix({ kind: 'stop', deck: 'b' });
    await leads('a');
    rig.mix({ kind: 'eject', deck: 'a' });
    await leads(null);
    rig.start(['b', 'here']);
    await leads('b');
    rig.dj.setOutput('b', null);
    await leads(null);
    expect(rig.warnings).toEqual(['dj: refused lead: auto-lead is on and a deck can lead']);
    rig.dispose();
  });

  it('is taken by auto-lead turned on, by a follower first and then the longest playing', async () => {
    const rig = desk('a', 'b', 'c');
    await play(rig, 'a', 1, { bpm: 120 });
    await play(rig, 'b', 2, { bpm: 120 });
    follow(rig, 'c');
    await play(rig, 'c', 3, { bpm: 120 });
    expect(rig.picture().leader).toBeNull();

    autoLead(rig);
    await rig.run(HEARD_MS);
    expect(rig.picture().leader).toBe('c');
    rig.mix({ kind: 'eject', deck: 'c' });
    await rig.run(HEARD_MS);

    expect(rig.picture().leader).toBe('a');
    rig.dispose();
  });

  it('with auto-lead off goes to the mixer when the leader ends', async () => {
    const rig = desk('a', 'b');
    await play(rig, 'b', 2, { bpm: 120 });
    await play(rig, 'a', 1, {
      bpm: 100,
      trackLoop: { loopStartFrame: null, loopPeriodFrames: null, endedAtFrame: 40 },
    });
    lead(rig, 'a');
    await rig.run(1000);

    expect(rig.deck('a').state).toBe('ended');
    expect(rig.picture()).toMatchObject({ leader: null, bpm: expect.closeTo(100, 6) });
    rig.dispose();
  });

  it.each<readonly [boolean, DeckId | null]>([
    [true, 'b'],
    [false, null],
  ])('of a deck that fails, with auto-lead %s, goes to %s', async (on, next) => {
    const rig = desk('a', 'b');
    autoLead(rig, on);
    await play(rig, 'b', 2, { bpm: 120 });
    rig.give(1, hanging(1, 40));
    await play(rig, 'a', 1, { bpm: 100 });
    lead(rig, 'a');
    await rig.run(1500);

    expect(rig.deck('a').state).toBe('failed');
    expect(rig.picture().leader).toBe(next);
    rig.dispose();
  });

  it('stays with a deck that takes over a tune with a beat, and leaves one with none', async () => {
    const rig = desk('a', 'b');
    await play(rig, 'a', 1, { bpm: 100 });
    await play(rig, 'b', 2, { bpm: 120 });
    lead(rig, 'a');
    await rig.run(HEARD_MS);

    await play(rig, 'a', 3, { bpm: 130 });
    expect(rig.picture().leader).toBe('a');
    expect(rig.picture().bpm).toBeCloseTo(130, 6);

    autoLead(rig);
    await play(rig, 'a', 4, { bpm: null });
    expect(rig.picture().leader).toBe('b');
    expect(rig.picture().bpm).toBeCloseTo(120, 6);
    rig.dispose();
  });

  it('goes with the tune a hand-over moves, at the same tempo', async () => {
    const rig = desk('a', 'b', 'c');
    await play(rig, 'c', 3, { bpm: 120 });
    await play(rig, 'a', 1, { bpm: 100 });
    autoLead(rig);
    lead(rig, 'a');
    await rig.run(HEARD_MS);

    rig.mix({ kind: 'hand-over', moves: [{ from: 'a', to: 'b' }] });
    await rig.run(1000);

    expect(rig.picture().leader).toBe('b');
    expect(rig.picture().bpm).toBeCloseTo(100, 6);
    expect(spacingMs(rig, 'b')).toBeCloseTo(CALL_MS, 6);
    rig.dispose();
  });

  it('is refused to a deck that cannot take it', async () => {
    const rig = desk('a', 'b', 'c');
    await play(rig, 'a', 1, { bpm: 100 });
    await play(rig, 'b', 2, { bpm: null });
    await play(rig, 'c', 3, { bpm: 100 });
    rig.mix({ kind: 'pause', deck: 'a' });
    rig.mix({ kind: 'apart', deck: 'c', on: true });

    for (const deck of ['a', 'b', 'c', 'z']) lead(rig, deck);
    await rig.run(HEARD_MS);

    expect(rig.warnings).toEqual([
      'dj: refused lead: deck a is not playing',
      'dj: refused lead: deck b holds no tune with a beat',
      'dj: refused lead: deck c stands apart',
      'dj: refused lead: unknown deck z',
    ]);
    expect(rig.picture().leader).toBeNull();
    rig.dispose();
  });

  it('passes without moving the tempo, except to a deck that does not follow', async () => {
    const rig = desk('a', 'b', 'c');
    tempo(rig, 128);
    follow(rig, 'a');
    follow(rig, 'b');
    await play(rig, 'a', 1, { bpm: 120 });
    await play(rig, 'b', 2, { bpm: 140 });
    await play(rig, 'c', 3, { bpm: 100 });

    for (const deck of ['a', 'b', null]) {
      lead(rig, deck);
      await rig.run(HEARD_MS);
      expect(rig.picture().bpm).toBe(128);
    }
    lead(rig, 'c');
    await rig.run(1000);

    expect(rig.picture().bpm).toBeCloseTo(100, 6);
    expect(rig.deck('a').bpm).toBeCloseTo(100, 6);
    expect(spacingMs(rig, 'c')).toBeCloseTo(CALL_MS, 6);
    expect(rig.deck('c').onBeat).toBe(true);
    for (const other of [
      { deck: 'a', bpm: 120 },
      { deck: 'b', bpm: 140 },
    ]) {
      const apart = apartBeats(rig, other, { deck: 'c', bpm: 100 }, 500);
      expect(apart, other.deck).toBeLessThanOrEqual(frameBeats(100));
    }
    rig.dispose();
  });

  it('leaves a deck that does not follow its speed until its next start', async () => {
    const rig = desk('a');
    await play(rig, 'a', 1, { bpm: 100 });
    lead(rig, 'a');
    tempo(rig, 125);
    await rig.run(500);
    expect(spacingMs(rig, 'a', 5)).toBeCloseTo(CALL_MS * 0.8, 6);

    lead(rig, null);
    await rig.run(500);
    expect(rig.picture().bpm).toBe(125);
    expect(rig.deck('a').bpm).toBeCloseTo(125, 6);
    expect(spacingMs(rig, 'a', 5)).toBeCloseTo(CALL_MS * 0.8, 6);
    rig.mix({ kind: 'pause', deck: 'a' });
    rig.start(['a', 'here']);
    await rig.run(1000);

    expect(rig.deck('a').bpm).toBeCloseTo(100, 6);
    expect(spacingMs(rig, 'a')).toBeCloseTo(CALL_MS, 6);
    rig.dispose();
  });

  it.each<readonly [string, boolean]>([
    ['a leader started again', true],
    ['a deck that takes a free lead as it starts', false],
  ])(
    'is brought its own speed, not a half or double past the limits, by %s',
    async (_, leading) => {
      const rig = desk('a', 'b');
      autoLead(rig);
      await play(rig, leading ? 'a' : 'b', 1, { bpm: leading ? 125 : null });
      tempo(rig, 200);
      await rig.run(HEARD_MS);

      // Nearest to 200 is 125 counted at half, which the mix cannot run at.
      if (leading) rig.start(['a', 'top']);
      else await play(rig, 'a', 2, { bpm: 125 });
      await rig.run(1000);

      expect(rig.picture().leader).toBe('a');
      expect(rig.picture().bpm).toBeCloseTo(125, 6);
      expect(rig.deck('a')).toMatchObject({ ratio: 'normal', bpm: expect.closeTo(125, 6) });
      expect(spacingMs(rig, 'a')).toBeCloseTo(CALL_MS, 6);
      rig.dispose();
    },
  );

  it.each(['beat', 'tempo'] as const)(
    'holds the clock to a leader that does not follow, with followers that hold the %s',
    async (what) => {
      const rig = desk('a', 'b');
      rig.mix({ kind: 'hold', what });
      await play(rig, 'a', 1, {
        bpm: 125,
        trackLoop: { loopStartFrame: 0, loopPeriodFrames: 100, endedAtFrame: null },
      });
      lead(rig, 'a');
      await play(rig, 'b', 2, { bpm: 125 });
      // Turned on, it is put on the beat once whatever it holds.
      follow(rig, 'b');
      await rig.run(500);
      expect(rig.deck('b').onBeat).toBe(true);
      const sent = framesOf(rig.port('b')).length;
      const leaderSent = framesOf(rig.port('a')).length;

      await rig.run(4500);

      // The leader is never moved: it laps and plays on at its own speed.
      const leader = framesOf(rig.port('a')).slice(leaderSent);
      for (let i = 1; i < leader.length; i++) {
        expect(leader[i].stampMs - leader[i - 1].stampMs).toBeLessThan(CALL_MS * 2 + 1);
        // A lap takes the counter from 99 back to 1.
        const step = countOf(leader[i])! - countOf(leader[i - 1])!;
        expect([1, -98]).toContain(step);
      }
      expect(rig.deck('a').onBeat).toBe(true);
      expect(rig.picture().bpm).toBeCloseTo(125, 0);
      const followed = framesOf(rig.port('b')).slice(sent - 1);
      const moved = followed.filter((frame, i) => {
        if (i === 0) return false;
        const before = followed[i - 1];
        const jumped = (countOf(frame)! - countOf(before)! + 256) % 256 !== 1;
        return jumped || Math.abs(frame.stampMs - before.stampMs - CALL_MS) > 1;
      });
      if (what === 'beat') expect(moved.length).toBeGreaterThan(0);
      else expect(moved).toEqual([]);
      expect(rig.deck('b').onBeat).toBe(what === 'beat');
      rig.dispose();
    },
  );
});

describe('the picture', () => {
  it('reports a lead and a tempo changed on a silent desk with no wake fired', async () => {
    const rig = desk('a');
    autoLead(rig);
    await play(rig, 'a', 1, { bpm: 100 });
    rig.mix({ kind: 'pause', deck: 'a' });
    await rig.settle();

    expect(rig.wake.running).toBe(false);
    expect(rig.picture().leader).toBeNull();
    tempo(rig, 150);
    await rig.settle();

    expect(rig.picture().bpm).toBe(150);
    expect(rig.wake.running).toBe(false);
    rig.dispose();
  });

  it('shows no mix playing while only a deck that stands apart plays', async () => {
    const rig = desk('a', 'b');
    rig.mix({ kind: 'apart', deck: 'a', on: true });
    await play(rig, 'a', 1, { bpm: 100 });
    expect(rig.deck('a').state).toBe('playing');
    expect(rig.picture().playing).toBe(false);

    await play(rig, 'b', 2, { bpm: 100 });

    expect(rig.picture().playing).toBe(true);
    rig.dispose();
  });
});
