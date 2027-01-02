import {
  buildSidDataPacket,
  createAsidSink,
  ASID_MSG_SID_DATA,
  type AsidSink,
  type MidiOutputPort,
} from '@sidablist/asid';
import { PAL_PHI2_HZ, milliseconds, type TimeSource } from '@sidablist/core';
import { describe, expect, it } from 'vitest';
import type { DeckCommand, JumpTarget } from '../messages/commands.js';
import { SETTING } from '../messages/setting-table.js';
import { Rig } from '../testing/harness.js';
import type { WireFrame } from '../testing/holding-sink.js';

/**
 * A deck on the real ASID sink, over a fake MIDI port. With no hold the sink keeps nothing back: a
 * frame handed to the port cannot be taken back, so `passedCount` is the number of deliveries, a
 * command lands on the next frame to render, and a rewind redoes nothing. With a hold, on a port
 * that cancels, it gives back what the port has not released, and the deck rewinds as it does on a
 * sink that holds frames. The conformance cases of the sink itself live with the sink; these are
 * about what the package puts on its wire.
 */

class FakePort implements MidiOutputPort {
  readonly portId = 'port-1';
  /** Cannot cancel, so every packet ever sent stays in `sent`, in order. */
  readonly supportsCancel = false;
  readonly sent: { readonly hex: string; readonly timestampMs: number | undefined }[] = [];

  send(bytes: Uint8Array, timestampMs?: number): void {
    this.sent.push({ hex: Array.from(bytes, hexByte).join(''), timestampMs });
  }

  cancelPending(): boolean {
    return false;
  }

  get dataPackets(): readonly { hex: string; timestampMs: number | undefined }[] {
    return this.sent.filter((packet) => packet.hex.startsWith('f02d' + hexByte(ASID_MSG_SID_DATA)));
  }
}

const hexByte = (value: number): string => value.toString(16).padStart(2, '0');

const LOOP: JumpTarget = { startFrame: 100, endFrame: 130, wraps: true };
const CUE: JumpTarget = { startFrame: 300, endFrame: null };
const TARGETS = [100, 300, 500];

/** Presses of the run, in milliseconds from the start: tempo, mutes, loops, a queue, a seek. */
const PRESSES: readonly (readonly [number, (deck: string) => DeckCommand])[] = [
  [200, (deck) => ({ kind: 'speed', deck, value: 1.3 })],
  [350, (deck) => ({ kind: 'setting', deck, setting: 1, value: 1 })],
  [500, (deck) => ({ kind: 'hot-cue', deck, target: LOOP })],
  [800, (deck) => ({ kind: 'hot-cue', deck, target: CUE })],
  [1300, (deck) => ({ kind: 'nudge', deck, amount: 0.05 })],
  [1500, (deck) => ({ kind: 'nudge', deck, amount: 0 })],
  [1700, (deck) => ({ kind: 'seek', deck, frame: 500 })],
  [2000, (deck) => ({ kind: 'hot-cue', deck, target: LOOP })],
  [2300, (deck) => ({ kind: 'stop-loop', deck })],
  [2500, (deck) => ({ kind: 'setting', deck, setting: 1, value: 0 })],
];
const RUN_MS = 3200;

interface Played {
  readonly rig: Rig;
  readonly port: FakePort;
  readonly sink: AsidSink;
}

async function start(): Promise<Played> {
  const rig = new Rig();
  const port = new FakePort();
  const sink = createAsidSink(port, { time: rig.time, scheduleAheadMs: milliseconds(15) });
  rig.addDeck('a', { sink: false });
  rig.dj.setOutput('a', { sink, targetClockHz: PAL_PHI2_HZ, lookaheadMs: 60 });
  await rig.load('a', 'still-time', { ends: 'paused' });
  rig.send({ kind: 'targets', deck: 'a', frames: TARGETS });
  await rig.settle();
  rig.send({ kind: 'play', deck: 'a' });
  await rig.settle();
  return { rig, port, sink };
}

