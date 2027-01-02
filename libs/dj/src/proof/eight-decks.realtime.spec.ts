import os from 'node:os';
import type { HeldGrid } from '@sidablist/analysis';
import { createAsidSink, type MidiOutputPort } from '@sidablist/asid';
import {
  PAL_PHI2_HZ,
  frames,
  milliseconds,
  replayToFrame,
  type ReplayResponse,
  type TimeSource,
} from '@sidablist/core';
import { createFakeMidiSystem, type NodeMidiPort } from '@sidablist/node-midi';
import { afterEach, describe, expect, it } from 'vitest';
import { STILL_TIME_BASE64 } from '../__fixtures__/still-time.js';
import { INSID3_OUT_BASE64 } from '../__fixtures__/insid3-out.js';
import { decodeBundledTune } from '../__fixtures__/index.js';
import { createInlineHeavyWork } from '../heavy-work/inline.js';
import type { DeckId, TrackLoop } from '../messages/commands.js';
import type { StartFrom } from '../mix/commands.js';
import { createMixDj } from '../mix/mix-dj.js';
import type { MixPicture, MixStarted } from '../mix/reports.js';
import { openTune, type OpenedTune } from '../open-tune.js';
import type { HeavyWork, MixDj, Wake } from '../plugs.js';
import { psid } from '../testing/steady-tune.js';

/**
 * Eight decks on real time through everything the mix desk does with them, over what runs in
 * production but the hardware: eight real release threads (on node-midi's fake outputs), the real
 * clock and a timer wake.
 */

const AHEAD_MS = 15;
const HOLD_MS = 60;
const LOOKAHEAD_MS = 60;
const DECKS: readonly DeckId[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

const STEP_MS = 1_500;
/** Times the four steps come round. */
const ROUNDS = 3;
const DRAG_MS = 5_000;
const DRAG_EVERY_MS = 20;
const LINE_BEATS = 2;

// A CI runner stalls threads far longer than a desktop does, and cannot raise its priority.
const CI = process.env.CI !== undefined;
const LATE_AFTER_MS = 5;
const MAX_LATE_RELEASES = CI ? 25 : 0;
/** How many of its tune's frames a start may be out by. */
const START_WITHIN_FRAMES = CI ? 3 : 1;

const time: TimeSource = { now: () => milliseconds(performance.now()) };

// ---------------------------------------------------------------------------------------------
// Tunes

/** INC $FB; LDA $FB; STA $D400; LDA #mark; STA $D401; LDA #$41; STA $D404 */
const sound = (mark: number): number[] => [
  ...[0xe6, 0xfb, 0xa5, 0xfb, 0x8d, 0x00, 0xd4, 0xa9, mark, 0x8d, 0x01, 0xd4],
  ...[0xa9, 0x41, 0x8d, 0x04, 0xd4],
];

const simple = (): Uint8Array => psid([...sound(1), 0x60]);

/** About 36,000 cycles a call: 28 times round a loop of 256. */
const heavy = (): Uint8Array =>
  psid([
    ...sound(2),
    // LDX #28; LDY #0; DEY; BNE -3; DEX; BNE -8; RTS
    ...[0xa2, 0x1c, 0xa0, 0x00, 0x88, 0xd0, 0xfd, 0xca, 0xd0, 0xf8, 0x60],
  ]);

/** Plays 4 times a frame: CIA timed, with timer A set by its init. */
const quad = (): Uint8Array => {
  const bytes = psid([...sound(3), 0x60]);
  // The speed word's bit for the first subtune.
  new DataView(bytes.buffer).setUint32(0x12, 1);
  // LDA #$31; STA $DC04; LDA #$13; STA $DC05; RTS, in place of the init.
  bytes.set([0xa9, 0x31, 0x8d, 0x04, 0xdc, 0xa9, 0x13, 0x8d, 0x05, 0xdc, 0x60], 0x7c);
  return bytes;
};

interface Tune {
  readonly name: string;
  readonly opened: OpenedTune;
  readonly grid: HeldGrid | null;
  /** Null for a tune with no end known. */
  readonly trackLoop: TrackLoop | null;
}

/** A tune opened with everything a deck needs of it, so that nothing is replayed while it plays. */
function tune(
  name: string,
  bytes: Uint8Array,
  grid: HeldGrid | null,
  loop: { readonly start: number; readonly period: number } | null,
): Tune {
  const opened = openTune(bytes, 1, { grid });
  if (loop === null) return { name, opened, grid, trackLoop: null };
  const muted = [false, false, false];
  const start = frames(loop.start);
  const loopStart = replayToFrame(opened.file, 1, start, muted, opened.images[0]);
  return {
    name,
    opened: { ...opened, loopStart },
    grid,
    trackLoop: { loopStartFrame: loop.start, loopPeriodFrames: loop.period, endedAtFrame: null },
  };
}

/** Each deck's tune, all at about 125 BPM. */
function tunesByDeck(): ReadonlyMap<DeckId, Tune> {
  const stillTime = decodeBundledTune(STILL_TIME_BASE64);
  const insid3 = decodeBundledTune(INSID3_OUT_BASE64);
  const beat = { beatFrames: 24, beatOneFrame: 0 };
  const doubled = { beatFrames: 48, beatOneFrame: 5 };
  const looped = tune('still time', stillTime, beat, { start: 192, period: 384 });
  const unended = tune('insid3 out', insid3, doubled, null);
  return new Map<DeckId, Tune>([
    ['a', looped],
    ['b', unended],
    ['c', tune('heavy', heavy(), { beatFrames: 24, beatOneFrame: 7 }, { start: 96, period: 192 })],
    ['d', tune('quad', quad(), { beatFrames: 96, beatOneFrame: 0 }, null)],
    ['e', looped],
    ['f', unended],
    ['g', tune('beatless', simple(), null, { start: 50, period: 100 })],
    ['h', tune('still time, no end', stillTime, { beatFrames: 24, beatOneFrame: 11 }, null)],
  ]);
}

// ---------------------------------------------------------------------------------------------
// The host

/** The release thread's port, keeping when each stamp was released and how late. */
class TappedPort implements MidiOutputPort {
  /** When the packet of each stamp was released. */
  readonly released = new Map<number, number>();
  readonly lateMs: number[] = [];

  constructor(private readonly port: NodeMidiPort) {}

  get portId(): string | null {
    return this.port.portId;
  }

  get supportsCancel(): boolean {
    return this.port.supportsCancel;
  }

  get dropped(): number {
    return this.port.dropped;
  }

  send(bytes: Uint8Array, timestampMs?: number): void {
    this.port.send(bytes, timestampMs);
  }

  cancelPending(): boolean {
    return this.port.cancelPending();
  }

  drain(): void {
    this.port.drainReleases((stampMs, releasedAtMs) => {
      this.released.set(stampMs, releasedAtMs);
      this.lateMs.push(releasedAtMs - stampMs);
    });
  }
}

/** A `setTimeout` wake set against its own grid, which keeps the longest a wake held the thread. */
function timerWake(): Wake & { worstMs: number } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let run = 0;
  const stop = (): void => {
    run++;
    clearTimeout(timer);
  };
  const wake = {
    worstMs: 0,
    start(periodUs: number, onWake: () => void): void {
      stop();
      const mine = run;
      const periodMs = periodUs / 1000;
      let slot = performance.now() + periodMs;
      const fire = (): void => {
        const wokenMs = performance.now();
        onWake();
        wake.worstMs = Math.max(wake.worstMs, performance.now() - wokenMs);
        if (mine !== run) return;
        do slot += periodMs;
        while (slot <= performance.now());
        timer = setTimeout(fire, slot - performance.now());
      };
      timer = setTimeout(fire, periodMs);
    },
    stop,
  };
  return wake;
}

