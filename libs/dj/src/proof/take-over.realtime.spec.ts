import { createAsidSink, type MidiOutputPort } from '@sidablist/asid';
import { PAL_PHI2_HZ, milliseconds, type ReplayResponse, type TimeSource } from '@sidablist/core';
import { createFakeMidiSystem, type NodeMidiPort } from '@sidablist/node-midi';
import { afterEach, describe, expect, it } from 'vitest';
import { createInlineHeavyWork } from '../heavy-work/inline.js';
import type { DeckId } from '../messages/commands.js';
import { createMixDj } from '../mix/mix-dj.js';
import type { MixPicture } from '../mix/reports.js';
import type { OpenedTune } from '../open-tune.js';
import type { HeavyWork, MixDj, Wake } from '../plugs.js';
import { counting } from '../testing/mix-rig.js';
import { WirePort } from '../testing/wire-port.js';

/**
 * The take-over on the wire over what runs in production but the hardware: the real release thread
 * (on node-midi's fake output), the real clock and a timer wake. The mix desk's other specs run on
 * a fake clock, which cannot see a swap that is late for real.
 */

const AHEAD_MS = 15;
const HOLD_MS = 60;
const LOOKAHEAD_MS = 60;
const FRAME_MS = 20;

// A CI runner stalls threads far longer than a desktop does.
const CI = process.env.CI !== undefined;
const FIRST_FRAME_WITHIN_MS = CI ? 3 * FRAME_MS : FRAME_MS;
const LATE_AFTER_MS = CI ? 20 : 5;
const MAX_LATE_RELEASES = CI ? 25 : 5;

/** Take-overs of one deck in one company: alone, or with the other deck playing. */
const IN_A_ROW = 3;
/** Releases of a tune waited for before the next step. */
const FRAMES_PLAYED = 6;

const time: TimeSource = { now: () => milliseconds(performance.now()) };

interface Sent {
  /** Null for a packet sent at once, which the release thread records no reading of. */
  readonly stampMs: number | null;
  readonly sentAtMs: number;
  readonly kind: 'tune' | 'gate-off' | 'control';
  /** Which tune a tune's frame is of. */
  readonly mark: number | undefined;
}

interface Release {
  readonly sent: Sent;
  readonly releasedAtMs: number;
  readonly lateMs: number;
}

/** What a packet is, as `counting` tunes show it: only a tune's own frames write register 1. */
function read(bytes: Uint8Array): Pick<Sent, 'kind' | 'mark'> {
  const wire = new WirePort(time);
  wire.send(bytes);
  const [packet] = wire.wire();
  const mark = packet.registers.get(1);
  if (packet.kind !== 'frame') return { kind: 'control', mark };
  return { kind: mark === undefined ? 'gate-off' : 'tune', mark };
}

/** The release thread's port, keeping what is sent through it and when each packet was released. */
class TappedPort implements MidiOutputPort {
  readonly sends: Sent[] = [];
  readonly releases: Release[] = [];
  /** What is sent under each stamp, the latest taking the place of one taken back. */
  private readonly stamped = new Map<number, Sent>();

  constructor(private readonly port: NodeMidiPort) {}

  get portId(): string | null {
    return this.port.portId;
  }

  get supportsCancel(): boolean {
    return this.port.supportsCancel;
  }

  send(bytes: Uint8Array, timestampMs?: number): void {
    const sent = { stampMs: timestampMs ?? null, sentAtMs: time.now(), ...read(bytes) };
    this.sends.push(sent);
    if (timestampMs !== undefined) this.stamped.set(timestampMs, sent);
    this.port.send(bytes, timestampMs);
  }

  cancelPending(): boolean {
    return this.port.cancelPending();
  }

  drain(): void {
    this.port.drainReleases((stampMs, releasedAtMs) => {
      const sent = this.stamped.get(stampMs)!;
      this.releases.push({ sent, releasedAtMs, lateMs: releasedAtMs - stampMs });
    });
  }
}

/** A `setTimeout` wake set against its own grid, so a late timer does not push the later ones back. */
function timerWake(): Wake {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let run = 0;
  const stop = (): void => {
    run++;
    clearTimeout(timer);
  };
  return {
    start(periodUs, onWake) {
      stop();
      const mine = run;
      const periodMs = periodUs / 1000;
      let slot = performance.now() + periodMs;
      const fire = (): void => {
        onWake();
        if (mine !== run) return;
        do slot += periodMs;
        while (slot <= performance.now());
        timer = setTimeout(fire, slot - performance.now());
      };
      timer = setTimeout(fire, periodMs);
    },
    stop,
  };
}

/** A replay that is never answered: one run inline would hold the thread the swap is timed on. */
const heavyWork: HeavyWork = {
  replayRunner: () => ({
    run: () => new Promise<ReplayResponse>(() => undefined),
    dispose: () => undefined,
  }),
  scanner: createInlineHeavyWork().scanner,
};

