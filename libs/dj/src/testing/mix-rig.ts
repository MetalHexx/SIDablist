import type { HeldGrid } from '@sidablist/analysis';
import { createAsidSink } from '@sidablist/asid';
import { PAL_PHI2_HZ, milliseconds } from '@sidablist/core';
import { createInlineHeavyWork } from '../heavy-work/inline.js';
import type { DeckId, TrackLoop } from '../messages/commands.js';
import type { DjReport } from '../messages/reports.js';
import type { MixCommand, StartFrom, TempoRatio } from '../mix/commands.js';
import { createMixDj } from '../mix/mix-dj.js';
import type { MixDeckPicture, MixPicture, MixStarted } from '../mix/reports.js';
import { openTune, type OpenedTune } from '../open-tune.js';
import type { DeckOutput, Heard, MixDj } from '../plugs.js';
import { FakeTime, ManualWake } from './harness.js';
import { psid } from './steady-tune.js';
import { WirePort, type WirePacket } from './wire-port.js';

export const AHEAD_MS = 15;
export const LOOKAHEAD_MS = 60;
/** The three voices' control registers, whose low bit is the gate. */
const CONTROL_REGISTERS = [4, 11, 18];

/**
 * Spec-only. A tune that shows on the wire which it is and how far it has got: every play call
 * writes a counter to register 0, `mark` to register 1 and the three voices' gates on.
 */
export function counting(mark: number): OpenedTune {
  return openTune(
    psid([
      // INC $FB; LDA $FB; STA $D400; LDA #mark; STA $D401
      ...[0xe6, 0xfb, 0xa5, 0xfb, 0x8d, 0x00, 0xd4, 0xa9, mark, 0x8d, 0x01, 0xd4],
      // LDA #$41; STA $D404; STA $D40B; STA $D412; RTS
      ...[0xa9, 0x41, 0x8d, 0x04, 0xd4, 0x8d, 0x0b, 0xd4, 0x8d, 0x12, 0xd4, 0x60],
    ]),
    1,
  );
}

/** Spec-only. As `counting`, until play call `calls`, which never returns. */
export function hanging(mark: number, calls: number): OpenedTune {
  return openTune(
    psid([
      // INC $FB; LDA $FB; CMP #calls; BCC +3; JMP $1018
      ...[0xe6, 0xfb, 0xa5, 0xfb, 0xc9, calls, 0x90, 0x03, 0x4c, 0x18, 0x10],
      // STA $D400; LDA #mark; STA $D401; LDA #$41; STA $D404; RTS
      ...[0x8d, 0x00, 0xd4, 0xa9, mark, 0x8d, 0x01, 0xd4, 0xa9, 0x41, 0x8d, 0x04, 0xd4, 0x60],
    ]),
    1,
  );
}

/** Spec-only. A wire port that can be made to fail every send. */
export class BreakablePort extends WirePort {
  broken = false;

  override send(bytes: Uint8Array, timestampMs?: number): void {
    if (this.broken) throw new Error('the port is gone');
    super.send(bytes, timestampMs);
  }
}

export interface Wire {
  readonly port: BreakablePort;
  readonly output: DeckOutput;
}

const tuneName = (mark: number): string => `tune ${mark}`;

/** Spec-only. The tag a rig readies tune `mark` under. */
export const tagOf = (mark: number): string => `tag ${mark}`;

/**
 * Spec-only: a mix desk on a fake time and a manual wake, with real ASID sinks over fake ports and
 * tunes opened from `counting`. `run` moves time on and fires the wake while it runs.
 */
export class MixRig {
  readonly time = new FakeTime();
  readonly wake = new ManualWake();
  readonly pictures: MixPicture[] = [];
  readonly starteds: MixStarted[] = [];
  readonly reports: DjReport[] = [];
  readonly warnings: string[] = [];
  readonly fetches: string[] = [];
  readonly wires = new Map<DeckId, Wire>();
  readonly dj: MixDj;
  /** Whether pictures and updates are kept; a spec that measures allocation turns it off. */
  keeping = true;
  private readonly tunes = new Map<string, OpenedTune>();
  private readonly held = new Map<string, Promise<OpenedTune>>();

  constructor(options: { readonly loops?: boolean } = {}) {
    const inline = createInlineHeavyWork();
    this.dj = createMixDj({
      time: this.time,
      wake: this.wake,
      heavyWork: inline,
      fetchTune: () => Promise.reject(new Error('the mix loads no tune')),
      fetchOpened: (tune) => this.fetch(tune),
      report: (message) => {
        if (this.keeping) {
          this.reports.push(message.kind === 'update' ? { ...message } : message);
        }
      },
      mixReport: (message) => {
        if (message.kind === 'mix') this.pictures.push(message);
        else this.starteds.push(message);
      },
      log: {
        warn: (message) => void this.warnings.push(message),
        error: (message) => void this.warnings.push(message),
      },
      ...(options.loops === undefined ? {} : { loops: options.loops }),
    });
  }

  private fetch(tune: string): Promise<OpenedTune> {
    this.fetches.push(tune);
    const held = this.held.get(tune);
    if (held !== undefined) return held;
    const opened = this.tunes.get(tune);
    return opened === undefined ? Promise.reject(new Error(`no ${tune}`)) : Promise.resolve(opened);
  }