/** A replay that is never answered: one run inline would hold the thread the starts are timed on. */
const heavyWork: HeavyWork = {
  replayRunner: () => ({
    run: () => new Promise<ReplayResponse>(() => undefined),
    dispose: () => undefined,
  }),
  scanner: createInlineHeavyWork().scanner,
};

/** Raises this process's priority, as far as it is let; returns what puts it back. */
function raisePriority(): () => void {
  const before = os.getPriority();
  try {
    os.setPriority(os.constants.priority.PRIORITY_HIGH);
  } catch {
    // Refused: the run is timed at the priority it has.
    return () => undefined;
  }
  return () => os.setPriority(before);
}

let dj: MixDj | null = null;
let restorePriority: (() => void) | null = null;
const opened: NodeMidiPort[] = [];

afterEach(async () => {
  dj?.dispose();
  dj = null;
  await Promise.all(opened.splice(0).map((port) => port.close()));
  restorePriority?.();
  restorePriority = null;
});

// ---------------------------------------------------------------------------------------------

interface Asked {
  readonly tag: string;
  readonly deck: DeckId;
  readonly how: string;
  readonly frameMs: number;
}

describe('eight decks on real time, over the real release threads', { timeout: 90_000 }, () => {
  it('releases every frame on time and brings every start in on its line', async () => {
    const tunes = tunesByDeck();
    const byName = new Map([...tunes.values()].map((entry) => [entry.name, entry]));
    restorePriority = raisePriority();

    const system = createFakeMidiSystem(DECKS.map((name) => ({ name })));
    const warnings: string[] = [];
    const warn = (message: string): void => void warnings.push(message);
    const starteds: MixStarted[] = [];
    let picture: MixPicture | null = null;
    const wake = timerWake();
    const desk = createMixDj({
      time,
      wake,
      heavyWork,
      fetchTune: () => Promise.reject(new Error('the mix loads no tune')),
      fetchOpened: (name) => Promise.resolve(byName.get(name)!.opened),
      report: () => undefined,
      mixReport: (message) => {
        if (message.kind === 'mix') picture = message;
        else starteds.push(message);
      },
      log: { warn, error: warn },
    });
    dj = desk;

    const ports = new Map<DeckId, TappedPort>();
    for (const deck of DECKS) {
      const port = await system.open(deck, { time });
      opened.push(port);
      const tapped = new TappedPort(port);
      ports.set(deck, tapped);
      const sink = createAsidSink(tapped, {
        time,
        scheduleAheadMs: milliseconds(AHEAD_MS),
        holdMs: milliseconds(HOLD_MS),
        log: { warn, error: warn },
      });
      desk.send({ kind: 'add-deck', deck });
      desk.setOutput(deck, { sink, targetClockHz: PAL_PHI2_HZ, lookaheadMs: LOOKAHEAD_MS });
      desk.mix({ kind: 'follow', deck, on: true });
    }
    desk.mix({ kind: 'auto-lead', on: true });

    /** Reads every release until `ms`, on the time source's timeline. */
    const readUntil = async (ms: number): Promise<void> => {
      for (;;) {
        for (const port of ports.values()) port.drain();
        if (performance.now() >= ms) return;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    };

    const asked: Asked[] = [];
    /** Readies each deck's own tune and starts them together. */
    const start = (how: string, beats: number, decks: readonly DeckId[]): void => {
      const starts: { deck: DeckId; from: StartFrom }[] = [];
      for (const deck of decks) {
        const { name, grid, trackLoop, opened: ready } = tunes.get(deck)!;
        const tag = `${name} #${asked.length + 1}`;
        asked.push({ tag, deck, how, frameMs: ready.playIntervalUs / 1000 });
        desk.mix({
          kind: 'ready',
          deck,
          tag,
          tune: name,
          subtune: 1,
          trackLoop,
          grid,
          ratio: null,
        });
        starts.push({ deck, from: 'next' });
      }
      desk.mix({ kind: 'start', starts, beats });
    };

    let stepEndsMs = performance.now();
    const step = async (): Promise<void> => {
      stepEndsMs += STEP_MS;
      await readUntil(stepEndsMs);
    };

    start('with nothing playing', 0, DECKS);
    await step();
    for (let round = 0; round < ROUNDS; round++) {
      const deck = (offset: number): DeckId => DECKS[(round + offset) % DECKS.length];
      start('a take-over on a line', LINE_BEATS, [deck(0)]);
      await step();
      start('a take-over at once', 0, [deck(3)]);
      await step();
      desk.mix({ kind: 'hand-over', moves: [{ from: deck(1), to: deck(5) }] });
      await step();
      start('all eight on a line', LINE_BEATS, DECKS);
      await step();
    }

    const draggedFromMs = performance.now();
    for (let at = 0; at < DRAG_MS; at += DRAG_EVERY_MS) {
      desk.mix({ kind: 'tempo', bpm: 125 + 8 * Math.sin(at / 400) });
      await readUntil(draggedFromMs + at + DRAG_EVERY_MS);
    }
    // Long enough for what was rendered last to be released and read.
    await readUntil(performance.now() + LOOKAHEAD_MS + AHEAD_MS + 100);

    const problems: string[] = [];
    let worstStartMs = 0;
    const heard = new Map(starteds.map((started) => [started.tag, started]));
    for (const { tag, deck, how, frameMs } of asked) {
      const name = `'${tag}' on deck ${deck}, ${how}`;
      const started = heard.get(tag);
      if (started === undefined) {
        problems.push(`${name}: no started`);
        continue;
      }
      const { released } = ports.get(deck)!;
      const { atMs, beatAtMs, lineAtMs } = started;
      const withinMs = START_WITHIN_FRAMES * frameMs;
      if (!released.has(atMs)) problems.push(`${name}: no release at its first frame's stamp`);
      const stampMs = beatAtMs ?? atMs;
      const releasedAtMs = released.get(stampMs);
      if (releasedAtMs === undefined) {
        problems.push(`${name}: no release at its beat's stamp`);
        continue;
      }
      const meantMs = lineAtMs ?? stampMs;
      if (Math.abs(stampMs - meantMs) > withinMs) {
        problems.push(`${name}: stamped ${(stampMs - meantMs).toFixed(2)} ms off its line`);
      }
      if (Math.abs(releasedAtMs - meantMs) > withinMs) {
        problems.push(`${name}: released ${(releasedAtMs - meantMs).toFixed(2)} ms off`);
      }
      worstStartMs = Math.max(worstStartMs, Math.abs(releasedAtMs - meantMs));
    }

    const lates = [...ports.values()].flatMap((port) => port.lateMs);
    const late = lates.filter((lateMs) => lateMs > LATE_AFTER_MS);
    console.log(
      `eight decks: ${lates.length} releases, ${late.length} more than ${LATE_AFTER_MS} ms late ` +
        `(worst ${Math.max(...lates).toFixed(2)} ms), worst wake ${wake.worstMs.toFixed(2)} ms, ` +
        `${starteds.length} of ${asked.length} starts, worst ${worstStartMs.toFixed(2)} ms off`,
    );

    expect(problems).toEqual([]);
    expect(late.length).toBeLessThanOrEqual(MAX_LATE_RELEASES);
    expect([...ports.values()].map((port) => port.dropped)).toEqual(DECKS.map(() => 0));
    expect(warnings).toEqual([]);
    expect((picture as MixPicture | null)?.decks.map((deck) => deck.state)).toEqual(
      DECKS.map(() => 'playing'),
    );
  });
});