describe('a deck on the real ASID sink', () => {
  it('takes commands, redoing nothing and neither losing nor repeating a frame on the wire', async () => {
    const pressed = await start();
    const { rig } = pressed;
    const sent: DeckCommand[] = [];
    const nextToRender: number[] = [];
    let at = 0;
    for (const [atMs, make] of PRESSES) {
      rig.advance(atMs - at);
      at = atMs;
      nextToRender.push(pressed.sink.passedCount());
      sent.push({ ...make('a'), pressedAtMs: rig.time.ms });
      rig.send(sent[sent.length - 1]);
      await rig.microtasks();
    }
    rig.advance(RUN_MS - at);

    const landings = sent.map((command) => {
      const landed = rig.landed().find((event) => event.command === command);
      if (landed === undefined) throw new Error(`the press of ${command.kind} never landed`);
      return landed;
    });
    // Every command lands on the next frame to render: the frame after the last one delivered.
    expect(landings.map((landed) => landed.frame)).toEqual(nextToRender);
    const delivered = pressed.sink.passedCount();
    expect(delivered).toBeGreaterThan(100);
    // Each delivery is one packet; the one more is the gate-off the paused load sent at once.
    expect(pressed.port.dataPackets.length).toBe(delivered + 1);
    expect(rig.picture().timing.rewoundFrames).toBe(0);
    expect(pressed.sink.passedCount()).toBe(delivered);
    expect(rig.warnings).toEqual([]);

    // A straight run, told every command at the frame it landed on before it renders, sends the same packets.
    const straight = await start();
    for (const landed of landings) {
      straight.rig.send({ ...landed.command, when: landed.fixed });
    }
    straight.rig.advance(RUN_MS);
    expect(straight.port.sent.length).toBe(pressed.port.sent.length);
    const firstDifference = pressed.port.sent.findIndex(
      (packet, i) =>
        packet.hex !== straight.port.sent[i].hex ||
        packet.timestampMs !== straight.port.sent[i].timestampMs,
    );
    expect(firstDifference, `packet ${firstDifference} of the run`).toBe(-1);

    rig.dispose();
    straight.rig.dispose();
  });
});

/** Cancels what it has not released: a packet leaves it once its timestamp has come, or at once. */
class CancellingPort implements MidiOutputPort {
  readonly portId = 'port-1';
  readonly supportsCancel = true;
  /** The data packets that left the port, in order. */
  readonly released: string[] = [];
  private pending: { readonly hex: string; readonly timestampMs: number }[] = [];

  constructor(private readonly time: TimeSource) {}

  send(bytes: Uint8Array, timestampMs?: number): void {
    this.release();
    const hex = Array.from(bytes, hexByte).join('');
    if (timestampMs !== undefined && timestampMs > this.time.now()) {
      this.pending.push({ hex, timestampMs });
    } else {
      this.leave(hex);
    }
  }

  cancelPending(): boolean {
    this.release();
    const cancelled = this.pending.length > 0;
    this.pending = [];
    return cancelled;
  }

  /** Lets out every pending packet whose timestamp has come. */
  release(): void {
    while (this.pending.length > 0 && this.pending[0].timestampMs <= this.time.now()) {
      this.leave(this.pending.shift()!.hex);
    }
  }

  private leave(hex: string): void {
    if (hex.startsWith('f02d' + hexByte(ASID_MSG_SID_DATA))) this.released.push(hex);
  }
}

const LOOKAHEAD_MS = 60;
const COMMAND_COUNT = 120;
const MUTES = [SETTING.VOICE_1_MUTE, SETTING.VOICE_2_MUTE, SETTING.VOICE_3_MUTE];

