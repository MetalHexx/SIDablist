import { createAsidSink } from '@sidablist/asid';
import { PAL_PHI2_HZ, milliseconds } from '@sidablist/core';
import { describe, expect, it } from 'vitest';
import type { Loadable } from '../deck/deck.js';
import type { DeckId } from '../messages/commands.js';
import { openTune } from '../open-tune.js';
import type { DeckOutput } from '../plugs.js';
import { Rig } from '../testing/harness.js';
import { psid } from '../testing/steady-tune.js';
import { WirePort, type WirePacket } from '../testing/wire-port.js';
import { MixDeck } from './mix-deck.js';

const AHEAD_MS = 15;
const LOOKAHEAD_MS = 60;
/** How far ahead of now a take-over is named: inside what the outgoing tune has already rendered. */
const LEAD_MS = 40;
const FIRST = 1;
const SECOND = 2;
const GATE_OFF = new Map([
  [4, 0],
  [11, 0],
  [18, 0],
]);
const PAL_CYCLES_PER_FRAME = 19656;

/**
 * A tune that shows on the wire which it is and how far it has got: every play call writes its
 * number to register 0, `mark` to register 1 and the three voices' gates on.
 */
function counting(mark: number, callsPerFrame = 1): Loadable {
  const bytes = psid([
    // INC $FB; LDA $FB; STA $D400; LDA #mark; STA $D401
    ...[0xe6, 0xfb, 0xa5, 0xfb, 0x8d, 0x00, 0xd4, 0xa9, mark, 0x8d, 0x01, 0xd4],
    // LDA #$41; STA $D404; STA $D40B; STA $D412; RTS
    ...[0xa9, 0x41, 0x8d, 0x04, 0xd4, 0x8d, 0x0b, 0xd4, 0x8d, 0x12, 0xd4, 0x60],
  ]);
  if (callsPerFrame > 1) {
    const latch = Math.floor(PAL_CYCLES_PER_FRAME / callsPerFrame) - 1;
    new DataView(bytes.buffer).setUint32(0x12, 1);
    // Init: LDA #lo; STA $DC04; LDA #hi; STA $DC05; RTS.
    bytes.set(
      [0xa9, latch & 0xff, 0x8d, 0x04, 0xdc, 0xa9, latch >> 8, 0x8d, 0x05, 0xdc, 0x60],
      0x7c,
    );
  }
  const opened = openTune(bytes, 1);
  return { opened, tune: `tune ${mark}`, trackLoop: null, grid: null, muted: false };
}

const intervalMs = (load: Loadable): number => load.opened.playIntervalUs / 1000;

function wired(rig: Rig, aheadMs = AHEAD_MS): { port: WirePort; output: DeckOutput } {
  const port = new WirePort(rig.time);
  const warn = (message: string): void => void rig.warnings.push(message);
  const sink = createAsidSink(port, {
    time: rig.time,
    scheduleAheadMs: milliseconds(aheadMs),
    holdMs: milliseconds(LOOKAHEAD_MS),
    log: { warn, error: warn },
  });
  return { port, output: { sink, targetClockHz: PAL_PHI2_HZ, lookaheadMs: LOOKAHEAD_MS } };
}

function mixDeck(rig: Rig, id: DeckId, output: DeckOutput): MixDeck {
  const mix = new MixDeck(id, rig.plugs, { syncWake: () => undefined });
  mix.setOutput(output);
  return mix;
}

/** A rig with one deck on one wire, `load` started on it now and played for `ms`. */
async function playing(
  load: Loadable,
  ms = 200,
  aheadMs = AHEAD_MS,
): Promise<{ rig: Rig; port: WirePort; mix: MixDeck }> {
  const rig = new Rig();
  const { port, output } = wired(rig, aheadMs);
  const mix = mixDeck(rig, 'a', output);
  await start(rig, mix, load, rig.time.ms);
  run(rig, ms, mix);
  return { rig, port, mix };
}

