import { describe, expect, it, vi } from 'vitest';
import { BUNDLED_TUNES, decodeBundledTune } from '../__fixtures__/index.js';
import type { TrackLoop } from '../messages/commands.js';
import type { DeckPicture } from '../messages/reports.js';
import { openTune, type OpenedTune } from '../open-tune.js';
import { Rig } from '../testing/harness.js';
import type { WireFrame } from '../testing/holding-sink.js';
import { HoldingSink } from '../testing/holding-sink.js';
import { COPY_TABLE, STEADY, psid } from '../testing/steady-tune.js';
import { Deck } from './deck.js';

const STILL_TIME = openTune(
  decodeBundledTune(BUNDLED_TUNES.find((tune) => tune.id === 'still-time')!.base64),
  1,
);
const STEADY_TUNE = openTune(psid(COPY_TABLE, STEADY), 1);

/** Burns some 10,000 cycles, then writes a counter: LDY #8; LDX #0; DEX; BNE; DEY; BNE; INC $FB; LDA $FB; STA $D400; RTS. */
const HEAVY = [
  0xa0, 0x08, 0xa2, 0x00, 0xca, 0xd0, 0xfd, 0x88, 0xd0, 0xf8, 0xe6, 0xfb, 0xa5, 0xfb, 0x8d, 0x00,
  0xd4, 0x60,
];

const VOLUME_REGISTER = 24;

const PLAIN = { tune: 'one', trackLoop: null, grid: null, muted: false } as const;

function endingAt(frame: number): TrackLoop {
  return { loopStartFrame: null, loopPeriodFrames: null, endedAtFrame: frame };
}

function stepMs(opened: OpenedTune): number {
  return opened.playIntervalUs / 1000;
}

function picture(rig: Rig, deck: Deck): DeckPicture {
  deck.request({ kind: 'describe', deck: deck.id });
  const pictures = rig.ofKind('picture', deck.id);
  return pictures[pictures.length - 1];
}

/** The chip's registers after each of `wire`'s frames, from a chip that starts at zero. */
function chipStates(wire: readonly WireFrame[]): number[][] {
  const chip = new Array<number>(25).fill(0);
  return wire.map((frame) => {
    frame.registers.forEach((register, i) => (chip[register] = frame.values[i]));
    return [...chip];
  });
}

function volumesOf(wire: readonly WireFrame[]): number[] {
  return chipStates(wire).map((chip) => chip[VOLUME_REGISTER] & 0x0f);
}