  /** Makes `opened` what `ready` of tune `mark` gets. */
  give(mark: number, opened: OpenedTune = counting(mark)): void {
    this.tunes.set(tuneName(mark), opened);
  }

  /** Keeps tune `mark` from opening until the returned handle resolves or fails it. */
  holdOpen(mark: number): { release(): void; fail(): void } {
    let release!: () => void;
    let fail!: () => void;
    const name = tuneName(mark);
    this.held.set(
      name,
      new Promise<OpenedTune>((resolve, reject) => {
        release = () => resolve(this.tunes.get(name) ?? counting(mark));
        fail = () => reject(new Error(`no ${name}`));
      }),
    );
    return { release: () => release(), fail: () => fail() };
  }

  wire(): Wire {
    const port = new BreakablePort(this.time);
    const warn = (message: string): void => void this.warnings.push(message);
    const sink = createAsidSink(port, {
      time: this.time,
      scheduleAheadMs: milliseconds(AHEAD_MS),
      holdMs: milliseconds(LOOKAHEAD_MS),
      log: { warn, error: warn },
    });
    return { port, output: { sink, targetClockHz: PAL_PHI2_HZ, lookaheadMs: LOOKAHEAD_MS } };
  }

  /** Adds each deck, on a wire of its own. */
  add(...ids: DeckId[]): void {
    for (const id of ids) {
      this.dj.send({ kind: 'add-deck', deck: id });
      const wire = this.wire();
      this.wires.set(id, wire);
      this.dj.setOutput(id, wire.output);
    }
  }

  port(id: DeckId): BreakablePort {
    return this.wires.get(id)!.port;
  }

  output(id: DeckId): DeckOutput {
    return this.wires.get(id)!.output;
  }

  mix(command: MixCommand): void {
    this.dj.mix(command);
  }

  ready(
    deck: DeckId,
    mark: number,
    extra: {
      readonly trackLoop?: TrackLoop;
      readonly tag?: string;
      readonly grid?: HeldGrid;
      readonly ratio?: TempoRatio;
    } = {},
  ): void {
    if (!this.tunes.has(tuneName(mark))) this.give(mark);
    this.mix({
      kind: 'ready',
      deck,
      tag: extra.tag ?? tagOf(mark),
      tune: tuneName(mark),
      subtune: 1,
      trackLoop: extra.trackLoop ?? null,
      grid: extra.grid ?? null,
      ratio: extra.ratio ?? null,
    });
  }

  /** Starts the decks named together, at once. */
  start(...starts: readonly (readonly [DeckId, StartFrom])[]): void {
    this.startOn(0, ...starts);
  }

  /** Starts the decks named together, on a line of `beats`. */
  startOn(beats: number, ...starts: readonly (readonly [DeckId, StartFrom])[]): void {
    this.mix({ kind: 'start', starts: starts.map(([deck, from]) => ({ deck, from })), beats });
  }

  /** Readies tune `mark` on the deck, starts it and plays it for `ms`. */
  async play(deck: DeckId, mark: number, ms = 200): Promise<void> {
    this.ready(deck, mark);
    await this.settle();
    this.start([deck, 'next']);
    await this.settle();
    await this.run(ms);
  }

  /** Lets every promise in flight settle. */
  async settle(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  /**
   * Moves time on by `ms` in steps, firing the wake at each. Each wake is a turn of its own, as a
   * host's is, so what one sets off has settled before the next.
   */
  async run(ms: number, stepMs = 5): Promise<void> {
    await this.settle();
    for (let passed = 0; passed < ms; passed += stepMs) {
      this.time.ms += stepMs;
      this.wake.fire();
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    await this.settle();
  }

  /** The latest picture. */
  picture(): MixPicture {
    return this.pictures[this.pictures.length - 1];
  }

  deck(id: DeckId): MixDeckPicture {
    const found = this.picture().decks.find((deck) => deck.deck === id);
    if (found === undefined) throw new Error(`no deck ${id} in the picture`);
    return found;
  }

  heard(id: DeckId, atMs = this.time.ms): Heard | null {
    const into: Heard = { tag: '', frame: -1, lap: -1, framesPerMs: -1 };
    return this.dj.heardAt(id, atMs, into) ? into : null;
  }

  dispose(): void {
    this.dj.dispose();
  }
}

/** The frames a tune made, which leaves out the gate-off frames: they write the three gates only. */
export const framesOf = (port: WirePort): WirePacket[] =>
  port.wire().filter((packet) => packet.kind === 'frame' && packet.registers.has(1));

/** The tune a frame is of, and the play call it is. */
export const markOf = (packet: WirePacket): number | undefined => packet.registers.get(1);
export const countOf = (packet: WirePacket): number | undefined => packet.registers.get(0);

/** Whether the chip behind the port is left with a voice's gate open. */
export function gateOpen(port: WirePort): boolean {
  const gates = new Map<number, number>();
  for (const packet of port.wire()) {
    if (packet.kind === 'start' || packet.kind === 'stop') gates.clear();
    for (const register of CONTROL_REGISTERS) {
      const value = packet.registers.get(register);
      if (value !== undefined) gates.set(register, value & 1);
    }
  }
  return [...gates.values()].some((gate) => gate === 1);
}