async function start(rig: Rig, mix: MixDeck, load: Loadable, dueMs: number): Promise<void> {
  mix.ready(load);
  await mix.startAt('next', dueMs);
}

function run(rig: Rig, ms: number, ...mixes: MixDeck[]): void {
  for (let passed = 0; passed < ms; passed += 5) {
    rig.time.ms += 5;
    for (const mix of mixes) mix.wake(rig.time.ms);
  }
}

const framesOf = (port: WirePort): WirePacket[] =>
  port.wire().filter((packet) => packet.kind === 'frame');
const kindsOf = (port: WirePort): WirePacket['kind'][] => port.wire().map((packet) => packet.kind);
const count = (packet: WirePacket): number | undefined => packet.registers.get(0);
const mark = (packet: WirePacket): number | undefined => packet.registers.get(1);
const of = (frames: readonly WirePacket[], which: number): WirePacket[] =>
  frames.filter((frame) => mark(frame) === which);

/** The play calls `frames` should be, when none is lost or repeated from call `from` on. */
const calls = (frames: readonly WirePacket[], from = 1): number[] =>
  frames.map((_, i) => (from + i) % 256);

/** The wire ends with the voices let go and the far end stopped; returns the last frame heard. */
function expectSilenced(port: WirePort): WirePacket {
  const [gateOff, stop] = port.wire().slice(-2);
  expect(gateOff.registers).toEqual(GATE_OFF);
  expect(stop.kind).toBe('stop');
  return framesOf(port).slice(-2)[0];
}