let dj: MixDj | null = null;
const opened: NodeMidiPort[] = [];

afterEach(async () => {
  dj?.dispose();
  dj = null;
  await Promise.all(opened.splice(0).map((port) => port.close()));
});

describe('taking over on real time, over the real release thread', () => {
  it('puts the next tune on the wire on time, with nothing between the gate-off and it', async () => {
    const decks: readonly DeckId[] = ['a', 'b'];
    const system = createFakeMidiSystem(decks.map((name) => ({ name })));
    const tunes = new Map<string, OpenedTune>();
    const warnings: string[] = [];
    const warn = (message: string): void => void warnings.push(message);
    let picture: MixPicture | null = null;
    const desk = createMixDj({
      time,
      wake: timerWake(),
      heavyWork,
      fetchTune: () => Promise.reject(new Error('the mix loads no tune')),
      fetchOpened: (tune) => Promise.resolve(tunes.get(tune)!),
      report: () => undefined,
      mixReport: (message) => {
        if (message.kind === 'mix') picture = message;
      },
      log: { warn, error: warn },
    });
    dj = desk;

    const ports = new Map<DeckId, TappedPort>();
    for (const deck of decks) {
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
    }

    const until = async (condition: () => boolean, what: string): Promise<void> => {
      const deadline = performance.now() + 3_000;
      for (;;) {
        for (const port of ports.values()) port.drain();
        if (condition()) return;
        if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    };

    let mark = 0;
    /** Readies the next tune on the deck, starts it and waits until it has played a few frames. */
    const start = async (deck: DeckId): Promise<{ mark: number; sentBefore: number }> => {
      const mine = ++mark;
      const tag = `tune ${mine}`;
      tunes.set(tag, counting(mine));
      desk.mix({
        kind: 'ready',
        deck,
        tag,
        tune: tag,
        subtune: 1,
        trackLoop: null,
        grid: null,
        ratio: null,
      });
      await until(() => {
        const next = picture?.decks.find((other) => other.deck === deck)?.next;
        return next?.tag === tag && next.state === 'ready';
      }, `${tag} to be ready`);
      const port = ports.get(deck)!;
      const sentBefore = port.sends.length;
      desk.mix({ kind: 'start', starts: [{ deck, from: 'next' }], beats: 0 });
      await until(
        () => port.releases.filter(({ sent }) => sent.mark === mine).length >= FRAMES_PLAYED,
        `${tag} to play`,
      );
      return { mark: mine, sentBefore };
    };

    const takeOver = async (deck: DeckId): Promise<void> => {
      for (let i = 0; i < IN_A_ROW; i++) {
        // Waits of several lengths, so the take-overs fall at different places in a frame.
        await new Promise((resolve) => setTimeout(resolve, 3 * FRAME_MS + 7 * i));
        const taken = await start(deck);
        const { sends, releases } = ports.get(deck)!;

        const first = sends.findIndex((sent) => sent.mark === taken.mark);
        const gateOff = sends
          .slice(taken.sentBefore, first)
          .filter((sent) => sent.kind === 'gate-off')
          .at(-1)!;
        expect(gateOff, `a gate-off ahead of tune ${taken.mark}`).toBeDefined();
        const released = releases.find(
          ({ sent }) => sent.mark === taken.mark && sent.stampMs === sends[first].stampMs,
        )!;
        expect(released, `the first frame of tune ${taken.mark}`).toBeDefined();
        expect(released.lateMs).toBeLessThan(FIRST_FRAME_WITHIN_MS);

        // A gate-off whose slot had already sounded went at once, and has no release of its own.
        const gateOffAtMs =
          gateOff.stampMs === null
            ? gateOff.sentAtMs
            : releases.find(
                ({ sent }) => sent.kind === 'gate-off' && sent.stampMs === gateOff.stampMs,
              )!.releasedAtMs;
        expect(gateOffAtMs).toBeLessThanOrEqual(released.releasedAtMs);
        expect(
          releases.filter(
            ({ releasedAtMs }) =>
              releasedAtMs > gateOffAtMs && releasedAtMs < released.releasedAtMs,
          ),
        ).toEqual([]);
      }
    };

    await start('a');
    await takeOver('a');
    await start('b');
    await takeOver('a');
    await takeOver('b');
    desk.mix({ kind: 'pause', deck: 'a' });
    await takeOver('b');

    const late = [...ports.values()]
      .flatMap((port) => port.releases)
      .filter(({ lateMs }) => lateMs > LATE_AFTER_MS);
    expect(late.length).toBeLessThanOrEqual(MAX_LATE_RELEASES);
    expect(warnings).toEqual([]);
  }, 20_000);
});
