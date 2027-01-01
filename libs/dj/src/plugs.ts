import type { EngineLog, ReplayRunner, SidSink, TimeSource } from '@sidablist/core';
import type { AnalysisScanner } from '@sidablist/analysis';
import type { DeckId, DjInbound } from './messages/commands.js';
import type { DjReport } from './messages/reports.js';
import type { MixCommand } from './mix/commands.js';
import type { MixDeckPicture, MixReport } from './mix/reports.js';
import type { OpenedTune } from './open-tune.js';

/** The host's wake-up: calls `onWake` about every `periodUs`, and keeps doing so on a hidden page. */
export interface Wake {
  start(periodUs: number, onWake: () => void): void;
  stop(): void;
}

/** Somewhere to run heavy work. A deck asks for its own runners when it is added. */
export interface HeavyWork {
  replayRunner(): ReplayRunner;
  prepareRunner?(): ReplayRunner;
  readonly scanner: AnalysisScanner;
}

/** Where a deck plays: environment, never a command, so a recording never carries it. */
export interface DeckOutput {
  readonly sink: SidSink;
  /** `PAL_PHI2_HZ` / `NTSC_PHI2_HZ`, or null for uncorrected. */
  readonly targetClockHz: number | null;
  /** How far ahead the deck renders, in milliseconds; above 0. */
  readonly lookaheadMs: number;
}

/** Everything environmental the package needs: it reads no clock, console or worker of its own. */
export interface DjPlugs {
  readonly time: TimeSource;
  readonly wake: Wake;
  readonly heavyWork: HeavyWork;
  /** Resolves a tune reference to its bytes. */
  readonly fetchTune: (tune: string) => Promise<Uint8Array>;
  /** Receives everything the decks report. */
  readonly report: (message: DjReport) => void;
  readonly log?: EngineLog;
}

/** The DJ desk: decks are added and driven through `send`. */
export interface Dj {
  send(message: DjInbound): void;
  /** Points a deck at an output, or takes it off with null. */
  setOutput(deck: DeckId, output: DeckOutput | null): void;
  dispose(): void;
}

/** The plugs of a desk that mixes: it takes tunes already opened and reports the mix. */
export interface MixDjPlugs extends DjPlugs {
  /** Resolves a tune to one opened with `openTune`, away from the thread that plays. */
  readonly fetchOpened: (tune: string, subtune: number) => Promise<OpenedTune>;
  /** Receives the mix's pictures and the starts heard, none of them ahead of the sound. */
  readonly mixReport: (message: MixReport) => void;
  /** Whether restore points keep loop images; default true. */
  readonly loops?: boolean;
}

/** Where the tune on a deck's output is at one moment. The host's own object, which `heardAt` fills. */
export interface Heard {
  /** The host's name for the load that is sounding. */
  tag: string;
  /** The playhead, in tune frames. */
  frame: number;
  /** How often the tune has come round. */
  lap: number;
  /** How fast the playhead moves. */
  framesPerMs: number;
}

/**
 * The desk that mixes: `mix` commands own every deck's transport and tempo, so `send` takes only
 * `add-deck`, `remove-deck` and requests.
 *
 * The sink of every output given to it has to take frames back: `createAsidSink` with a `holdMs` of
 * at least the lookahead, on a port that can cancel. With one that does not, the outgoing tune's
 * frames already delivered play on among the new tune's after a take-over, and nothing warns of it.
 *
 * A take-over keeps 10 ms between its gate-off and the new tune, so on a sink whose
 * `scheduleAheadMs` is under that (`createAsidSink`'s default is 0) one asked for at once comes in
 * late by the difference.
 */
export interface MixDj extends Dj {
  mix(command: MixCommand): void;
  /**
   * The deck as the desk has decided it now, not as it is heard; null for an unknown deck. It
   * differs from the deck in the picture only while something decided is still to be heard, as a
   * tune whose take-over is fixed is. Read it in the turn of the command before it: a host decides
   * from this and shows the picture.
   */
  stands(deck: DeckId): MixDeckPicture | null;
  /**
   * Fills `into` with what the deck's output sounds at `atMs`, on the `TimeSource` timeline. False
   * for a silent deck and before a tune's first frame, leaving `into` alone. Allocates nothing.
   */
  heardAt(deck: DeckId, atMs: number, into: Heard): boolean;
}