describe('a take-over', () => {
  it.each([
    ['in ordinary play', 1, 200, LEAD_MS],
    ['from a tune of 4 calls a frame', 4, 200, LEAD_MS],
    ['from a tune of 16 calls a frame', 16, 200, LEAD_MS],
    ['from a tune 50 ms old', 1, 50, LEAD_MS],
    ['named past what the tune has rendered', 1, 200, LOOKAHEAD_MS + 20],
    ['at this moment', 1, 200, 0],
    ['at this moment from a tune of 16 calls a frame', 16, 200, 0],
  ])('%s leaves no gap and sends no start', async (_, callsPerFrame, age, lead) => {
    const outgoing = counting(FIRST, callsPerFrame);
    const { rig, port, mix } = await playing(outgoing, age);
    const atMs = rig.time.ms + lead;

    await start(rig, mix, counting(SECOND), atMs);
    run(rig, 150, mix);

    const frames = framesOf(port);
    const first = frames.findIndex((frame) => mark(frame) === SECOND);
    expect(frames[first].stampMs).toBe(atMs + AHEAD_MS);
    expect(frames[first].registers.size).toBe(25);
    const gateOff = frames[first - 1];
    expect(gateOff.registers).toEqual(GATE_OFF);
    expect(atMs + AHEAD_MS - gateOff.stampMs).toBeGreaterThanOrEqual(10);
    const before = frames.slice(0, first - 1);
    expect(before.map(mark)).toEqual(before.map(() => FIRST));
    expect(before.map(count)).toEqual(calls(before));
    if (lead > 0) {
      // The gate-off takes the slot of the tune's own next frame.
      const last = before[before.length - 1];
      expect(gateOff.stampMs - last.stampMs).toBeCloseTo(intervalMs(outgoing), 6);
    }
    const after = frames.slice(first);
    expect(after.map(count)).toEqual(calls(after));
    expect(kindsOf(port).filter((kind) => kind !== 'frame')).toEqual(['type', 'start']);
    expect(kindsOf(port).slice(0, 2)).toEqual(['type', 'start']);
    expect(rig.warnings).toEqual([]);
    mix.dispose();
    rig.dispose();
  });

  it.each([
    ['none ahead, at this moment', 0, 0, 10],
    ['5 ms ahead, at this moment', 5, 0, 10],
    ['none ahead, named later', 0, LEAD_MS, LEAD_MS],
  ])(
    'on a sink scheduling %s, leaves the voices 10 ms to be let go',
    async (_, aheadMs, lead, onWireAfterMs) => {
      const { rig, port, mix } = await playing(counting(FIRST), 200, aheadMs);
      const calledAt = rig.time.ms;

      await start(rig, mix, counting(SECOND), calledAt + lead);
      run(rig, 150, mix);

      const frames = framesOf(port);
      const first = frames.findIndex((frame) => mark(frame) === SECOND);
      expect(frames[first].stampMs).toBe(calledAt + onWireAfterMs);
      expect(frames[first].registers.size).toBe(25);
      expect(frames[first - 1].registers).toEqual(GATE_OFF);
      expect(frames[first].stampMs - frames[first - 1].stampMs).toBeGreaterThanOrEqual(10);
      expect(frames.slice(first).map(count)).toEqual(calls(frames.slice(first)));
      expect(rig.warnings).toEqual([]);
      mix.dispose();
      rig.dispose();
    },
  );

  it('serves six tunes in turn on one pair of decks', async () => {
    const { rig, port, mix } = await playing(counting(1), 100);
    const moments: number[] = [];

    for (let which = 2; which <= 6; which++) {
      mix.ready(counting(which));
      expect(rig.ofKind('picture').map((p) => p.tune?.tune)).not.toContain(`tune ${which}`);
      moments.push(rig.time.ms + LEAD_MS);
      await mix.startAt('next', moments[moments.length - 1]);
      run(rig, 100, mix);
      expect(rig.ofKind('picture').pop()?.tune?.tune).toBe(`tune ${which}`);
    }

    const runs: WirePacket[][] = [[]];
    for (const frame of framesOf(port)) {
      if (frame.registers.size === 3) runs.push([]);
      else runs[runs.length - 1].push(frame);
    }
    expect(runs.map((frames) => mark(frames[0]))).toEqual([1, 2, 3, 4, 5, 6]);
    for (const frames of runs) {
      expect(new Set(frames.map(mark)).size).toBe(1);
      expect(frames.map(count)).toEqual(calls(frames));
      expect(frames[0].registers.size).toBe(25);
    }
    expect(runs.slice(1).map((frames) => frames[0].stampMs)).toEqual(
      moments.map((moment) => moment + AHEAD_MS),
    );
    expect(kindsOf(port).filter((kind) => kind !== 'frame')).toEqual(['type', 'start']);
    expect(rig.warnings).toEqual([]);
    mix.dispose();
    rig.dispose();
  });

  it('keeps what the sink holds of the outgoing tune when the new one takes frames back', async () => {
    const incoming = counting(SECOND);
    const { rig, port, mix } = await playing(counting(FIRST));
    const atMs = rig.time.ms + LEAD_MS;
    await start(rig, mix, incoming, atMs);

    mix.playing!.receive({ kind: 'speed', deck: 'a', value: 1.25 });
    await rig.microtasks();
    run(rig, 150, mix);

    const frames = framesOf(port);
    const first = frames.findIndex((frame) => mark(frame) === SECOND);
    expect(frames[first].stampMs).toBe(atMs + AHEAD_MS);
    expect(frames[first - 1].registers).toEqual(GATE_OFF);
    const before = frames.slice(0, first - 1);
    expect(before.map(count)).toEqual(calls(before));
    const after = frames.slice(first);
    expect(after.map(count)).toEqual(calls(after));
    expect(after[1].stampMs - after[0].stampMs).toBeCloseTo(intervalMs(incoming) / 1.25, 6);
    mix.dispose();
    rig.dispose();
  });

  it('plays the tune in the deck again from the top, and keeps the readied one', async () => {
    const { rig, port, mix } = await playing(counting(FIRST));
    mix.ready(counting(SECOND));
    const again = rig.time.ms + LEAD_MS;
    await mix.startAt('top', again);
    run(rig, 100, mix);
    const next = rig.time.ms + LEAD_MS;
    await mix.startAt('next', next, 10);
    run(rig, 100, mix);

    const frames = framesOf(port);
    const restarted = frames.findIndex((frame, i) => i > 0 && frame.stampMs === again + AHEAD_MS);
    expect(frames[restarted - 1].registers).toEqual(GATE_OFF);
    expect([mark(frames[restarted]), count(frames[restarted])]).toEqual([FIRST, 1]);
    expect(frames[restarted].registers.size).toBe(25);
    const entered = of(frames, SECOND)[0];
    expect([entered.stampMs, count(entered)]).toEqual([next + AHEAD_MS, 11]);
    expect(rig.warnings).toEqual([]);
    mix.dispose();
    rig.dispose();
  });

  it('named for before the one still to sound comes in at that moment', async () => {
    const { rig, port, mix } = await playing(counting(FIRST));
    const atMs = rig.time.ms + LEAD_MS;
    await start(rig, mix, counting(SECOND), atMs);
    run(rig, 10, mix);

    await start(rig, mix, counting(3), rig.time.ms);
    run(rig, 150, mix);

    const frames = framesOf(port);
    expect(of(frames, SECOND)).toEqual([]);
    expect(of(frames, 3)[0].stampMs).toBe(atMs + AHEAD_MS);
    const outgoing = of(frames, FIRST);
    expect(outgoing.map(count)).toEqual(calls(outgoing));
    mix.dispose();
    rig.dispose();
  });
});