describe('a deck with an opened tune', () => {
  it('is held paused at frame 0', () => {
    const rig = new Rig();
    const { deck } = rig.openDeck('a');

    deck.putOpened(STILL_TIME, PLAIN);
    rig.advance(200);

    expect(picture(rig, deck).transport).toBe('paused');
    expect(picture(rig, deck).tune?.tune).toBe('one');
    expect(deck.position).toBe(0);
    expect(rig.frames('a')).toEqual([]);
    rig.dispose();
  });

  it.each([20, 8000])('delivers its first frame due exactly %i ms ahead', async (ahead) => {
    const rig = new Rig();
    const { deck, sink } = rig.openDeck('a');
    deck.putOpened(STILL_TIME, PLAIN);
    const due = rig.time.ms + ahead;

    await deck.startAt(due);
    rig.advance(Math.max(0, ahead - 100));
    expect(sink.holding).toBe(0);
    rig.advance(ahead + 200 - Math.max(0, ahead - 100));

    const wire = rig.frames('a');
    expect(wire[0].dueAtMs).toBe(due);
    expect(new Set(wire[0].registers).size).toBe(25);
    expect(wire.length).toBeGreaterThan(5);
    wire.slice(1).forEach((frame, i) => {
      expect(frame.dueAtMs - wire[i].dueAtMs).toBeCloseTo(stepMs(STILL_TIME), 6);
    });
    rig.dispose();
  });

  it('has its begin restore point, in a ring kept from the tune before', async () => {
    const rig = new Rig();
    const { deck } = rig.openDeck('a');
    deck.putOpened(STILL_TIME, PLAIN);
    deck.putOpened(STILL_TIME, PLAIN);
    const due = rig.time.ms + 20;
    await deck.startAt(due);
    deck.wake(rig.time.ms);

    deck.receive({ kind: 'speed', deck: 'a', value: 1.05 });
    await rig.microtasks();

    const { timing } = picture(rig, deck);
    expect(timing.rewinds).toBe(1);
    expect(timing.ringShort).toBe(0);
    rig.advance(100);
    expect(rig.frames('a')[0].dueAtMs).toBe(due);
    rig.dispose();
  });

  it('runs no init and asks for no scan, from readying through another tune over it', async () => {
    // JMP $1000: an init that never returns, which the engine warns about whenever it runs it.
    const hanging = psid(COPY_TABLE, STEADY);
    hanging.set([0x4c, 0x00, 0x10], 0x7c);
    const opened = openTune(hanging, 1);
    const looping = { loopStartFrame: 0, loopPeriodFrames: 40, endedAtFrame: null };
    const rig = new Rig();
    const scan = vi.spyOn(rig.plugs.heavyWork.scanner, 'scan');
    const { deck } = rig.openDeck('a');

    deck.putOpened(opened, { ...PLAIN, trackLoop: looping });
    await deck.startAt(rig.time.ms + 20);
    rig.advance(200);
    deck.setMuted(true);
    rig.advance(200);
    const before = rig.frames('a').length;
    deck.putOpened(opened, { ...PLAIN, tune: 'two' });
    await deck.startAt(rig.time.ms + 20);
    rig.advance(200);

    expect(rig.frames('a').length).toBeGreaterThan(before);
    expect(rig.warnings).toEqual([]);
    expect(scan).not.toHaveBeenCalled();
    rig.dispose();
  });

  it('plays up to its end, delivers all of it and renders no further', async () => {
    const END = 30;
    const rig = new Rig();
    const { deck } = rig.openDeck('a');
    deck.putOpened(STILL_TIME, { ...PLAIN, trackLoop: endingAt(END) });
    await deck.startAt(rig.time.ms + 20);

    rig.advance(2000);

    const wire = rig.frames('a');
    expect(wire.map((frame) => frame.frameNumber)).toEqual(
      Array.from({ length: END }, (_, i) => i),
    );
    expect(deck.atEnd).toBe(true);
    expect(deck.position).toBe(END);
    expect(deck.nextDueMs).toBeCloseTo(wire[END - 1].dueAtMs + stepMs(STILL_TIME), 6);
    rig.dispose();
  });

  it('plays on from a seek off its end without rendering the time it sat there', async () => {
    const END = 30;
    const rig = new Rig();
    const { deck } = rig.openDeck('a');
    deck.putOpened(STILL_TIME, { ...PLAIN, trackLoop: endingAt(END) });
    await deck.startAt(rig.time.ms + 20);
    rig.advance(2000);
    const soughtAtMs = rig.time.ms;

    deck.receive({ kind: 'seek', deck: 'a', frame: 10 });
    await rig.settle();
    rig.advance(10);
    await rig.settle();
    rig.advance(2000);

    const resumed = rig.frames('a').slice(END);
    expect(resumed[0].dueAtMs).toBeGreaterThanOrEqual(soughtAtMs);
    // The twenty frames left, and the gate-off the seek owed.
    expect(resumed).toHaveLength(END - 10 + 1);
    expect(deck.atEnd).toBe(true);
    rig.dispose();
  });

  it('repeats a looping tune', async () => {
    const trackLoop = { loopStartFrame: 0, loopPeriodFrames: 20, endedAtFrame: 20 };
    const rig = new Rig();
    const { deck } = rig.openDeck('a');
    deck.putOpened(STILL_TIME, { ...PLAIN, trackLoop });
    await deck.startAt(rig.time.ms + 20);

    rig.advance(1000);

    expect(rig.frames('a').length).toBeGreaterThan(40);
    expect(deck.position).toBeLessThan(20);
    expect(deck.atEnd).toBe(false);
    rig.dispose();
  });

  it('is silenced from the next frame to render, with no rewind, and stays so through one', async () => {
    const rig = new Rig();
    const { deck, sink } = rig.openDeck('a');
    deck.putOpened(STEADY_TUNE, PLAIN);
    await deck.startAt(rig.time.ms + 20);
    rig.advance(100);
    const rendered = rig.frames('a').length + sink.holding;
    const position = deck.position;

    deck.setMuted(true);
    rig.advance(20);
    expect(picture(rig, deck).timing.rewinds).toBe(0);
    deck.receive({ kind: 'nudge', deck: 'a', amount: 0.05 });
    await rig.microtasks();
    rig.advance(200);

    const volumes = volumesOf(rig.frames('a'));
    expect(picture(rig, deck).timing.rewinds).toBe(1);
    expect(volumes.slice(0, rendered).every((volume) => volume === 0x0f)).toBe(true);
    expect(volumes.slice(rendered).every((volume) => volume === 0)).toBe(true);
    expect(deck.position).toBeGreaterThan(position);
    rig.dispose();
  });

  it.each([true, false])(
    'takes the next tune with muted %s, whatever it was before',
    async (muted) => {
      const rig = new Rig();
      const { deck } = rig.openDeck('a');
      deck.setMuted(!muted);

      deck.putOpened(STEADY_TUNE, { ...PLAIN, muted });
      await deck.startAt(rig.time.ms + 20);
      rig.advance(100);

      const volumes = volumesOf(rig.frames('a'));
      expect(volumes.length).toBeGreaterThan(2);
      expect(new Set(volumes)).toEqual(new Set([muted ? 0 : 0x0f]));
      rig.dispose();
    },
  );

  it('keeps its ring from one tune to the next and only grows it', () => {
    const fast = psid(COPY_TABLE, STEADY);
    new DataView(fast.buffer).setUint32(0x12, 1);
    // LDA #$63; STA $DC04; LDA #$26; STA $DC05; RTS: two play calls a frame.
    fast.set([0xa9, 0x63, 0x8d, 0x04, 0xdc, 0xa9, 0x26, 0x8d, 0x05, 0xdc, 0x60], 0x7c);
    const rig = new Rig();
    const { deck } = rig.openDeck('a');
    const slotsMade = vi.spyOn(deck.player, 'createSavedState');
    const ringBytes = (): number => picture(rig, deck).output!.ringBytes;

    deck.putOpened(STILL_TIME, PLAIN);
    const small = ringBytes();
    slotsMade.mockClear();
    deck.putOpened(STEADY_TUNE, PLAIN);

    expect(ringBytes()).toBe(small);
    expect(slotsMade).not.toHaveBeenCalled();

    deck.putOpened(openTune(fast, 1), PLAIN);
    const grown = ringBytes();
    expect(grown).toBeGreaterThan(small);
    deck.putOpened(STILL_TIME, PLAIN);
    expect(ringBytes()).toBe(grown);
    rig.dispose();
  });

  it('keeps a smaller ring when made without loops, and rewinds on it', async () => {
    const rig = new Rig();
    const { deck: looping } = rig.openDeck('a');
    const bare = new Deck('b', rig.plugs, { syncWake: () => undefined }, { loops: false });
    bare.setOutput({ sink: new HoldingSink(), targetClockHz: null, lookaheadMs: 60 });

    looping.putOpened(STILL_TIME, PLAIN);
    bare.putOpened(STILL_TIME, PLAIN);

    const full = picture(rig, looping).output!;
    const small = picture(rig, bare).output!;
    expect(small.ringSlots).toBe(full.ringSlots);
    expect(small.ringBytes).toBeLessThan(full.ringBytes / 2);
    await bare.startAt(rig.time.ms + 20);
    bare.wake(rig.time.ms);
    bare.receive({ kind: 'speed', deck: 'b', value: 1.05 });
    await rig.microtasks();
    expect(picture(rig, bare).timing).toMatchObject({ rewinds: 1, ringShort: 0 });
    expect(rig.warnings).toEqual([]);
    bare.dispose();
    rig.dispose();
  });

  it('plays from where placeAt put it as a straight run does', async () => {
    const opened = openTune(psid(HEAVY), 1, { grid: { beatFrames: 40, beatOneFrame: 0 } });
    // Between two images, so frames are run in silence to reach it.
    const from = opened.images[1].frame + 3;
    const rig = new Rig();
    const { deck: straight } = rig.openDeck('a');
    const { deck: placed } = rig.openDeck('b');
    straight.putOpened(opened, PLAIN);
    placed.putOpened(opened, PLAIN);

    placed.placeAt(from);
    expect(placed.position).toBe(from);
    await straight.startAt(rig.time.ms + 20);
    await placed.startAt(rig.time.ms + 20);
    rig.advance(800);

    const expected = chipStates(rig.frames('a')).slice(from);
    const actual = chipStates(rig.frames('b')).slice(0, expected.length);
    expect(expected.length).toBeGreaterThan(5);
    expect(actual).toEqual(expected);
    expect(rig.frames('b')[0].frameNumber).toBe(from);
    rig.dispose();
  });
});