/** A small seeded random source, so every run presses the same moments. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 2 ** 32;
  };
}

/** Speeds, nudges, mutes, pauses and plays, each with the time to let pass before the next. */
function presses(seed: number): { readonly waitMs: number; readonly command: DeckCommand }[] {
  const next = random(seed);
  let playing = true;
  return Array.from({ length: COMMAND_COUNT }, () => {
    const waitMs = 5 * (1 + Math.floor(next() * 16));
    const pick = next();
    let command: DeckCommand;
    // A paused deck is soon played again, so most presses reach a playing one.
    if (!playing && pick < 0.6) {
      command = { kind: 'play', deck: 'a' };
      playing = true;
    } else if (pick < 0.3) {
      command = { kind: 'speed', deck: 'a', value: 0.7 + next() * 0.7 };
    } else if (pick < 0.5) {
      command = { kind: 'nudge', deck: 'a', amount: (Math.floor(next() * 3) - 1) * 0.05 };
    } else if (pick < 0.9 || !playing) {
      const setting = MUTES[Math.floor(next() * MUTES.length)];
      command = { kind: 'setting', deck: 'a', setting, value: next() < 0.5 ? 1 : 0 };
    } else {
      command = { kind: 'pause', deck: 'a' };
      playing = false;
    }
    return { waitMs, command };
  });
}

/** The packet the ASID sink sends for a frame the holding sink passed on. */
function packetOf(frame: Pick<WireFrame, 'registers' | 'values'>): string {
  const packet = buildSidDataPacket({
    count: frame.registers.length,
    registers: Uint8Array.from(frame.registers),
    values: Uint8Array.from(frame.values),
    offsetsUs: new Int32Array(frame.registers.length),
  });
  return Array.from(packet, hexByte).join('');
}

/** Loads and plays the tune on a rig whose deck `a` has its output, then makes every press. */
async function perform(rig: Rig, afterEachStep: () => void): Promise<void> {
  const step = (ms: number): void => {
    for (let passed = 0; passed < ms; passed += 5) {
      rig.advance(5);
      afterEachStep();
    }
  };
  // The holding sink learns the time from a tick, so it takes one before the first delivery.
  rig.tick();
  await rig.load('a', 'still-time', { ends: 'paused' });
  rig.send({ kind: 'play', deck: 'a' });
  await rig.settle();
  for (const { waitMs, command } of presses(20261231)) {
    step(waitMs);
    rig.send(command);
    await rig.settle();
  }
  step(200);
}

describe('a deck on an ASID sink that holds frames', () => {
  it('sends the packets it sends on a sink that holds them, with as many rewinds', async () => {
    const held = new Rig();
    held.addDeck('a', { lookaheadMs: LOOKAHEAD_MS });
    await perform(held, () => undefined);

    const rig = new Rig();
    const port = new CancellingPort(rig.time);
    const sink = createAsidSink(port, {
      time: rig.time,
      holdMs: milliseconds(LOOKAHEAD_MS),
      log: {
        warn: (message) => void rig.warnings.push(message),
        error: (message) => void rig.warnings.push(message),
      },
    });
    rig.addDeck('a', { sink: false });
    rig.dj.setOutput('a', { sink, targetClockHz: PAL_PHI2_HZ, lookaheadMs: LOOKAHEAD_MS });
    await perform(rig, () => port.release());

    const expected = (held.sinks.get('a')?.wire ?? [])
      .filter((event): event is WireFrame => event.kind === 'frame' || event.kind === 'now')
      .map(packetOf);
    expect(expected.length).toBeGreaterThan(200);
    const firstDifference = expected.findIndex((hex, i) => hex !== port.released[i]);
    expect(firstDifference, `packet ${firstDifference} of the run`).toBe(-1);
    expect(port.released.length).toBe(expected.length);

    const rewinds = held.picture().timing.rewinds;
    expect(rewinds).toBeGreaterThan(20);
    expect(rig.picture().timing.rewinds).toBe(rewinds);
    expect(rig.warnings).toEqual(held.warnings);

    held.dispose();
    rig.dispose();
  });
});