describe('a held deck', () => {
  it.each([1, 4])(
    'carries on with the frame after the last one heard, at %i calls a frame',
    async (callsPerFrame) => {
      const { rig, port, mix } = await playing(counting(FIRST, callsPerFrame));

      mix.hold('paused');
      run(rig, 500, mix);
      const heard = expectSilenced(port);
      const sent = framesOf(port).length;
      const atMs = rig.time.ms + 20;
      await mix.startAt('here', atMs);
      run(rig, 100, mix);

      const resumed = framesOf(port).slice(sent);
      expect(resumed[0].stampMs).toBe(atMs + AHEAD_MS);
      expect(resumed[0].registers.size).toBe(25);
      expect(resumed.map(count)).toEqual(calls(resumed, count(heard)! + 1));
      expect(rig.warnings).toEqual([]);
      mix.dispose();
      rig.dispose();
    },
  );

  it('paused before a take-over sounds is left at the first frame of the new tune', async () => {
    const { rig, port, mix } = await playing(counting(FIRST));
    await start(rig, mix, counting(SECOND), rig.time.ms + 80);
    run(rig, 30, mix);

    mix.hold('paused');
    run(rig, 200, mix);
    expectSilenced(port);
    expect(of(framesOf(port), SECOND)).toEqual([]);
    await mix.startAt('here', rig.time.ms + 20);
    run(rig, 100, mix);

    const incoming = of(framesOf(port), SECOND);
    expect(incoming[0].registers.size).toBe(25);
    expect(incoming.map(count)).toEqual(calls(incoming));
    mix.dispose();
    rig.dispose();
  });

  it('says whether it is paused or stopped', async () => {
    const { rig, mix } = await playing(counting(FIRST));
    const transport = (): string | undefined => rig.ofKind('picture').pop()?.transport;

    mix.hold('stopped');
    expect(transport()).toBe('stopped');
    mix.hold('paused');
    expect(transport()).toBe('paused');
    mix.hold('stopped');
    await mix.startAt('here', rig.time.ms + 20);
    expect(transport()).toBe('playing');
    mix.dispose();
    rig.dispose();
  });

  it('silenced at once carries on from where it was last heard', async () => {
    const { rig, port, mix } = await playing(counting(FIRST));

    mix.silence();
    run(rig, 200, mix);
    const heard = expectSilenced(port);
    const sent = framesOf(port).length;
    await mix.startAt('here', rig.time.ms + 20);
    run(rig, 100, mix);

    expect(count(framesOf(port)[sent])).toBe(count(heard)! + 1);
    mix.dispose();
    rig.dispose();
  });

  it('ejected is empty and sends nothing more', async () => {
    const { rig, port, mix } = await playing(counting(FIRST));

    mix.eject();
    run(rig, 200, mix);

    expectSilenced(port);
    expect(rig.ofKind('picture').pop()?.transport).toBe('empty');
    expect(rig.warnings).toEqual([]);
    mix.dispose();
    rig.dispose();
  });
});

describe('a tune moved while it plays', () => {
  it('takes up on the new output at the first frame the old one never played', async () => {
    const load = counting(FIRST);
    const { rig, port, mix } = await playing(load);
    const second = wired(rig);

    const tune = mix.lift()!;
    mix.setOutput(second.output);
    mix.setDown(tune);
    const heard = expectSilenced(port);
    run(rig, 100, mix);

    expect(kindsOf(second.port).slice(0, 3)).toEqual(['type', 'start', 'frame']);
    const moved = framesOf(second.port);
    expect(moved[0].registers.size).toBe(25);
    expect(moved[0].stampMs).toBeCloseTo(heard.stampMs + intervalMs(load), 6);
    expect(moved.map(count)).toEqual(calls(moved, count(heard)! + 1));
    expect(rig.warnings).toEqual([]);
    mix.dispose();
    rig.dispose();
  });

  it('can be moved before the take-over that brought it has sounded', async () => {
    const { rig, port, mix } = await playing(counting(FIRST));
    const second = wired(rig);
    const atMs = rig.time.ms + LEAD_MS;
    await start(rig, mix, counting(SECOND), atMs);
    run(rig, 10, mix);

    mix.setOutput(second.output);
    run(rig, 100, mix);

    expectSilenced(port);
    expect(of(framesOf(port), SECOND)).toEqual([]);
    const moved = framesOf(second.port);
    expect([mark(moved[0]), moved[0].stampMs]).toEqual([SECOND, atMs + AHEAD_MS]);
    expect(moved[0].registers.size).toBe(25);
    expect(moved.map(count)).toEqual(calls(moved));
    expect(rig.warnings).toEqual([]);
    mix.dispose();
    rig.dispose();
  });

  it('changes places with another in one step', async () => {
    const rig = new Rig();
    const wires = [wired(rig), wired(rig)];
    const a = mixDeck(rig, 'a', wires[0].output);
    const b = mixDeck(rig, 'b', wires[1].output);
    await start(rig, a, counting(FIRST), rig.time.ms);
    await start(rig, b, counting(SECOND), rig.time.ms);
    run(rig, 200, a, b);

    const fromA = a.lift()!;
    const fromB = b.lift()!;
    const heard = wires.map(({ port }) => expectSilenced(port));
    const sent = wires.map(({ port }) => framesOf(port).length);
    a.setDown(fromB);
    b.setDown(fromA);
    run(rig, 100, a, b);

    const [onA, onB] = wires.map(({ port }, i) => framesOf(port).slice(sent[i]));
    expect([mark(onA[0]), onA[0].registers.size]).toEqual([SECOND, 25]);
    expect([mark(onB[0]), onB[0].registers.size]).toEqual([FIRST, 25]);
    expect(onA.map(count)).toEqual(calls(onA, count(heard[1])! + 1));
    expect(onB.map(count)).toEqual(calls(onB, count(heard[0])! + 1));
    expect(rig.ofKind('picture', 'a').pop()?.tune?.tune).toBe(`tune ${SECOND}`);
    expect(rig.ofKind('picture', 'b').pop()?.tune?.tune).toBe(`tune ${FIRST}`);
    expect(rig.warnings).toEqual([]);
    a.dispose();
    b.dispose();
    rig.dispose();
  });
});
