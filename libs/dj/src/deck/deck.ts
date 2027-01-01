import {
  MAX_CATCH_UP_US,
  createDeliveryBatch,
  createSidPlayer,
  describeError,
  frames,
  lapLength,
  parseSidFile,
} from '@sidablist/core';
import type {
  DetectedLoopFrames,
  JumpSettings,
  PlayerSnapshot,
  RegisterRecord,
  ReplayRunner,
  SidFile,
  SidFrame,
  SidModel,
  SidPlayer,
} from '@sidablist/core';
import {
  ScanFailedError,
  fitBeatGrid,
  noteStarts,
  recordRegisters,
  type HeldGrid,
  type NoteStarts,
} from '@sidablist/analysis';
import type { BeatClock, BeatClockChange } from '@sidablist/clock';
import type {
  DeckCommand,
  DeckId,
  DjRequest,
  Grid,
  JumpTarget,
  TrackLoop,
} from '../messages/commands.js';
import type {
  DeckDeliveries,
  DeckEvent,
  DeckPicture,
  DeckRegisters,
  DeckUpdate,
} from '../messages/reports.js';
import type { DeckOutput, DjPlugs, Heard } from '../plugs.js';
import { SETTING_SLOTS } from '../messages/setting-table.js';
import type { OpenedTune } from '../open-tune.js';
import {
  ANSWER_NO,
  ANSWER_UNASKED,
  ANSWER_YES,
  CommandLog,
  EVENT_NONE,
  EVENT_QUEUED,
  EVENT_SENT,
  LOOP_NO,
  LOOP_UNKNOWN,
  LOOP_YES,
  UNRESOLVED,
  type LogEntry,
} from './command-log.js';
import {
  DeckState,
  HAND_DOWN,
  HAND_THROWN,
  JUMP,
  LAP,
  LAST_POSITION,
  NOT_WAITING,
  NUDGE,
  SPEED,
} from './deck-state.js';
import { DrivenClock } from './driven-clock.js';
import {
  EventQueue,
  KIND_CAPTURED,
  KIND_GRID_FITTED,
  KIND_JUMP_LANDED,
  KIND_LANDED,
  KIND_LOADED,
  KIND_LOAD_FAILED,
  type QueuedEvent,
} from './event-queue.js';
import { DeckHand } from './hand.js';
import { CROSSING_IMAGES, DeckLiveLoop, type LiveLoopHost } from './live-loop.js';
import {
  DeckLoops,
  LAND_IGNORED,
  LAND_OVER_LOOP,
  RESOLVED_CANCEL,
  RESOLVED_LET_GO,
  RESOLVED_NONE,
  RESOLVED_QUEUE,
  RESOLVED_START,
  tuneFrameOf,
  type LoopsHost,
} from './loops.js';
import { DeckPace } from './pace.js';
import { Changes, HeldFrames, ReshapeLog, Reshaper } from './reshape.js';
import { NOTHING_APPLIED, RestoreRing, type RestoreSlot } from './restore-ring.js';
import {
  applyList,
  applySetting,
  flipLockReadsTune,
  flipLockValue,
  homeList,
  isOutputOnly,
  offHome,
  readList,
  VOICE_COUNT,
} from './settings.js';
import { SinkTap } from './sink-tap.js';
import { DeckSlip } from './slip.js';
import { effectiveTempo } from './tempo.js';

/** How far ahead a deck with no output renders, in milliseconds. */
const DEFAULT_LOOKAHEAD_MS = 15;

/** How long before a take-over the outgoing tune lets its voices go, so they can be struck again. */
export const LET_GO_MS = 10;

/** What a deck asks of the package that holds it. */
export interface DeckHost {
  /** The deck's clock may have started or stopped: the package's one wake follows the decks. */
  syncWake(): void;
  /**
   * Takes what a deck threw in work no caller waits for, and what an engine call it waited on
   * rejected with. Without it a rejection is logged and a throw is left to surface as it is.
   */
  deckFailed?(deck: Deck, error: unknown): void;
}

/** How a deck is made. */
export interface DeckOptions {
  /**
   * Whether the deck saves the crossing images loops start from, on by default. A deck that loops
   * nothing leaves them out and keeps a much smaller restore ring.
   */
  readonly loops?: boolean;
  /** The clock the deck's pace can follow. A deck given none runs on its own speed only. */
  readonly beatClock?: BeatClock;
}

/** What a host knows about an opened tune as it puts it in a deck. */
export interface OpenedLoad {
  readonly tune: string;
  readonly trackLoop: TrackLoop | null;
  readonly grid: HeldGrid | null;
  readonly muted: boolean;
}

/** An opened tune with what to put it in a deck with. */
export interface Loadable extends OpenedLoad {
  readonly opened: OpenedTune;
}

type LoadCommand = Extract<DeckCommand, { kind: 'load' }>;
type LandedEvent = Extract<DeckEvent, { kind: 'landed' }>;
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type HotCueResolution = NonNullable<LandedEvent['resolved']>;
type Phase = 'empty' | 'loading' | 'failed' | 'ready';
type Ends = 'playing' | 'paused' | 'stopped';

/** A `hot-cue` press's resolution, by the code the event queue carries it as. */
const RESOLUTIONS: Readonly<Record<number, HotCueResolution>> = {
  [RESOLVED_START]: 'start',
  [RESOLVED_QUEUE]: 'queue',
  [RESOLVED_CANCEL]: 'cancel',
  [RESOLVED_LET_GO]: 'let-go',
};

const NO_FRAME = Number.MAX_SAFE_INTEGER;

/** The pace change a moved clock beat logs. */
const followMovedBeat = (pace: DeckPace): void => pace.beatMoved();

/** What `Deck.reshape` returns when the held frames cannot be shaped again and nothing was changed. */
const NO_RESHAPE = -1;

/**
 * Whether applying `kind` can leave the output stage and the settings in play as they were. The
 * rest of the commands (a jump, a mute, a load, a hand move) may change either, which a reshape of
 * the frames before them does not know how to follow.
 */
function leavesStageAlone(kind: DeckCommand['kind']): boolean {
  return (
    kind === 'speed' ||
    kind === 'nudge' ||
    kind === 'speed-jump' ||
    kind === 'repeat' ||
    kind === 'targets' ||
    kind === 'capture' ||
    kind === 'tap' ||
    kind === 'tap-end' ||
    kind === 'grid' ||
    kind === 'loop-wraps'
  );
}

/** The bytes of the chip's registers, which `readRegisters` fills. */
const REGISTER_BYTES = 25;

/** Slots in `Deck.times`: the doubles the picture's timing reports, kept where a store never boxes. */
const WORST_LATE_MS = 0;
const LAST_REWIND_MS = 1;
const WORST_REWIND_MS = 2;

/** Seek frames kept declared beside the host's targets: each holds a prepared image of about 68 KB. */
const SEEK_FRAMES_KEPT = 8;
const LANDINGS_KEPT = 8;

/** Delivered frames whose due time and position are kept, for `heardFrame` and a tap's mark. */
const HISTORY_FRAMES = 512;

/** How far past a moment a frame's due time may be and still count as due by it: float noise. */
const DUE_TOLERANCE_MS = 1e-6;
/** Float noise in a tune frame worked out from a grid, which holds fractions of a frame. */
const FRAME_TOLERANCE = 1e-6;

/** The mark at which a run of taps first fits a grid. */
const FIT_FROM_TAPS = 4;

/** A deck's `load` register-record margin, in seconds of tune past what the engine measures. */
const RECORD_MARGIN_SECONDS = 5;

/** A load's track loop as the engine takes it; null for none. */
function trackStructure(loop: TrackLoop | null | undefined): DetectedLoopFrames | null {
  if (loop === undefined || loop === null) return null;
  return {
    loopStartFrame: loop.loopStartFrame === null ? null : frames(loop.loopStartFrame),
    loopPeriodFrames: loop.loopPeriodFrames === null ? null : frames(loop.loopPeriodFrames),
    endedAtFrame: loop.endedAtFrame === null ? null : frames(loop.endedAtFrame),
  };
}

/** Whether two settings lists differ, element by element. */
function differs(a: Float64Array, b: Float64Array): boolean {
  for (let i = 1; i < SETTING_SLOTS; i++) if (a[i] !== b[i]) return true;
  return false;
}

/** Whether `command` halts the engine's output: its stop drops every frame the sink still holds. */
function halts(entry: LogEntry): boolean {
  const kind = entry.command?.kind;
  return kind === 'pause' || kind === 'stop' || kind === 'load';
}

/**
 * Whether applying `command` always ends the loop that is running, and with it the pass in
 * progress. The commands that end it only sometimes (a jump over a loop, a hot cue, a let-go) say so
 * when they land.
 */
function endsLoop(command: DeckCommand): boolean {
  const kind = command.kind;
  return kind === 'seek' || kind === 'stop' || kind === 'load' || kind === 'stop-loop';
}

/**
 * One deck: an engine, the clock that drives it, the sink tap in front of its output, and the
 * rewind that lets every command land on the next frame the sink has not passed.
 *
 * The deck renders ahead of the sink's time into its output (frames carry their due times, and
 * holding them until due is the sink's job). A command is fixed to a stream frame when it arrives
 * and logged; a flush restores the engine to the frame before it, drops the frames the sink still
 * holds from there on, and re-renders them with every command due on each frame applied in order.
 * A setting that only shapes the output (an offset, a hold, a pitch, the key, a lock) does not
 * re-render them: the frames are kept as the engine was about to shape them, and are shaped again
 * under the new setting (`reshape`). The engine's saved state and the deck's own (`DeckState`) are
 * saved together after every frame.
 *
 * A tune comes in by a `load` command, or, for the package's own use, already opened (`putOpened`):
 * that one runs no init, asks for no register record, can be started at a named moment (`startAt`)
 * and ends where its track does. Such a tune can also give up its sink to another deck at a moment
 * (`finishBefore`, `release`), take over a sink left playing (`join`), and move to another output
 * while it plays (`lift`, `setDown`).
 *
 * A deck given a beat clock can follow it: its pace (`pace`, changed through `repace`) then takes
 * the due times from the clock's beats.
 *
 * The package never subscribes to the engine: its listeners run inside the tick, and a call back
 * into the engine, or a save, from there breaks the engine's contract. All the deck's logic runs
 * between ticks.
 *
 * `player` is the engine the deck owns. Nothing outside the deck commands it between ticks: a
 * restore point saved before the call would not hold it, and a rewind would take it back.
 */
export class Deck {
  readonly player: SidPlayer;
  /** The deck's pace, to read from. A change goes through `repace`. */
  readonly pace: DeckPace;

  private deckId: DeckId;
  /** Whether reports reach the host: a deck readying the next tune keeps them to itself. */
  private reporting = true;

  private readonly state = new DeckState();
  private readonly clock: DrivenClock;
  private readonly tap: SinkTap;
  private readonly log = new CommandLog();
  private readonly events = new EventQueue();
  private readonly replayRunner: ReplayRunner;
  private readonly prepareRunner: ReplayRunner | undefined;
  private readonly loops: DeckLoops;
  private readonly slip: DeckSlip;
  private readonly hand: DeckHand;
  private readonly live: DeckLiveLoop;
  private readonly leaveBeatClock: (() => void) | null;

  private ring: RestoreRing | null = null;
  /** The frames rendered lately and the reshapes made since they were saved; made and dropped with the ring. */
  private held: HeldFrames | null = null;
  private reshapes: ReshapeLog | null = null;
  private readonly reshaper = new Reshaper();
  private readonly changes = new Changes();
  private output: DeckOutput | null = null;
  private phase: Phase = 'empty';
  private disposed = false;
  /** A flush, or a render, is in progress: a command arriving now is flushed after it. */
  private busy = false;
  /** Engine calls that returned a promise and have not settled: the deck renders nothing meanwhile. */
  private settling = 0;
  /** Resolves when the latest of them has settled. */
  private settlement: Promise<void> = Promise.resolve();
  /** Counts the starts, holds and ends of the deck, so a start made to wait knows it was overtaken. */
  private course = 0;
  private microtaskPending = false;

  /** The last entry applied at the frame about to render: what a restore point saved now contains. */
  private watermark = NOTHING_APPLIED;
  /** The stream frame the current run's first frame carries: where the begin slot sits. */
  private runStart = -1;
  private beginSeen = 0;
  private lastRewindUnsent = -1;
  private rewindLanding = 0;
  private catchUp = false;
  private noOutputWarned = false;

  private tuneRef: string | null = null;
  private bytes: Uint8Array | null = null;
  private chipModel: SidModel | null = null;
  private hasTune = false;
  private error: string | null = null;
  private generation = 0;
  private deliveryCapacity = 0;

  /** The tune `putOpened` put in; null for one a `load` brought. */
  private opened: OpenedTune | null = null;
  /** The track loop it was put in with, which `reload` hands on. */
  private openedTrackLoop: TrackLoop | null = null;
  /** The last `setMuted`, which `reload` hands on. */
  private muted = false;
  /** The moment the last `startAt` named. */
  private startedAtMs = Number.NEGATIVE_INFINITY;
  /** The frontier `lift` found, which `setDown` renders up to again. */
  private liftedTo = 0;
  /** The `pause` a `hold('stopped')` sent, so the picture says stopped once it lands. */
  private stopPress: DeckCommand | null = null;
  private heldStopped = false;
  /** The opened tune's settled interval between play calls, which sizes the ring; Infinity for a load. */
  private openedIntervalUs = Number.POSITIVE_INFINITY;
  /** The tune frame an opened tune ends at, past which nothing renders; Infinity for one that does not end. */
  private endFrame = Number.POSITIVE_INFINITY;
  /** A deck that has used `putOpened` keeps its restore ring from one tune to the next, and only grows it. */
  private keepsRing = false;
  private readonly loopCaptures: boolean;

  /**
   * The due time, position, lap and interval of each delivered frame, by frame % `HISTORY_FRAMES`,
   * which `heardFrame` and a tap's mark read. Outside `DeckState` on purpose: a rewind re-renders
   * frames and overwrites their entries, and the re-render is the truth. A new tune leaves them, so
   * what was last heard of the one before can still be read. `historyFrom` is the first frame
   * delivered since the load and `historyTop` the newest ever written, so a frame older than
   * `historyTop` by the length of the history has been overwritten; both are -1 while nothing has
   * been delivered.
   */
  private readonly sentDueMs = new Float64Array(HISTORY_FRAMES);
  private readonly sentPosition = new Float64Array(HISTORY_FRAMES);
  private readonly sentStepUs = new Float64Array(HISTORY_FRAMES);
  private readonly sentLap = new Int32Array(HISTORY_FRAMES);
  private historyFrom = -1;
  private historyTop = -1;
  /** The record's note starts: made once when it lands, and kept by the record they come from. */
  private noteStartsOf: { readonly record: RegisterRecord; readonly starts: NoteStarts } | null =
    null;

  /** The frames the host declared with `targets`, and the frames of recent seeks (see `declare`). */
  private hostTargets: readonly number[] = [];
  private recentSeeks: number[] = [];

  /** Fixed ready landings, outside `DeckState`: a waiting seek's landing frame, by the seek's sequence number. */
  private readonly landingSeq = new Int32Array(LANDINGS_KEPT);
  private readonly landingFrame = new Int32Array(LANDINGS_KEPT);
  private readonly landingTune = new Int32Array(LANDINGS_KEPT);
  private landingCount = 0;

  private framesDelivered = 0;
  private lateFrames = 0;
  private rewinds = 0;
  private rewoundFrames = 0;
  private ringShort = 0;
  private frontierLandings = 0;
  private readonly times = new Float64Array(3);

  private readonly update: Mutable<DeckUpdate>;
  private lastPictureSnapshot: PlayerSnapshot | null = null;
  private readonly pictureKey = new Float64Array(16);
  /** The settings lists as the last picture showed them, which the next change check compares against in place. */
  private readonly pictureMain = new Float64Array(SETTING_SLOTS);
  private readonly pictureLoop = new Float64Array(SETTING_SLOTS);
  /** The two buffers a lock reads the registers into, made once so a press allocates none. */
  private readonly lockWritten = new Uint8Array(REGISTER_BYTES);
  private readonly lockSent = new Uint8Array(REGISTER_BYTES);
  private pictureError: string | null = null;
  private pictureQueued: JumpTarget | null = null;
  private pictureWaiting: JumpTarget | null = null;
  private pictureGrid: Grid | null = null;
  private picturePending: object | null = null;

  /** Keeps the queued events a rewind to `rewindLanding` does not undo; one closure, made once. */
  private readonly retainAfterRewind = (event: QueuedEvent): boolean => {
    if (event.sticky || event.frame < this.rewindLanding) return true;
    if (event.entry < 0) return false;
    const entry = this.log.byIndex(event.entry);
    if (entry.seq !== event.seq) return false;
    if (entry.frame === this.rewindLanding && entry.seq <= this.watermark) return true;
    entry.eventState = EVENT_NONE;
    return false;
  };

  constructor(
    id: DeckId,
    private readonly plugs: DjPlugs,
    private readonly host: DeckHost,
    options: DeckOptions = {},
  ) {
    this.deckId = id;
    this.loopCaptures = options.loops ?? true;
    const beatClock = options.beatClock ?? null;
    this.clock = new DrivenClock(plugs.time, this.state.cells, beatClock);
    this.tap = new SinkTap(
      () => this.state.stream,
      () => this.held,
    );
    this.replayRunner = plugs.heavyWork.replayRunner();
    this.prepareRunner = plugs.heavyWork.prepareRunner?.();
    this.player = createSidPlayer({
      sink: this.tap,
      clock: this.clock,
      replayRunner: this.replayRunner,
      ...(this.prepareRunner === undefined ? {} : { prepareRunner: this.prepareRunner }),
      time: plugs.time,
      ...(plugs.log === undefined ? {} : { log: plugs.log }),
    });
    this.player.setRepeatTrack(true);
    this.pace = new DeckPace(this.player, this.state, this.clock, beatClock, {
      endFrame: () => this.runLimit(),
      warn: (message) => this.plugs.log?.warn(`dj: deck ${this.id}: ${message}`),
    });
    this.leaveBeatClock = beatClock?.onChange((change) => this.beatClockChanged(change)) ?? null;
    this.slip = new DeckSlip(this.player, this.state);
    this.hand = new DeckHand(this.player, this.state, this.slip);
    this.loops = new DeckLoops(this.player, this.state, this.loopsHost(), this.slip);
    this.live = new DeckLiveLoop(
      this.player,
      this.state,
      this.liveLoopHost(),
      this.slip,
      this.loops,
    );
    this.update = {
      kind: 'update',
      deck: id,
      streamFrame: 0,
      dueAtMs: 0,
      intervalUs: 0,
      position: 0,
      lapProgress: null,
      slipPosition: null,
    };
  }

  /** The deck id it reports under. The package changes it when a tune moves to another deck. */
  get id(): DeckId {
    return this.deckId;
  }

  set id(id: DeckId) {
    if (id === this.deckId) return;
    this.deckId = id;
    this.update.deck = id;
    this.lastPictureSnapshot = null;
  }

  /** Whether the deck has a tune in, ready to be played. */
  get holdsTune(): boolean {
    return this.phase === 'ready';
  }

  /** The moment the last `startAt` named. */
  get startsAtMs(): number {
    return this.startedAtMs;
  }

  /** The opened tune in the deck, as another deck would be put it now; null for none. */
  get reload(): Loadable | null {
    const opened = this.opened;
    const tune = this.tuneRef;
    if (opened === null || tune === null) return null;
    const trackLoop = this.openedTrackLoop;
    return { opened, tune, trackLoop, grid: this.state.grid, muted: this.muted };
  }

  /** Whether the deck's driven clock is started: it renders, so the package's wake has work for it. */
  get rendering(): boolean {
    return !this.disposed && this.clock.started;
  }

  /** How far ahead this deck renders, in milliseconds. */
  get lookaheadMs(): number {
    return this.output === null ? DEFAULT_LOOKAHEAD_MS : this.output.lookaheadMs;
  }

  /**
   * When the next frame to render is due, on the `TimeSource` timeline. A deck at its end keeps the
   * moment the frame after its last would have been due.
   */
  get nextDueMs(): number {
    return this.clock.nextDueMs;
  }

  /** When stream frame `frame` is due: the next to render, or one delivered lately. */
  dueOf(frame: number): number {
    return frame < this.state.stream
      ? this.sentDueMs[frame % HISTORY_FRAMES]
      : this.clock.nextDueMs;
  }

  /**
   * Whether stream frame `frame`, delivered lately, played tune frame `tuneFrame` or one past it, or
   * belongs to a later lap than `lap`.
   */
  playedBy(frame: number, tuneFrame: number, lap: number): boolean {
    const slot = frame % HISTORY_FRAMES;
    // The position kept with a frame is the one its play call left, one past the frame it played.
    return this.sentLap[slot] !== lap || this.sentPosition[slot] - 1 >= tuneFrame - FRAME_TOLERANCE;
  }

  /** How long the last frame rendered lasts, in milliseconds. */
  get frameMs(): number {
    return this.clock.lastStepUs / 1000;
  }

  /** The playhead, in tune frames. */
  get position(): number {
    return this.player.getPosition();
  }

  /** Whether an opened tune has played to its end: the deck renders no further. */
  get atEnd(): boolean {
    return this.player.getPosition() >= this.endFrame;
  }

  /** The laps counted since the tune came in. */
  get lap(): number {
    return this.state.cells[LAP];
  }

  /** The next stream frame to render. */
  get frontier(): number {
    return this.state.stream;
  }

  /** The engine's reason when the tune has failed it; null otherwise. */
  get engineError(): string | null {
    const snapshot = this.player.getSnapshot();
    return snapshot.transport === 'error' ? (snapshot.error ?? 'the engine failed') : null;
  }

  /** The last `setMuted`. */
  get isMuted(): boolean {
    return this.muted;
  }

  /** The capacity of the last `keep-deliveries`. */
  get keptDeliveries(): number {
    return this.deliveryCapacity;
  }

  /** Resolves once the engine call the deck waits on has settled; null when it waits on none. */
  whenSettled(): Promise<void> | null {
    return this.settling > 0 ? this.settlement : null;
  }

  /**
   * Fills `into` with where the tune was at due time `dueMs`, from the frames delivered since stream
   * frame `fromFrame` and due before `beforeMs`: the latest of them due by then, moved on by the time
   * since, at most one frame. False when none of the last `HISTORY_FRAMES` had fallen due. Allocates
   * nothing.
   */
  heardFrame(fromFrame: number, dueMs: number, beforeMs: number, into: Heard): boolean {
    const top = this.state.stream - 1;
    const oldest = Math.max(fromFrame, top - HISTORY_FRAMES + 1, 0);
    for (let frame = top; frame >= oldest; frame--) {
      const slot = frame % HISTORY_FRAMES;
      const sentMs = this.sentDueMs[slot];
      if (sentMs > dueMs + DUE_TOLERANCE_MS || sentMs >= beforeMs) continue;
      const stepMs = this.sentStepUs[slot] / 1000;
      into.framesPerMs = 1 / stepMs;
      into.frame = this.sentPosition[slot] + Math.min(Math.max((dueMs - sentMs) / stepMs, 0), 1);
      into.lap = this.sentLap[slot];
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------------------------
  // What the package calls

  /**
   * Why a command is refused, or null. A press needs a settled deck: not empty, loading or failed.
   * A load, a `settings` (a host's panic is always accepted, and on a deck with no tune it only
   * changes the main list, which the next load replaces), slip, the hand's moves and the releases
   * (a `voice-hold` with `held: false` and a `tap-end` among them) always pass: a move the deck
   * cannot take is ignored when it lands. The live looper is off on a deck with no grid.
   */
  refusal(command: DeckCommand): string | null {
    const kind = command.kind;
    if (kind === 'load') return null;
    const release =
      (kind === 'nudge' && command.amount === 0) ||
      kind === 'hand-lift' ||
      kind === 'cancel-queued' ||
      kind === 'tap-end' ||
      kind === 'let-go' ||
      kind === 'stop-loop' ||
      (kind === 'voice-hold' && !command.held);
    if (
      release ||
      kind === 'repeat' ||
      kind === 'settings' ||
      kind === 'targets' ||
      kind === 'slip' ||
      kind === 'hand-move'
    ) {
      return null;
    }
    if (this.phase !== 'ready') return `${kind} on a deck that is ${this.phase}`;
    if (this.player.getSnapshot().transport === 'error') return `${kind} on a deck that is failed`;
    if (kind === 'live-loop' && this.state.grid === null) return 'live-loop on a deck with no grid';
    const far = this.farFrame(command);
    if (far !== null) {
      return `frame ${far} is past the end of the tune (the deck holds frames up to ${this.frameCeiling()})`;
    }
    return null;
  }

  /**
   * The farthest tune frame the deck takes a command to: the engine's ceiling for a jump, the
   * tune's indexed length or its own length, whichever is greatest. A frame past it would be
   * replayed from the start of the tune, at a cost linear in the frame.
   */
  private frameCeiling(): number {
    const snapshot = this.player.getSnapshot();
    const basis = snapshot.basis;
    return Math.max(
      basis.ceilingFrames,
      basis.positionBasisFrames,
      snapshot.tune?.lengthFrames ?? 0,
    );
  }

  /** The first frame `command` names that is past `frameCeiling()`, or null. */
  private farFrame(command: DeckCommand): number | null {
    let frame: number;
    switch (command.kind) {
      case 'seek':
        frame = command.frame;
        break;
      case 'jump':
      case 'hot-cue':
        frame = command.target.startFrame;
        break;
      case 'loop-bounds':
        frame = command.startFrame;
        break;
      default:
        return null;
    }
    return frame > this.frameCeiling() ? frame : null;
  }

  /**
   * Takes a command the deck has accepted: fixes its `When`, logs it and flushes it. A `targets`
   * command drops, with a warning, the frames past the tune. With the log full, a sweepable command
   * (a speed, a nudge, a setting, a wrap) lands in the command before it when that one has not been
   * flushed and lands on the same frame, so the latest value of a fast control survives; any other
   * command is refused.
   */
  receive(input: DeckCommand): void {
    if (this.disposed) return;
    const command = input.kind === 'targets' ? this.withinTune(input) : input;
    const unsent = this.tap.firstUnsent();
    const when = command.when;
    let from: number;
    switch (when?.at) {
      case 'frame':
        from = Math.max(when.frame, unsent);
        break;
      case 'pass-end':
        from = Math.max(when.from ?? unsent, unsent);
        break;
      default:
        from = unsent;
    }
    const entry = this.log.push(command, null);
    if (entry === null) {
      if (!this.foldIntoLast(command, from)) {
        this.plugs.log?.warn(
          `dj: refused ${command.kind}: the command log of deck ${this.id} is full`,
        );
      }
      return;
    }
    entry.passEnd = when?.at === 'pass-end';
    entry.from = from;
    this.markPressed(entry, command);
    this.schedule(command.kind === 'load');
  }

  private markPressed(entry: LogEntry, command: DeckCommand): void {
    if (command.pressedAtMs !== undefined) entry.pressedAtMs = command.pressedAtMs;
    else if ('atMs' in command) entry.pressedAtMs = command.atMs;
  }

  /** A `targets` command without the frames past the tune; `command` itself when none is. */
  private withinTune(command: Extract<DeckCommand, { kind: 'targets' }>): DeckCommand {
    const ceiling = this.frameCeiling();
    const kept = command.frames.filter((frame) => frame <= ceiling);
    if (kept.length === command.frames.length) return command;
    this.plugs.log?.warn(
      `dj: targets on deck ${this.id} dropped ${command.frames.length - kept.length} frame(s) past the end of the tune (the deck holds frames up to ${ceiling})`,
    );
    return { ...command, frames: kept };
  }

  /** Puts `command` in the log's newest entry in place of what it held; false when that is not safe. */
  private foldIntoLast(command: DeckCommand, from: number): boolean {
    if (this.log.size === 0 || command.when?.at === 'pass-end') return false;
    const last = this.log.at(this.log.size - 1);
    const held = last.command;
    if (held === null || last.flushed || last.passEnd || last.from !== from) return false;
    if (held.kind !== command.kind || held.when?.at === 'pass-end') return false;
    switch (command.kind) {
      case 'speed':
      case 'nudge':
      case 'speed-jump':
      case 'loop-wraps':
        break;
      case 'setting':
        if (held.kind !== 'setting' || held.setting !== command.setting) return false;
        break;
      default:
        return false;
    }
    last.command = command;
    last.pressedAtMs = Number.NaN;
    this.markPressed(last, command);
    return true;
  }

  /** Answers a request. Requests read a deck and change nothing, and never wait for a flush. */
  request(request: DjRequest): void {
    if (this.disposed) return;
    switch (request.kind) {
      case 'describe':
        this.plugs.report(this.buildPicture());
        break;
      case 'registers':
        this.plugs.report(this.readRegisters());
        break;
      case 'keep-deliveries':
        this.deliveryCapacity = request.capacity;
        this.player.keepDeliveries(request.capacity);
        break;
      case 'deliveries':
        this.plugs.report(this.readDeliveries());
        break;
    }
  }

  /**
   * Points the deck at an output, or takes it off with null. An output with the sink the deck has
   * already changes only what differs (the lookahead, the far-end clock): the sink is not reset,
   * ended or begun again.
   */
  setOutput(output: DeckOutput | null): void {
    if (this.disposed || output === this.output) return;
    if (output !== null && !(Number.isFinite(output.lookaheadMs) && output.lookaheadMs > 0)) {
      this.plugs.log?.warn(`dj: refused output for deck ${this.id}: lookaheadMs must be above 0`);
      return;
    }
    const lookaheadChanged =
      this.lookaheadMs !== (output === null ? DEFAULT_LOOKAHEAD_MS : output.lookaheadMs);
    const previous = this.output;
    this.output = output;
    this.noOutputWarned = false;
    if (output !== null && previous !== null && output.sink === previous.sink) {
      this.retuneOutput(output, lookaheadChanged, output.targetClockHz !== previous.targetClockHz);
    } else if (this.clock.started) {
      this.switchWhileRendering(output, lookaheadChanged);
    } else {
      this.tap.switchTo(output === null ? null : output.sink, this.state.stream, null);
      if (this.hasTune) this.player.setTargetClock(output === null ? null : output.targetClockHz);
      if (lookaheadChanged) this.rebuildRing();
    }
    this.afterWork();
  }

  /**
   * Puts an opened tune in, ready and held paused at frame 0, running no init: neither its own
   * (the image stands for it) nor the outgoing tune's. Everything that tune had in play goes, the
   * frames the sink still holds of it included, so a deck that has just reached its end is put
   * another only once its last frame has passed. Never asks for the register record. Ignored while
   * an engine call is still settling; returns whether the tune went in.
   */
  putOpened(opened: OpenedTune, load: OpenedLoad): boolean {
    if (this.disposed) return false;
    // What was sent before this lands on the tune it was sent to.
    this.flush();
    if (this.settling > 0) {
      this.plugs.log?.warn(`dj: deck ${this.id}: cannot take a tune while it is settling`);
      return false;
    }
    this.keepsRing = true;
    // No `stop()`, which would run the old tune's init: `loadTune` halts the clock and the sink.
    this.letGoOfTune(null);
    // The pass a command waits for ends with its tune, so it waits for no later loop.
    this.resolvePassEnds(this.state.stream - 1);

    const player = this.player;
    const state = this.state;
    const { file, subtune, images, loopStart } = opened;
    const { trackLoop, grid } = load;
    this.opened = opened;
    this.openedTrackLoop = trackLoop;
    this.openedIntervalUs = opened.playIntervalUs;
    this.bytes = null;
    this.tuneRef = load.tune;
    this.chipModel = file.chips[0].model;
    state.grid =
      grid === null ? null : { beatFrames: grid.beatFrames, beatOneFrame: grid.beatOneFrame };
    player.loadTune(file, {
      subtune,
      image: images[0],
      held: loopStart === undefined ? images : [...images, loopStart],
    });
    this.hasTune = true;
    this.live.declareCaptures();
    this.slip.trackLoopStart = trackLoop?.loopStartFrame ?? null;
    // The engine is told of a loop only. Told of an end, it would drop the frames still held there.
    const loops = (trackLoop?.loopPeriodFrames ?? 0) > 0;
    const endedAt = trackLoop?.endedAtFrame ?? 0;
    this.endFrame = !loops && endedAt > 0 ? endedAt : Number.POSITIVE_INFINITY;
    if (loops) player.setTrackStructure(trackStructure(trackLoop));
    player.setTargetClock(this.output === null ? null : this.output.targetClockHz);
    player.placeAt(images[0]);
    state.snapshot = null;
    state.lastHandOffs = 0;
    state.cells[LAST_POSITION] = player.getPosition();
    state.cells[LAP] = 0;
    this.rebuildRing();
    this.phase = 'ready';
    this.setMuted(load.muted);
    this.afterWork();
    this.host.syncWake();
    return true;
  }

  /**
   * Moves a held deck with an opened tune to `frame`, or to its end when that comes first: from the
   * nearest of the tune's images at or before it, then on in silence.
   */
  placeAt(frame: number): void {
    if (this.disposed) return;
    const opened = this.opened;
    if (opened === null || this.clock.started || this.settling > 0) {
      this.plugs.log?.warn(`dj: deck ${this.id}: placeAt needs a held deck with an opened tune`);
      return;
    }
    const target = Math.min(tuneFrameOf(frame), this.endFrame);
    let image = opened.images[0];
    for (const candidate of opened.images) if (candidate.frame <= target) image = candidate;
    const loopStart = opened.loopStart;
    if (loopStart !== undefined && loopStart.frame <= target && loopStart.frame > image.frame) {
      image = loopStart;
    }
    const player = this.player;
    player.placeAt(image);
    player.runSilently(target - image.frame);
    this.state.cells[LAST_POSITION] = player.getPosition();
    this.afterWork();
  }

  /**
   * Starts a held deck with its first frame due at `dueMs`. Resolves once the engine has settled;
   * the caller then wakes the deck. A deck still waiting on its engine starts once it has settled,
   * unless it has been held, started, released or ejected meanwhile.
   */
  startAt(dueMs: number): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const settled = this.whenSettled();
    if (settled !== null) {
      const course = ++this.course;
      return settled.then(() => (course === this.course ? this.startAt(dueMs) : undefined));
    }
    this.course++;
    if (this.phase !== 'ready' || this.clock.started) {
      this.plugs.log?.warn(`dj: deck ${this.id}: startAt needs a held deck`);
      return Promise.resolve();
    }
    this.startedAtMs = dueMs;
    this.heldStopped = false;
    this.clock.dueFirstAt(dueMs);
    return this.settleOn(this.player.play());
  }

  /**
   * Ends the deck's part ahead of another tune taking its sink at `atMs`. The slot it gives up is
   * its last frame due at or before `atMs - LET_GO_MS`: the frames before the slot not yet rendered
   * are rendered now, and the slot and whatever follows it that the sink still holds are taken back.
   * After it the deck renders nothing.
   *
   * Returns when the slot falls due, or null when that frame has already sounded. A deck with no
   * frame due by then, and none sounded, gives them all up and answers `atMs - LET_GO_MS`.
   */
  finishBefore(atMs: number): number | null {
    if (this.disposed) return null;
    this.flush();
    const limit = atMs - LET_GO_MS;
    if (this.clock.started && this.settling === 0) {
      this.busy = true;
      try {
        this.drain(this.state.stream, limit, this.plugs.time.now());
      } finally {
        this.busy = false;
      }
    }
    const tap = this.tap;
    const base = tap.base;
    const oldest = Math.max(base, this.historyTop - HISTORY_FRAMES + 1);
    let slot = this.state.stream - 1;
    while (slot >= oldest && this.sentDueMs[slot % HISTORY_FRAMES] > limit) slot--;
    const from = Math.max(slot, base);
    const resume = base + tap.replaceFrom(from - base);
    this.clock.stop();
    this.rewindLanding = from;
    this.events.compact(this.retainAfterRewind);
    this.afterWork();
    this.host.syncWake();
    if (resume > from) return null;
    return slot < base ? limit : this.sentDueMs[slot % HISTORY_FRAMES];
  }

  /** Lets go of the sink, sending it nothing, and stops the clock. */
  release(): void {
    if (this.disposed) return;
    this.course++;
    this.tap.release();
    this.clock.stop();
    this.afterWork();
    this.host.syncWake();
  }

  /** Sizes the deck for `output` and takes its far-end clock, without touching its sink. */
  fit(output: DeckOutput): void {
    if (this.disposed || output === this.output) return;
    const lookaheadChanged = this.lookaheadMs !== output.lookaheadMs;
    this.output = output;
    this.noOutputWarned = false;
    if (!this.hasTune) return;
    this.player.setTargetClock(output.targetClockHz);
    if (lookaheadChanged) this.rebuildRing();
  }

  /** Puts a held deck on `output`, whose sink a start then begins. */
  attach(output: DeckOutput): void {
    if (this.disposed) return;
    this.fit(output);
    if (!this.tap.isOn(output.sink)) this.tap.switchTo(output.sink, this.state.stream, null);
  }

  /** Puts a held deck on a sink whose far end another deck left playing: a start begins nothing. */
  join(output: DeckOutput): void {
    if (this.disposed) return;
    this.fit(output);
    this.tap.join(output.sink);
  }

  /**
   * Takes the deck off its output and keeps its place: the first frame not heard is the next it
   * renders. The sink of a sounding deck is then silenced: reset, `gateOff` at once, end.
   */
  lift(gateOff: SidFrame): void {
    if (this.disposed) return;
    this.flush();
    if (!this.clock.started) {
      this.tap.release();
      return;
    }
    const frontier = this.state.stream;
    const landing = this.landingFrom(this.tap.firstUnsent());
    const sink = this.tap.release();
    this.restoreBefore(landing);
    // Counts nothing from the landing on as heard, so no command on those frames is dropped.
    this.tap.switchTo(null, this.state.stream, null);
    this.liftedTo = frontier;
    if (sink === null) return;
    sink.reset();
    sink.deliverNow(gateOff);
    sink.end();
  }

  /**
   * Puts a lifted deck on `output`. One that was sounding begins the sink, resends every register
   * and renders again up to where it had got; a held one only takes the output.
   */
  setDown(output: DeckOutput): void {
    if (this.disposed) return;
    if (!this.clock.started) {
      this.attach(output);
      this.afterWork();
      return;
    }
    const lookaheadChanged = this.lookaheadMs !== output.lookaheadMs;
    this.output = output;
    this.noOutputWarned = false;
    this.tap.switchTo(output.sink, this.state.stream, this.chipModel);
    this.busy = true;
    try {
      this.player.setTargetClock(output.targetClockHz);
      this.player.resendRegisters();
      if (lookaheadChanged) this.rebuildRing();
      else if (this.ring !== null) this.seedCurrent(this.ring);
      this.drain(this.liftedTo, Number.NEGATIVE_INFINITY, this.plugs.time.now());
    } finally {
      this.busy = false;
    }
    this.afterWork();
    this.host.syncWake();
  }

  /**
   * Pauses where the deck is, which on a sink that takes frames back is the first one not heard.
   * `stopped` differs only in what the picture says: the engine is not stopped, so playing on
   * replays nothing.
   */
  hold(as: 'paused' | 'stopped'): void {
    if (this.disposed || this.phase !== 'ready') return;
    this.course++;
    const pause: DeckCommand = { kind: 'pause', deck: this.id };
    this.stopPress = as === 'stopped' ? pause : null;
    this.receive(pause);
    this.flush();
  }

  /** Takes the tune out and leaves the deck empty, off its sink. The restore ring is kept. */
  eject(): void {
    if (this.disposed || this.phase === 'empty') return;
    this.flush();
    this.release();
    this.letGoOfTune(null);
    this.resolvePassEnds(this.state.stream - 1);
    this.hasTune = false;
    this.tuneRef = null;
    this.phase = 'empty';
    this.afterWork();
  }

  /** Whether the deck's reports reach the host from here; turned on, it sends a picture again. */
  setReporting(on: boolean): void {
    if (on === this.reporting) return;
    this.reporting = on;
    if (on) this.lastPictureSnapshot = null;
  }

  /**
   * Silences the deck's whole output, samples included, or lets it sound again, from the next frame
   * to render. The tune keeps moving, and the setting stays across loads.
   */
  setMuted(muted: boolean): void {
    if (this.disposed) return;
    const entry = this.log.push(null, null);
    if (entry === null) {
      this.plugs.log?.warn(`dj: refused a mute: the command log of deck ${this.id} is full`);
      return;
    }
    this.muted = muted;
    entry.muted = muted;
    entry.from = this.state.stream;
    this.schedule();
  }

  /**
   * Makes `change` to the deck's pace on the next frame to render, logged so a rewind makes it again.
   * It goes the way a command does, so a deck waiting on its engine makes it once that has settled.
   */
  repace(change: (pace: DeckPace) => void): void {
    if (this.disposed) return;
    const entry = this.log.push(null, null);
    if (entry === null) {
      this.plugs.log?.warn(`dj: refused a pace change: the command log of deck ${this.id} is full`);
      return;
    }
    entry.pace = change;
    entry.from = this.state.stream;
    this.schedule();
  }

  /** The package's wake: renders ahead into the output and flushes what has arrived. */
  wake(nowMs: number): void {
    if (this.disposed || this.busy) return;
    if (this.settling > 0) {
      this.afterWork();
      return;
    }
    this.catchUpTo(nowMs);
    this.run(nowMs, true);
  }

  /**
   * A deck far behind skips ahead rather than render a burst of frames that fell due long ago. A
   * deck at its end is not behind: nothing is due. A paced deck is anchored where it skipped to, and
   * its restore point is saved again to hold that.
   */
  private catchUpTo(nowMs: number): void {
    if (
      this.clock.started &&
      !this.atEnd &&
      nowMs - this.clock.nextDueMs > MAX_CATCH_UP_US / 1000
    ) {
      this.clock.skipTo(nowMs);
      this.catchUp = true;
      if (this.pace.stalled() && this.ring !== null) this.seedCurrent(this.ring);
    }
  }

  /** Stops the clock and disposes the engine and the runners it asked for. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.leaveBeatClock?.();
    this.clock.stop();
    this.player.dispose();
    this.replayRunner.dispose();
    this.prepareRunner?.dispose();
    this.log.clear();
    this.ring = null;
    this.held = null;
    this.reshapes = null;
  }

  // ---------------------------------------------------------------------------------------------
  // Flushing: one path for every command

  /**
   * Flushes now when nothing is held (a command lands at once, before the next tick), otherwise
   * after a microtask: several commands in one turn cost one rewind. A rewind already run since
   * the sink last passed a frame waits for the next wake instead, so a fast control costs at most
   * one re-render a frame. A load is the exception (`always`): it is rare, and one deferred to the
   * next wake would leave the engine's `play()` for after it, starting the new tune a wake late.
   */
  private schedule(always = false): void {
    if (this.disposed || this.settling > 0) return;
    const unsent = this.tap.firstUnsent();
    if (!this.busy) {
      if (unsent >= this.state.stream) {
        this.flush();
        return;
      }
      if (!always && unsent === this.lastRewindUnsent) return;
    }
    if (this.microtaskPending) return;
    this.microtaskPending = true;
    void Promise.resolve().then(() => {
      this.microtaskPending = false;
      this.detached(() => this.flush());
    });
  }

  /** Runs work no caller waits for. What it throws goes to a host that takes a deck's failures. */
  private detached(work: () => void): void {
    try {
      work();
    } catch (error) {
      if (this.host.deckFailed === undefined) throw error;
      this.host.deckFailed(this, error);
    }
  }

  private flush(): void {
    if (this.disposed || this.busy || this.settling > 0) return;
    this.run(this.plugs.time.now(), false);
    this.host.syncWake();
  }

  private run(nowMs: number, forward: boolean): void {
    this.busy = true;
    try {
      this.process(nowMs, forward);
    } finally {
      this.busy = false;
    }
    this.afterWork();
  }

  /**
   * Fixes the landing of every command that arrived since the last flush, shapes the frames the
   * sink holds again when every one that falls in them only shapes the output, and otherwise rewinds
   * to the earliest of them and re-renders to where the deck had got to (and on, when `forward`, as
   * far as the lookahead allows).
   */
  private process(nowMs: number, forward: boolean): void {
    const state = this.state;
    const log = this.log;
    const unsent = this.tap.firstUnsent();
    const frontier = state.stream;
    let earliest = NO_FRAME;
    for (let i = 0; i < log.size; i++) {
      const entry = log.at(i);
      if (entry.flushed) continue;
      entry.flushed = true;
      entry.fresh = true;
      if (entry.from < unsent) entry.from = unsent;
      entry.frame = entry.passEnd ? UNRESOLVED : entry.from;
      if (entry.from < earliest) earliest = entry.from;
    }

    let floor = unsent;
    let rewoundAt = -1;
    if (earliest < frontier && this.clock.started) {
      floor = this.reshape(earliest, frontier);
      if (floor === NO_RESHAPE) {
        rewoundAt = this.plugs.time.now();
        floor = this.rewind(earliest);
        if (floor >= frontier) rewoundAt = -1;
      }
    }
    for (let i = 0; i < log.size; i++) {
      const entry = log.at(i);
      if (!entry.fresh) continue;
      entry.fresh = false;
      if (entry.from < floor) entry.from = floor;
      if (!entry.passEnd && entry.frame < floor) entry.frame = floor;
    }

    this.drain(frontier, forward ? nowMs + this.lookaheadMs : Number.NEGATIVE_INFINITY, nowMs);

    if (rewoundAt >= 0) {
      const took = this.plugs.time.now() - rewoundAt;
      this.times[LAST_REWIND_MS] = took;
      if (took > this.times[WORST_REWIND_MS]) this.times[WORST_REWIND_MS] = took;
    }
  }

  /**
   * Puts the settings the flush's fresh entries carry into the frames the sink still holds, in place
   * of a rewind, when each of them only shapes the output (an offset, a hold, a pitch, Key, a lock)
   * and landing it changes nothing but how those frames are shaped. The frames are not rendered
   * again: the sink drops the ones from the landing frame, and each is shaped again from what it
   * was shaped from and handed back with the same number, due time and mark. The live engine takes
   * the settings with its restoring writes off, since the first shaped frame sent them already,
   * and the restore points saved after the landing are put in step when one is restored
   * (`restoreFrom`).
   *
   * Returns the frame the deck renders from: the frontier, which is where a command lands when the
   * sink had passed every held frame meanwhile, and then no entry has been applied. `NO_RESHAPE`
   * when the frames cannot be shaped again and nothing was changed, and the caller rewinds.
   */
  private reshape(wanted: number, frontier: number): number {
    const held = this.held;
    const reshapes = this.reshapes;
    if (held === null || reshapes === null || !this.canReshape(wanted, frontier, held, reshapes)) {
      return NO_RESHAPE;
    }
    const tap = this.tap;
    const resume = tap.base + tap.replaceFrom(wanted - tap.base);
    if (resume >= frontier) return frontier;
    this.lastRewindUnsent = tap.firstUnsent();

    const from = resume;
    const list = this.loops.listInPlay();
    const changes = this.changes;
    changes.clear();
    this.reshaper.work.set(list);
    const written = held.at(from - 1)?.inputs.values ?? this.lockWritten;
    const dueMs = held.at(from)?.dueAtMs ?? 0;
    const log = this.log;
    for (let i = 0; i < log.size; i++) {
      const entry = log.at(i);
      if (!entry.fresh || entry.from >= frontier) continue;
      const command = entry.command;
      if (command?.kind === 'setting') {
        list[command.setting] = command.value;
        changes.add(command.setting, command.value);
      } else if (command?.kind === 'flip-lock') {
        const value = flipLockValue(list, command.setting, command.lock, written);
        if (value !== null) {
          list[command.setting] = value;
          changes.add(command.setting, value);
        }
      }
      entry.fresh = false;
      entry.applied = true;
      entry.from = from;
      entry.frame = from;
      this.queueLanded(entry, from, dueMs, false);
    }

    this.reshaper.run(held, tap, from, frontier, changes, list);

    const player = this.player;
    player.setRestoringWrites(false);
    for (let i = 0; i < changes.distinctCount; i++) {
      applySetting(player, list, changes.distinct[i]);
    }
    player.setRestoringWrites(true);
    if (changes.distinctCount > 0) reshapes.add(from, frontier, changes);
    return frontier;
  }

  /**
   * Whether the held frames from `wanted` can be shaped again for the flush's fresh entries,
   * judged before anything is changed. It takes: every fresh entry that lands on a held frame is a
   * `setting` or a `flip-lock` of a setting that only shapes the output, fixed to one frame
   * (`wanted`) and not to the end of a pass; the engine playing, with no command applied on the
   * frame about to render; every frame from `wanted` to the frontier kept, one of them shaped, all
   * under the settings in play now (no hand-off since `wanted` rendered, no applied entry or
   * queued event that touches them after it, no landing fixed there); a lock's frame before
   * `wanted` kept and shaped; and room to note the reshape for the restore points.
   */
  private canReshape(
    wanted: number,
    frontier: number,
    held: HeldFrames,
    reshapes: ReshapeLog,
  ): boolean {
    if (!reshapes.hasRoom() || this.runStart < 0 || wanted < this.runStart) return false;
    if (this.watermark !== NOTHING_APPLIED) return false;
    if (this.player.getSnapshot().transport !== 'playing') return false;

    let locks = false;
    const log = this.log;
    for (let i = 0; i < log.size; i++) {
      const entry = log.at(i);
      const command = entry.command;
      if (entry.fresh) {
        if (entry.from >= frontier) continue;
        if (command === null || entry.from !== wanted || entry.passEnd) return false;
        if (command.kind === 'flip-lock') locks = true;
        else if (command.kind !== 'setting') return false;
        if (!isOutputOnly(command.setting)) return false;
      } else if (entry.applied && entry.frame > wanted && entry.frame < frontier) {
        if (command === null || !leavesStageAlone(command.kind)) return false;
      }
    }

    const events = this.events;
    for (let i = 0; i < events.size; i++) if (events.at(i).frame > wanted) return false;
    for (let i = 0; i < this.landingCount; i++) {
      const frame = this.landingFrame[i];
      if (frame > wanted && frame < frontier) return false;
    }

    const first = held.at(wanted);
    if (first === null || first.handOffs !== this.state.lastHandOffs) return false;
    let shaped = false;
    for (let frame = wanted; frame < frontier; frame++) {
      const record = held.at(frame);
      if (record === null) return false;
      if (record.shaped) shaped = true;
    }
    if (!shaped) return false;
    if (locks) {
      // The tune's last bytes before the landing frame, which a run's first frame has none of.
      if (wanted <= this.runStart) return false;
      for (let frame = wanted - 1; frame < frontier; frame++) {
        if (held.at(frame)?.shaped !== true) return false;
      }
    }
    return true;
  }

  /**
   * Puts the engine and the deck back to `slot`. A slot saved before a reshape lacks the settings
   * it put in the frames from its landing, so those go in again, with restoring writes off since
   * their frame has been sent: the lists first, then the engine, as the reshape itself did.
   */
  private restoreFrom(slot: RestoreSlot): void {
    const player = this.player;
    player.restoreState(slot.engine);
    this.state.restoreFrom(slot.deck);
    this.pace.restored();
    this.watermark = slot.appliedThrough;
    const reshapes = this.reshapes;
    if (reshapes === null) return;
    let quiet = false;
    const list = this.loops.listInPlay();
    for (let i = 0; i < reshapes.length; i++) {
      if (reshapes.seqAt(i) <= slot.reshaped || slot.frame < reshapes.fromAt(i)) continue;
      if (!quiet) {
        player.setRestoringWrites(false);
        quiet = true;
      }
      for (let j = 0; j < reshapes.settingsAt(i); j++) {
        const setting = reshapes.settingAt(i, j);
        list[setting] = reshapes.valueAt(i, j);
        applySetting(player, list, setting);
      }
    }
    if (quiet) player.setRestoringWrites(true);
  }

  /**
   * Restores the engine and the deck to the oldest restore point at or after `wanted` that the
   * sink and the engine allow, and drops the sink's held frames from there. Returns the frame the
   * deck now renders from; the frontier when nothing could be restored, so the command lands after
   * the held frames.
   */
  private rewind(wanted: number): number {
    const frontier = this.state.stream;
    const tap = this.tap;
    const player = this.player;
    const ring = this.ring;
    const snapshot = player.getSnapshot();
    // A restore is refused into a stopped or ended engine, and into a paused one unless it is in varispeed.
    const restorable =
      snapshot.transport === 'playing' ||
      (snapshot.transport === 'paused' && snapshot.tempo.varispeed);
    if (!restorable || ring === null) {
      this.frontierLandings++;
      return frontier;
    }

    let landing = wanted;
    let slot: RestoreSlot | null = null;
    for (;;) {
      slot = null;
      while (landing < frontier) {
        const candidate = ring.slotFor(landing);
        if (candidate !== null && (snapshot.transport === 'playing' || candidate.deck.varispeed)) {
          slot = candidate;
          break;
        }
        landing++;
      }
      if (slot === null) break;
      // The sink answers where replacements begin: later than asked when it passed more meanwhile.
      const resume = tap.base + tap.replaceFrom(landing - tap.base);
      if (resume === landing) break;
      landing = resume;
    }
    if (slot === null || landing > wanted) this.ringShort++;
    if (slot === null) return frontier;

    this.restoreFrom(slot);
    this.rewinds++;
    this.rewoundFrames += frontier - landing;
    this.rewindLanding = landing;
    this.events.compact(this.retainAfterRewind);
    this.resetPassEnds(landing);
    this.lastRewindUnsent = tap.firstUnsent();
    return landing;
  }

  /**
   * Applies what is due on each frame from the frontier on and renders it, until the clock stops,
   * the tune is at its end, a command has to wait, an engine call is settling, or the frame is not
   * wanted: before `until` it is re-rendered whatever its due time; from there on only while it
   * falls due by `limitMs`.
   */
  private drain(until: number, limitMs: number, nowMs: number): void {
    const state = this.state;
    const clock = this.clock;
    for (;;) {
      if (this.settling > 0 || this.disposed) return;
      const frame = state.stream;
      this.determinePassEnds(frame);
      if (!this.applyDue(frame)) return;
      if (this.settling > 0) return;
      if (!clock.started || this.phase !== 'ready') return;
      if (this.atEnd) {
        if (!this.fixLandingAtEnd(frame)) return;
        continue;
      }
      if (frame >= until) {
        // A deck a command has just moved off its end is as far behind as it sat there.
        if (limitMs !== Number.NEGATIVE_INFINITY) this.catchUpTo(nowMs);
        if (clock.nextDueMs > limitMs) return;
      }
      this.renderOne(frame, nowMs);
    }
  }

  /**
   * No tick runs at the end of a tune to notice that a waiting seek or jump became ready, so it is
   * looked at here. True when its landing was fixed on `frame`.
   */
  private fixLandingAtEnd(frame: number): boolean {
    if (this.state.waitingSeq === NOT_WAITING) return false;
    const prepared = this.player.getSnapshot().tune?.preparedFrames;
    return prepared !== undefined && this.watchWaiting(frame - 1, prepared);
  }

  /**
   * Applies, in arrival order, every entry due on `frame` that the restore point the deck is at
   * does not already contain, then the ready landings due on it. False when an entry that halts
   * the engine has to wait for the sink to pass the frames before it: a halt resets the sink, which
   * would drop them.
   */
  private applyDue(frame: number): boolean {
    const log = this.log;
    for (let i = 0; i < log.size; i++) {
      const entry = log.at(i);
      if (entry.frame !== frame || entry.seq <= this.watermark) continue;
      if (halts(entry) && this.clock.started && this.tap.firstUnsent() < frame) return false;
      this.apply(entry, frame);
      if (this.settling > 0) return true;
    }
    for (let i = 0; i < this.landingCount; i++) {
      if (this.landingFrame[i] === frame && this.state.waitingSeq === this.landingSeq[i]) {
        this.landReady(i, frame);
      }
    }
    return true;
  }

  /** Renders one frame, and runs the package's own logic for it before saving its restore point. */
  private renderOne(frame: number, nowMs: number): void {
    const state = this.state;
    const clock = this.clock;
    if (this.output === null && !this.noOutputWarned) {
      this.noOutputWarned = true;
      this.plugs.log?.warn(`dj: deck ${this.id} has no output: its frames go nowhere`);
    }
    const dueMs = clock.nextDueMs;
    const clamped = this.catchUp;
    this.catchUp = false;
    const before = this.player.getPosition();
    const held = this.held;
    const kept = held === null ? null : held.open(frame, state.lastHandOffs);
    this.player.keepFrameInputs(kept === null ? null : kept.inputs);
    state.stream = frame + 1;
    clock.tick(clamped);
    if (held !== null && kept !== null) {
      kept.shaped = this.player.frameInputsTaken();
      held.close();
    }

    this.afterTick(frame, before);
    const ring = this.ring;
    if (ring !== null) this.capture(ring.slotAfter(frame), frame, NOTHING_APPLIED);
    this.watermark = NOTHING_APPLIED;

    this.framesDelivered++;
    if (nowMs > dueMs) {
      this.lateFrames++;
      if (nowMs - dueMs > this.times[WORST_LATE_MS]) this.times[WORST_LATE_MS] = nowMs - dueMs;
    }
    this.reportUpdate(frame, dueMs);
    this.reportPictureIfChanged();
  }

  /**
   * The package's logic between ticks, for the frame that just rendered, with the playhead at
   * `before` as its tick began. The engine's snapshot is read first (by identity: nothing published
   * changed when it is the one last read), then what the frame showed: a hand-off or a wrap ends the
   * running loop's pass, a hand-off is the queued target running now (the only way a landing from
   * the queue is learnt), a loop change that is no longer pending has landed, and a waiting seek or
   * jump whose target became ready is fixed to land on the next frame, and a throw that reached the
   * deck's speed hands the record back. The restore point is saved after. The wrap is seen as the
   * playhead moving back; a lap's phase moves only with it. A running live loop follows the engine
   * too: it ends when the engine's loop is gone, and a shrink the engine took on becomes its bounds.
   * The pace is last, as an align moves the playhead.
   */
  private afterTick(frame: number, before: number): void {
    const state = this.state;
    const player = this.player;
    const snapshot = player.getSnapshot();
    let passEnded = false;
    if (snapshot !== state.snapshot) {
      state.snapshot = snapshot;
      const tune = snapshot.tune;
      if (tune !== null) {
        if (tune.handOffs > state.lastHandOffs) {
          passEnded = true;
          this.loops.handedOff(frame);
        } else if (
          state.pending !== null &&
          state.underneath === null &&
          tune.loopChange === null
        ) {
          // Not while a live loop runs: the change pending is the loop underneath's, held outside the engine.
          this.loops.changeLanded();
        }
        state.lastHandOffs = tune.handOffs;
        this.watchWaiting(frame, tune.preparedFrames);
      }
      this.resizeRing(snapshot);
    }
    if (state.liveOn) this.live.afterTick(snapshot);
    const position = player.getPosition();
    const last = state.cells[LAST_POSITION];
    if (position < last) {
      state.cells[LAP]++;
      if (snapshot.loop !== null) passEnded = true;
    }
    state.cells[LAST_POSITION] = position;
    if (passEnded) this.resolvePassEnds(frame);
    const settling = this.hand.afterTick();
    if (settling !== null) this.settleOn(settling);
    this.pace.afterTick(before, last);
  }

  // ---------------------------------------------------------------------------------------------
  // Applying commands

  /**
   * Applies one entry on `frame`, reusing the answers it got the first time, and queues its
   * `landed`. A press that starts a target on a deck that is not playing asks the engine to play
   * and returns: the deck settles, and the same entry is applied again once it has.
   */
  private apply(entry: LogEntry, frame: number): void {
    if (this.startsFirst(entry)) {
      entry.started = true;
      this.settleOn(this.player.play());
      return;
    }
    const dueMs = this.clock.nextDueMs;
    entry.applied = true;
    if (entry.seq > this.watermark) this.watermark = entry.seq;
    const command = entry.command;
    if (command === null) {
      if (entry.pace !== null) this.pace.make(entry.pace, entry);
      if (entry.muted !== null) this.player.setOutputGain(entry.muted ? 0 : 1);
      if (entry.record !== null) {
        this.player.setRegisterRecord(entry.record);
        if (this.noteStartsOf?.record !== entry.record) {
          this.noteStartsOf = { record: entry.record, starts: noteStarts(entry.record) };
        }
      }
      return;
    }
    const player = this.player;
    let endedLoop = endsLoop(command);
    let dropped = false;
    switch (command.kind) {
      case 'play':
        if (player.getSnapshot().transport !== 'playing') this.settleOn(player.play());
        break;
      case 'pause':
        player.pause();
        this.heldStopped = command === this.stopPress;
        break;
      case 'stop':
        this.clearWaiting();
        this.hand.letGo();
        this.loops.drop();
        player.stop();
        break;
      case 'seek':
        this.applySeek(entry, command.frame);
        break;
      case 'speed':
        this.setLayer(SPEED, command.value);
        break;
      case 'nudge':
        this.setLayer(NUDGE, command.amount);
        break;
      case 'speed-jump':
        this.setLayer(JUMP, command.amount);
        break;
      case 'repeat':
        player.setRepeatTrack(command.on);
        break;
      case 'setting':
        this.loops.setSetting(command.setting, command.value);
        break;
      case 'settings':
        dropped = !this.loops.setSettings(command.settingsIn, command.changes);
        break;
      case 'voice-hold':
        player.setVoiceHeld(command.voice, command.held);
        break;
      case 'flip-lock':
        this.flipLock(command.setting, command.lock);
        break;
      case 'targets':
        this.hostTargets = [...command.frames];
        this.declare();
        break;
      case 'load':
        this.applyLoad(command);
        break;
      case 'jump':
        endedLoop = this.loops.jump(entry, command.target);
        break;
      case 'hot-cue':
        endedLoop = this.loops.hotCue(entry, command.target);
        break;
      case 'cancel-queued':
        this.loops.cancelQueued();
        break;
      case 'let-go':
        endedLoop = this.loops.letGo();
        break;
      case 'stop-loop':
        if (this.state.waiting !== null) this.clearWaiting();
        this.loops.stopLoop();
        break;
      case 'loop-bounds':
        endedLoop = this.loops.loopBounds(entry, command);
        break;
      case 'loop-wraps':
        this.loops.loopWraps(command.wraps);
        break;
      case 'capture':
        this.queueCaptured(entry, frame, player.capturePosition());
        break;
      case 'tap':
        this.applyTap(entry, frame, command.atMs);
        break;
      case 'tap-end':
        this.state.endTapRun();
        break;
      case 'grid':
        this.setGrid(command.grid);
        if (command.grid !== null) this.queueGridFitted(entry, frame, command.grid, 0);
        break;
      case 'hand-touch':
        if (this.phase === 'ready') {
          this.hand.touch();
          // A touch on a deck that was not playing started the engine's clock and began its sink.
          this.afterBegin();
        }
        break;
      case 'hand-move':
        this.hand.move(command.travelFrames, command.atMs);
        break;
      case 'hand-lift':
        this.hand.lift(command.atMs, command.gripSeconds);
        break;
      case 'slip':
        this.slip.setOn(command.on);
        break;
      case 'live-loop-size':
        this.live.setSize(entry, command.lengthFrames);
        break;
      case 'live-loop':
        this.live.start(entry);
        break;
      case 'live-loop-end':
        endedLoop = this.live.end(entry);
        break;
      case 'live-loop-adopt':
        this.loops.adoptLive();
        break;
      default:
        // The rest never get here.
        break;
    }
    this.queueLanded(entry, frame, dueMs, dropped);
    if (endedLoop) this.endPass(frame, entry.seq);
  }

  /**
   * A one-bit switch's lock, in the settings in play. With `lock` absent it is a press: a held
   * switch is handed back, a released one is locked. `lock: true` locks a released switch and leaves
   * a held one as it is; `lock: false` hands it back. A lock puts the switch at the opposite of what
   * the tune has it at, which on a command landing on stream frame F is what the tune wrote in the
   * last frame rendered before F (F−1's play call, before any shaping: `written`, never `sent`). A
   * re-render restores the engine to F−1 first, so reading again gives the same answer and no first
   * answer is kept.
   */
  private flipLock(setting: number, lock: boolean | undefined): void {
    const list = this.loops.listInPlay();
    if (flipLockReadsTune(list, setting, lock)) {
      this.player.readRegisters(this.lockWritten, this.lockSent);
    }
    const value = flipLockValue(list, setting, lock, this.lockWritten);
    if (value !== null) this.loops.setSetting(setting, value);
  }

  /**
   * Whether `entry` is a press that starts or queues a target on a deck that is not playing: the
   * deck plays first. It never pauses, and never jumps while `play()` is still settling.
   */
  private startsFirst(entry: LogEntry): boolean {
    const command = entry.command;
    if (command === null || entry.started) return false;
    if (command.kind !== 'jump' && command.kind !== 'hot-cue') return false;
    if (this.player.getSnapshot().transport === 'playing') return false;
    if (command.kind === 'jump') return true;
    const resolved = this.loops.resolve(command.target);
    return resolved === RESOLVED_START || resolved === RESOLVED_QUEUE;
  }

  private queueLanded(entry: LogEntry, frame: number, dueMs: number, dropped: boolean): void {
    if (entry.eventState !== EVENT_NONE) return;
    const event = this.events.push(KIND_LANDED, frame);
    if (event === null) {
      this.plugs.log?.warn(`dj: deck ${this.id} dropped an event: its queue is full`);
      return;
    }
    event.entry = entry.index;
    event.seq = entry.seq;
    event.dueMs = dueMs;
    event.a = entry.command?.kind === 'hot-cue' ? this.loops.resolved : RESOLVED_NONE;
    event.b = this.state.ownInPlay ? 2 : 1;
    event.c = dropped ? 1 : 0;
    entry.eventState = EVENT_QUEUED;
  }

  /**
   * Queues a `captured` beside the `landed` of the entry that captured the playhead, which a
   * rewind keeps or discards with it. Nothing is reported with nothing loaded.
   */
  private queueCaptured(entry: LogEntry, frame: number, position: number | null): void {
    if (position === null || entry.eventState !== EVENT_NONE) return;
    const event = this.events.push(KIND_CAPTURED, frame);
    if (event === null) {
      this.plugs.log?.warn(`dj: deck ${this.id} dropped an event: its queue is full`);
      return;
    }
    event.entry = entry.index;
    event.seq = entry.seq;
    event.a = position;
  }

  /**
   * A tap on `frame`: marks where the playhead was at host time `atMs`, adds the mark to the run
   * and, from the fourth mark of it, fits a grid to the tune's note starts. A fit that is not the
   * grid the deck plays on replaces it at once, and the crossing lines follow it (`setGrid`). Every
   * fit is reported. A tap on a deck that is not playing, or
   * before the register record has arrived, does nothing and says so the first time.
   *
   * The mark is a first answer: the history behind it is rewritten by re-renders, so a
   * re-application reuses it. It looks only at frames before `frame`, never at the held ones a flush
   * is about to re-render, so a replay at `frame` marks the same one. The fit is made again on every
   * application, because the run in force can differ on a replay: a tap landing ahead of this one
   * adds a mark before it. Fitting allocates, between ticks, never on the frame path.
   */
  private applyTap(entry: LogEntry, frame: number, atMs: number): void {
    const state = this.state;
    const snapshot = this.player.getSnapshot();
    if (snapshot.transport !== 'playing') {
      this.tapIgnored(entry, 'tap on a deck that is not playing');
      return;
    }
    const known = this.noteStartsOf;
    if (known === null || (snapshot.tune?.recordedFrames ?? null) === null) {
      this.tapIgnored(entry, 'tap before the register record has arrived');
      return;
    }
    if (Number.isNaN(entry.mark)) entry.mark = this.markAt(state.stream - 1, atMs);
    state.addTapMark(entry.mark);
    const taps = state.tapCount;
    if (taps < FIT_FROM_TAPS) return;
    const fit = fitBeatGrid(state.tapRun(), known.starts);
    if (fit === null) return;
    const grid = state.grid;
    if (
      grid === null ||
      grid.beatFrames !== fit.beatFrames ||
      grid.beatOneFrame !== fit.beatOneFrame
    ) {
      this.setGrid(fit);
    }
    this.queueGridFitted(entry, frame, fit, taps);
  }

  /**
   * Makes `grid` the grid the deck plays on, and has the engine save images at its lines from here.
   * The engine's pool keeps one shape, so no restore point is lost and none is made again: a point
   * saved before holds the grid and the lines it was saved under, and the command that set this one
   * lands again from the log when a rewind goes back past it. Allocates only the small arrays of a
   * declaration, between ticks.
   */
  private setGrid(grid: Grid | null): void {
    this.state.grid = grid;
    this.live.declareCaptures();
  }

  private tapIgnored(entry: LogEntry, why: string): void {
    if (entry.warned) return;
    entry.warned = true;
    this.plugs.log?.warn(`dj: deck ${this.id}: ${why}`);
  }

  /**
   * The position the playhead had at host time `atMs`, from the frames delivered up to `last`: the
   * latest frame due at or before it, the newest when `atMs` is after them all and the oldest kept
   * when it is before them all. With no frame delivered since the load, where the playhead is now.
   */
  private markAt(last: number, atMs: number): number {
    const oldest = Math.max(this.historyFrom, this.historyTop - HISTORY_FRAMES + 1);
    if (this.historyFrom < 0 || last < oldest) return this.player.getPosition();
    for (let frame = last; frame > oldest; frame--) {
      const slot = frame % HISTORY_FRAMES;
      if (this.sentDueMs[slot] <= atMs) return this.sentPosition[slot];
    }
    return this.sentPosition[oldest % HISTORY_FRAMES];
  }

  /** Queues a `grid-fitted` beside the `landed` of the tap that fitted it; a rewind keeps or discards both. */
  private queueGridFitted(entry: LogEntry, frame: number, grid: Grid, taps: number): void {
    if (entry.eventState !== EVENT_NONE) return;
    const event = this.events.push(KIND_GRID_FITTED, frame);
    if (event === null) {
      this.plugs.log?.warn(`dj: deck ${this.id} dropped an event: its queue is full`);
      return;
    }
    event.entry = entry.index;
    event.seq = entry.seq;
    event.a = grid.beatFrames;
    event.b = grid.beatOneFrame;
    event.c = taps;
  }

  /** Changes one tempo layer, and the engine's tempo when the effective tempo moved. */
  private setLayer(cell: number, value: number): void {
    const state = this.state;
    const before = effectiveTempo(state.speed, state.nudge, state.jump);
    state.cells[cell] = value;
    const after = effectiveTempo(state.speed, state.nudge, state.jump);
    if (after !== before) this.player.setTempo(after);
  }

  /**
   * A seek, in tune frames. While playing, a target the engine holds an image for lands at once;
   * any other is declared and waited for, playing on, and lands on the frame after the one that
   * first shows it ready. The engine would replay an unprepared seek off-thread, whose landing time
   * would depend on the worker, so it is never asked to while playing. A deck that is not playing
   * awaits the engine's own seek (settling), and seeks held behind it collapse to the latest.
   */
  private applySeek(entry: LogEntry, asked: number): void {
    const player = this.player;
    // Rounded and bounded as the engine rounds a seek, so a frame is the same one wherever it is kept.
    const tuneFrame = tuneFrameOf(asked);
    const target = frames(tuneFrame);
    this.slip.abandon();
    this.loops.drop();
    this.clearWaiting();
    if (!this.clock.started || player.getSnapshot().transport !== 'playing') {
      if (!this.supersededSeek(entry)) this.settleOn(player.seek(target));
      return;
    }
    if (entry.ready === ANSWER_UNASKED) {
      const prepared = player.getSnapshot().tune?.preparedFrames ?? [];
      entry.ready = prepared.includes(target) ? ANSWER_YES : ANSWER_NO;
    }
    if (entry.ready === ANSWER_YES) {
      this.seekPrepared(target);
      return;
    }
    this.rememberSeek(tuneFrame);
    this.state.wait(tuneFrame, entry.seq);
    this.declare();
  }

  /** Whether a seek still to be applied on the same frame will move the playhead after this one. */
  private supersededSeek(entry: LogEntry): boolean {
    for (let i = 0; i < this.log.size; i++) {
      const later = this.log.at(i);
      if (later.seq > entry.seq && later.command?.kind === 'seek' && later.frame === entry.frame) {
        return true;
      }
    }
    return false;
  }

  /** Seeks to `target` when its image is held, and says whether it did; otherwise warns and seeks nothing. */
  private seekPrepared(target: ReturnType<typeof frames>): boolean {
    if (this.player.getSnapshot().tune?.preparedFrames.includes(target)) {
      void this.player.seek(target);
      return true;
    }
    this.plugs.log?.warn(`dj: deck ${this.id} ignored a seek to ${target}: its image is not held`);
    return false;
  }

  /**
   * Lands a waiting seek or jump on the frame its readiness fixed, and reports `jump-landed` only
   * when it landed: one whose image was withdrawn since is ignored with a warning. A jump that
   * replaced a running loop ends that loop's pass. A seek that a live loop's fold-in waited for sets the loop it left
   * underneath again first.
   */
  private landReady(index: number, frame: number): void {
    const state = this.state;
    const target = state.waiting;
    const settings = state.waitingSettings;
    const seq = state.waitingSeq;
    state.stopWaiting();
    let endedLoop = false;
    let landed: boolean;
    if (target === null) {
      // A fold-in's landing: the loop it left underneath comes back, set before the seek as a jump's is.
      if (state.underneath !== null) {
        this.loops.resumeUnderneath(null);
        state.underneath = null;
      }
      landed = this.seekPrepared(frames(this.landingTune[index]));
    } else {
      const outcome = this.loops.land(target, settings);
      landed = outcome !== LAND_IGNORED;
      endedLoop = outcome === LAND_OVER_LOOP;
    }
    if (landed) {
      const event = this.events.push(KIND_JUMP_LANDED, frame);
      if (event !== null) {
        event.a = target === null ? this.landingTune[index] : target.startFrame;
        event.b = target === null || target.endFrame === null ? -1 : target.endFrame;
        event.c = 1;
      }
    }
    if (endedLoop) this.endPass(frame, seq);
  }

  /**
   * Makes `target` the one waiting for `tuneFrame`, declared like a seek's so a landing a rewind
   * re-renders finds its image.
   */
  private waitOn(
    tuneFrame: number,
    seq: number,
    target: JumpTarget,
    settings: JumpSettings | null,
  ): void {
    this.clearWaiting();
    this.rememberSeek(tuneFrame);
    this.state.wait(tuneFrame, seq, target, settings);
    this.declare();
  }

  /** What the part that holds the loops asks of this deck. Made once, so a call allocates no closure. */
  private loopsHost(): LoopsHost {
    return {
      wait: (tuneFrame, seq, target, settings) => this.waitOn(tuneFrame, seq, target, settings),
      stopWaiting: () => this.clearWaiting(),
      jumpLanded: (frame, target) => this.queueHandOff(frame, target),
      warn: (message) => this.plugs.log?.warn(`dj: deck ${this.id}: ${message}`),
    };
  }

  /** What the part that holds the live loop asks of this deck. Made once, so a call allocates no closure. */
  private liveLoopHost(): LiveLoopHost {
    return {
      captures: this.loopCaptures,
      grid: () => this.state.grid,
      awaitFold: (tuneFrame, seq) => {
        this.clearWaiting();
        this.rememberSeek(tuneFrame);
        this.state.wait(tuneFrame, seq);
        this.declare();
      },
      warn: (message) => this.plugs.log?.warn(`dj: deck ${this.id}: ${message}`),
    };
  }

  /**
   * Queues the `jump-landed` of a hand-off made in the tick that rendered `frame`. The event is
   * tagged with that frame, so a rewind to the frame after keeps what its restore point already
   * holds; the landing it reports is the frame after, the first the new loop plays.
   */
  private queueHandOff(frame: number, target: JumpTarget): void {
    const event = this.events.push(KIND_JUMP_LANDED, frame);
    if (event === null) {
      this.plugs.log?.warn(`dj: deck ${this.id} dropped an event: its queue is full`);
      return;
    }
    event.a = target.startFrame;
    event.b = target.endFrame === null ? -1 : target.endFrame;
    event.c = 0;
  }

  /**
   * After the tick that rendered `frame`, notes a waiting seek's target ready. Its landing is fixed
   * once, at the next frame, in a list a rewind does not undo: the engine does not save which
   * images are prepared, so a re-render would otherwise find the target ready earlier than it
   * first was. True when this call fixed it.
   */
  private watchWaiting(frame: number, prepared: readonly number[]): boolean {
    const seq = this.state.waitingSeq;
    if (seq === NOT_WAITING) return false;
    for (let i = 0; i < this.landingCount; i++) if (this.landingSeq[i] === seq) return false;
    const tuneFrame = this.state.waitingFrame;
    if (!prepared.includes(tuneFrame)) return false;
    if (this.landingCount === LANDINGS_KEPT) this.removeLanding(0);
    this.landingSeq[this.landingCount] = seq;
    this.landingFrame[this.landingCount] = frame + 1;
    this.landingTune[this.landingCount] = tuneFrame;
    this.landingCount++;
    return true;
  }

  /** A command replaces or cancels the wait: its fixed landing goes with it. */
  private clearWaiting(): void {
    const seq = this.state.waitingSeq;
    if (seq === NOT_WAITING) return;
    for (let i = 0; i < this.landingCount; i++) {
      if (this.landingSeq[i] === seq) {
        this.removeLanding(i);
        break;
      }
    }
    this.state.stopWaiting();
  }

  private removeLanding(index: number): void {
    for (let i = index + 1; i < this.landingCount; i++) {
      this.landingSeq[i - 1] = this.landingSeq[i];
      this.landingFrame[i - 1] = this.landingFrame[i];
      this.landingTune[i - 1] = this.landingTune[i];
    }
    this.landingCount--;
  }

  /**
   * A seek's or a jump's frame stays declared beside the host's, so a landing a rewind re-renders
   * finds its image.
   */
  private rememberSeek(tuneFrame: number): void {
    if (this.recentSeeks.includes(tuneFrame)) return;
    this.recentSeeks.push(tuneFrame);
    if (this.recentSeeks.length > SEEK_FRAMES_KEPT) this.recentSeeks.shift();
  }

  /** Declares the host's targets and the frames recently waited for, sorted and unique. */
  private declare(): void {
    const set = new Set<number>([...this.hostTargets, ...this.recentSeeks]);
    this.player.setJumpTargets([...set].sort((a, b) => a - b).map((frame) => frames(frame)));
  }

  // ---------------------------------------------------------------------------------------------
  // The end of a pass: `pass-end` commands

  /**
   * Fixes, at the start of its `from` frame, whether a loop runs there. With none, a `pass-end`
   * entry lands on that frame; with one, it waits for the end of the pass. A `jump` is the
   * exception: it lands on `from` either way, and with a loop running it queues in the engine,
   * which makes the end of the pass its own.
   */
  private determinePassEnds(frame: number): void {
    for (let i = 0; i < this.log.size; i++) {
      const entry = this.log.at(i);
      if (!entry.passEnd || entry.loopAtFrom !== LOOP_UNKNOWN || entry.from > frame) continue;
      if (this.player.getSnapshot().loop === null) {
        entry.loopAtFrom = LOOP_NO;
        entry.frame = frame;
      } else {
        entry.loopAtFrom = LOOP_YES;
        if (entry.command?.kind === 'jump') entry.frame = frame;
      }
    }
  }

  /** The tick that rendered `frame` showed the end of a pass: the entries waiting for it land on the next frame. */
  private resolvePassEnds(frame: number): void {
    for (let i = 0; i < this.log.size; i++) {
      const entry = this.log.at(i);
      if (!entry.passEnd || entry.loopAtFrom !== LOOP_YES || entry.from > frame) continue;
      if (entry.frame === UNRESOLVED || entry.frame > frame + 1) entry.frame = frame + 1;
    }
  }

  /**
   * A command that ended the running loop before its wrap ends the pass early: the `pass-end`
   * entries still waiting apply on this frame, right after it, so none waits for a later,
   * unrelated loop.
   */
  private endPass(frame: number, endedBy: number): void {
    for (let i = 0; i < this.log.size; i++) {
      const entry = this.log.at(i);
      if (!entry.passEnd || entry.from > frame) continue;
      if (entry.frame !== UNRESOLVED && entry.frame <= frame) continue;
      entry.frame = frame;
      entry.cascadedBy = endedBy;
      this.apply(entry, frame);
    }
  }

  /**
   * A rewind to `landing` undoes what the frames from there on showed: the ends of passes are
   * found again. An entry an ending command applied right after itself waits for that command
   * again, so a re-render keeps the order (the command, then the entry) and not arrival order;
   * unless the restore point already holds both.
   */
  private resetPassEnds(landing: number): void {
    for (let i = 0; i < this.log.size; i++) {
      const entry = this.log.at(i);
      if (!entry.passEnd) continue;
      if (entry.from >= landing) {
        entry.loopAtFrom = LOOP_UNKNOWN;
        entry.frame = UNRESOLVED;
        entry.cascadedBy = 0;
      } else if (entry.frame >= landing) {
        const contained = entry.frame === landing && entry.cascadedBy <= this.watermark;
        if (entry.cascadedBy !== 0 && !contained) {
          entry.frame = UNRESOLVED;
          entry.cascadedBy = 0;
        } else if (entry.cascadedBy === 0 && entry.frame > landing) {
          entry.frame = UNRESOLVED;
        }
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Settling: engine calls that return a promise

  /**
   * Waits on an engine call: the deck renders nothing, and later commands are held, until it resolves.
   * The returned promise resolves once the deck has settled.
   */
  private settleOn(promise: Promise<void>): Promise<void> {
    this.settling++;
    const done = (): void => {
      this.settling--;
      if (this.settling === 0) this.detached(() => this.settled());
    };
    this.settlement = promise.then(done, (error: unknown) => {
      if (this.host.deckFailed === undefined) {
        this.plugs.log?.warn(`dj: deck ${this.id}: ${describeError(error)}`);
      } else {
        this.host.deckFailed(this, error);
      }
      done();
    });
    return this.settlement;
  }

  private settled(): void {
    if (this.disposed) return;
    this.afterBegin();
    this.flush();
  }

  /**
   * After a `begin` (the engine's `play()` has resolved), starts the pace and saves the restore point
   * for the state before the run's first frame. It already holds the commands applied on that
   * frame, and records the last of them, so a rewind to it never applies the `play` twice.
   */
  private afterBegin(): void {
    if (this.tap.beginCount === this.beginSeen) return;
    this.beginSeen = this.tap.beginCount;
    if (!this.clock.started) return;
    this.pace.started();
    if (this.ring === null) return;
    this.runStart = this.state.stream;
    this.capture(this.ring.startRun(this.runStart), this.runStart - 1, this.watermark);
  }

  // ---------------------------------------------------------------------------------------------
  // The beat clock

  /**
   * The beat clock changed, between ticks. A following deck takes the new map at once, and after a
   * moved beat goes after it on the next frame to render.
   */
  private beatClockChanged(change: BeatClockChange): void {
    if (this.disposed || change === 'lead') return;
    this.pace.mapChanged(change);
    if (change === 'beat' && this.pace.following) this.repace(followMovedBeat);
  }

  /** The tune frame a deck running forward in silence must stop short of, or Infinity. */
  private runLimit(): number {
    const snapshot = this.player.getSnapshot();
    const trackEnd = snapshot.repeatTrack ? null : snapshot.basis.trackEndFrame;
    return Math.min(this.endFrame, trackEnd ?? Number.POSITIVE_INFINITY);
  }

  // ---------------------------------------------------------------------------------------------
  // Restore points

  /** Saves the engine and the deck into `slot`, as the state after `frame`. */
  private capture(slot: RestoreSlot, frame: number, appliedThrough: number): void {
    this.state.varispeed = this.player.getSnapshot().tempo.varispeed;
    this.player.saveState(slot.engine);
    this.state.saveInto(slot.deck);
    slot.frame = frame;
    slot.appliedThrough = appliedThrough;
    slot.reshaped = this.reshapes === null ? 0 : this.reshapes.count;
  }

  /**
   * Gives the deck a ring sized for the lookahead and the tune's rate. A deck that uses `putOpened`
   * keeps the one it holds while it has the slots needed, since making one costs milliseconds and
   * megabytes; otherwise a new one is made. Allocates, so it is called off the frame path and between
   * ticks. A run under way keeps its current frame: the ring is re-seeded from the live state, and
   * only the restore points behind it are lost.
   */
  private rebuildRing(): void {
    if (!this.hasTune) {
      this.ring = null;
      this.held = null;
      this.reshapes = null;
      return;
    }
    const snapshot = this.player.getSnapshot();
    const tuneIntervalUs = Math.min(
      snapshot.tempo.effectiveIntervalUs * snapshot.tempo.multiplier,
      this.openedIntervalUs,
    );
    const slots = RestoreRing.slotsFor(this.lookaheadMs, tuneIntervalUs);
    let ring = this.ring;
    if (ring !== null && this.keepsRing && ring.capacity >= slots) {
      ring.forget();
    } else {
      ring = new RestoreRing(
        slots,
        () => ({
          engine: this.player.createSavedState(),
          deck: this.state.createState(),
          frame: 0,
          appliedThrough: NOTHING_APPLIED,
          reshaped: 0,
        }),
        this.loopCaptures ? CROSSING_IMAGES : 0,
      );
      this.ring = ring;
      this.held = new HeldFrames(ring.capacity);
      this.reshapes = new ReshapeLog(ring.capacity * 2 + 8);
    }
    ring.startRun(this.runStart);
    if (this.clock.started) this.seedCurrent(ring);
  }

  /**
   * Re-seeds the restore point for the state the deck is in now. With no run begun yet (the engine's
   * `play()` still settling) there is none to seed: `afterBegin` saves the first.
   */
  private seedCurrent(ring: RestoreRing): void {
    if (this.runStart < 0) return;
    const frontier = this.state.stream;
    if (frontier === this.runStart) {
      this.capture(ring.startRun(this.runStart), frontier - 1, this.watermark);
    } else {
      this.capture(ring.slotAfter(frontier - 1), frontier - 1, this.watermark);
    }
  }

  /** The tune's own rate changed what the ring must hold: rebuild it. A kept ring only grows. */
  private resizeRing(snapshot: PlayerSnapshot): void {
    const ring = this.ring;
    if (ring === null || snapshot.tune === null) return;
    const tuneIntervalUs = snapshot.tempo.effectiveIntervalUs * snapshot.tempo.multiplier;
    if (tuneIntervalUs <= 0) return;
    const slots = RestoreRing.slotsFor(this.lookaheadMs, tuneIntervalUs);
    if (this.keepsRing ? slots > ring.capacity : slots !== ring.capacity) this.rebuildRing();
  }

  // ---------------------------------------------------------------------------------------------
  // The output

  /**
   * Switches the output of a deck that is rendering: the old sink is reset and ended, the new one
   * begins with the tune's chip model, and the frames the old sink had not passed are re-rendered
   * into it, with the new far-end clock set from the first of them. A restore queues no resync and
   * core has no public one, so a sink switched in while playing gets only the registers that
   * change after the switch (the cutover resends them).
   */
  private switchWhileRendering(output: DeckOutput | null, lookaheadChanged: boolean): void {
    const tap = this.tap;
    const frontier = this.state.stream;
    const start = this.landingFrom(tap.firstUnsent());
    tap.switchTo(output === null ? null : output.sink, start, this.chipModel);

    this.busy = true;
    try {
      this.restoreBefore(start);
      this.player.setTargetClock(output === null ? null : output.targetClockHz);
      if (lookaheadChanged) this.rebuildRing();
      else if (this.ring !== null) this.seedCurrent(this.ring);
      if (start < frontier) this.drain(frontier, Number.NEGATIVE_INFINITY, this.plugs.time.now());
    } finally {
      this.busy = false;
    }
  }

  /**
   * The first frame from `unsent` that a restore point can re-render a playing deck from, or the
   * frontier when there is none.
   */
  private landingFrom(unsent: number): number {
    const frontier = this.state.stream;
    const ring = this.ring;
    if (unsent >= frontier || ring === null || this.player.getSnapshot().transport !== 'playing') {
      return frontier;
    }
    let landing = unsent;
    while (landing < frontier && ring.slotFor(landing) === null) landing++;
    if (landing > unsent) this.ringShort++;
    return landing;
  }

  /** Restores to the point before `landing`, which `landingFrom` gave, and forgets what followed. */
  private restoreBefore(landing: number): void {
    const slot = landing < this.state.stream ? this.ring?.slotFor(landing) : null;
    if (!slot) return;
    this.restoreFrom(slot);
    this.rewindLanding = landing;
    this.events.compact(this.retainAfterRewind);
    this.resetPassEnds(landing);
  }

  /**
   * Changes the lookahead and the far-end clock of an output whose sink stays. A deck that is
   * rendering takes back the frames the sink still holds, as a rewind does, and renders them again
   * under the new clock into a ring of the new size; the sink itself is never touched but for the
   * frames it is asked to drop.
   */
  private retuneOutput(output: DeckOutput, lookaheadChanged: boolean, clockChanged: boolean): void {
    if (!lookaheadChanged && !clockChanged) return;
    if (!this.clock.started) {
      if (this.hasTune && clockChanged) this.player.setTargetClock(output.targetClockHz);
      if (lookaheadChanged) this.rebuildRing();
      return;
    }
    const frontier = this.state.stream;
    this.busy = true;
    try {
      const rewindable = this.ring !== null && this.player.getSnapshot().transport === 'playing';
      const landing = rewindable ? this.rewind(this.tap.firstUnsent()) : frontier;
      if (clockChanged) this.player.setTargetClock(output.targetClockHz);
      if (lookaheadChanged) this.rebuildRing();
      else if (this.ring !== null) this.seedCurrent(this.ring);
      if (landing < frontier) this.drain(frontier, Number.NEGATIVE_INFINITY, this.plugs.time.now());
    } finally {
      this.busy = false;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Loading

  /**
   * Step one of a load, on its landing frame: let go of everything the old tune had in play and
   * stop the engine. The rest of the load waits on the host's bytes; nothing renders meanwhile, so
   * the stream frame does not move and the landing is deterministic.
   */
  private applyLoad(command: LoadCommand): void {
    const player = this.player;
    const transportBefore = this.phase === 'ready' ? player.getSnapshot().transport : 'stopped';
    this.letGoOfTune(() => player.stop());
    this.phase = 'loading';
    const ends: Ends =
      command.ends ??
      (transportBefore === 'playing' || transportBefore === 'paused' ? transportBefore : 'stopped');
    void this.runLoad(command, this.generation, ends);
  }

  /**
   * Lets go of everything the tune in the deck had in play, ahead of another: what waits on it, its
   * loops, the hand, the tempo layers, the settings and the counters. `halt` stops the engine at the
   * point where that is safe, or is null when what follows halts it.
   */
  private letGoOfTune(halt: (() => void) | null): void {
    const player = this.player;
    this.generation++;
    this.clearWaiting();
    this.landingCount = 0;
    this.historyFrom = -1;
    this.historyTop = -1;
    this.noteStartsOf = null;
    this.state.endTapRun();
    this.hostTargets = [];
    this.recentSeeks = [];
    this.stopPress = null;
    this.heldStopped = false;
    this.opened = null;
    this.openedIntervalUs = Number.POSITIVE_INFINITY;
    this.endFrame = Number.POSITIVE_INFINITY;
    this.pace.reset();
    if (this.keepsRing) {
      this.ring?.forget();
    } else {
      this.ring = null;
      this.held = null;
      this.reshapes = null;
    }
    this.runStart = -1;
    if (this.hasTune) {
      this.hand.letGo();
      this.loops.drop();
      halt?.();
      const state = this.state;
      state.cells[SPEED] = 1;
      state.cells[NUDGE] = 0;
      state.cells[JUMP] = 0;
      player.setTempo(1);
      player.setJumpTargets([]);
    }
    this.resetSettings();
    this.error = null;
    this.framesDelivered = 0;
    this.lateFrames = 0;
    this.rewinds = 0;
    this.rewoundFrames = 0;
    this.ringShort = 0;
    this.frontierLandings = 0;
    this.times.fill(0);
  }

  /**
   * Everything the settings hold goes home, with or without a tune (a `settings` can land on a deck
   * that has none): both lists, the loop's own out of play, and the engine's offsets, holds, pitches,
   * mutes and voice holds.
   */
  private resetSettings(): void {
    const state = this.state;
    const player = this.player;
    homeList(state.mainSettings);
    homeList(state.loopSettings);
    state.ownInPlay = false;
    applyList(player, state.mainSettings);
    player.clearVoiceMutes();
    for (let voice = 0; voice < VOICE_COUNT; voice++) player.setVoiceHeld(voice, false);
  }

  private async runLoad(command: LoadCommand, generation: number, ends: Ends): Promise<void> {
    let bytes: Uint8Array;
    try {
      bytes =
        this.tuneRef === command.tune && this.bytes !== null
          ? this.bytes
          : await this.plugs.fetchTune(command.tune);
    } catch (error) {
      this.failLoad(command, generation, describeError(error));
      return;
    }
    await Promise.resolve();
    if (generation !== this.generation || this.disposed) return;

    let file: SidFile;
    try {
      file = parseSidFile(bytes);
    } catch (error) {
      this.failLoad(command, generation, describeError(error));
      return;
    }
    try {
      this.installTune(command, file, bytes);
    } catch (error) {
      this.failLoad(command, generation, describeError(error));
      return;
    }

    const player = this.player;
    const loaded = this.events.push(KIND_LOADED, this.state.stream);
    if (loaded !== null) {
      loaded.sticky = true;
      loaded.text = command.tune;
      loaded.a = player.getSnapshot().tune?.subtune ?? command.subtune;
      loaded.b = player.getSnapshot().tune?.subtuneCount ?? 1;
    }
    this.phase = 'ready';
    // The transport the load ends in. `play()` is awaited: it sets the transport only after its
    // clock start resolves, so a `pause()` any earlier would do nothing. The deck is settling
    // before `loaded` goes out, so a press the host sends on it is held, not run ahead of `play()`.
    if (ends !== 'stopped') this.settleOn(this.begin(ends));
    this.afterWork();
    this.host.syncWake();
    void this.requestRecord(bytes, generation);
  }

  private async begin(ends: Ends): Promise<void> {
    await this.player.play();
    if (ends === 'paused') this.player.pause();
  }

  /** Steps two and three of a load: the engine takes the tune and the deck's state is made to match it. */
  private installTune(command: LoadCommand, file: SidFile, bytes: Uint8Array): void {
    const player = this.player;
    const state = this.state;
    this.bytes = bytes;
    this.tuneRef = command.tune;
    this.chipModel = file.chips[0].model;
    state.grid = command.grid ?? null;
    player.loadTune(file);
    this.hasTune = true;
    this.live.declareCaptures();
    this.slip.trackLoopStart = command.trackLoop?.loopStartFrame ?? null;
    if (command.subtune !== file.startSong) player.selectSubtune(command.subtune);
    player.setTrackStructure(trackStructure(command.trackLoop));
    player.setTargetClock(this.output === null ? null : this.output.targetClockHz);

    state.cells[SPEED] = command.speed ?? 1;
    player.setTempo(effectiveTempo(state.speed, state.nudge, state.jump));
    // The engine carries holds and offsets across a load, so the whole list is written: what the
    // load does not name goes home, and a `settings` that landed while the load waited is overwritten.
    readList(command.settings, state.mainSettings);
    applyList(player, state.mainSettings);
    state.snapshot = null;
    state.lastHandOffs = 0;
    state.cells[LAST_POSITION] = player.getPosition();
    state.cells[LAP] = 0;
    this.rebuildRing();
  }

  private failLoad(command: LoadCommand, generation: number, reason: string): void {
    if (generation !== this.generation || this.disposed) return;
    this.phase = 'failed';
    this.error = reason;
    const failed = this.events.push(KIND_LOAD_FAILED, this.state.stream);
    if (failed !== null) {
      failed.sticky = true;
      failed.text = command.tune;
      failed.reason = reason;
    }
    this.afterWork();
    this.host.syncWake();
  }

  /**
   * Asks, off the deck's path, for the register record the hand and the rewind of a record work
   * on. It lands through the landing path as an internal command: the engine's saved state holds
   * the record, so every restore point saved before it has none, and setting it directly would let
   * the next rewind restore one without it and withdraw it for good.
   */
  private async requestRecord(bytes: Uint8Array, generation: number): Promise<void> {
    const snapshot = this.player.getSnapshot();
    const basis = snapshot.basis;
    const margin = Math.round((RECORD_MARGIN_SECONDS * 1e6) / snapshot.tempo.nominalIntervalUs);
    try {
      const record = await recordRegisters(
        this.plugs.heavyWork.scanner,
        bytes,
        snapshot.tune?.subtune ?? 1,
        Math.max(basis.positionBasisFrames, basis.ceilingFrames) + margin,
      );
      if (generation === this.generation && !this.disposed) this.receiveRecord(record);
    } catch (error) {
      if (generation !== this.generation || this.disposed) return;
      const what = error instanceof ScanFailedError ? 'the scan failed' : 'the scan could not run';
      this.plugs.log?.warn(
        `dj: deck ${this.id} has no register record: ${what}: ${describeError(error)}`,
      );
    }
  }

  private receiveRecord(record: RegisterRecord): void {
    const entry = this.log.push(null, record);
    if (entry === null) {
      this.plugs.log?.warn(
        `dj: deck ${this.id} dropped its register record: the command log is full`,
      );
      return;
    }
    entry.from = this.tap.firstUnsent();
    this.schedule();
  }

  // ---------------------------------------------------------------------------------------------
  // Reporting

  private afterWork(): void {
    this.sendEvents();
    this.log.dropBefore(this.clock.started ? this.tap.firstUnsent() : NO_FRAME);
    this.reshapes?.expire(this.tap.firstUnsent());
    this.forgetPassedLandings();
    this.reportPictureIfChanged();
  }

  /** Landings the sink has passed can no longer be rewound across. */
  private forgetPassedLandings(): void {
    if (this.landingCount === 0) return;
    const unsent = this.tap.firstUnsent();
    for (let i = this.landingCount - 1; i >= 0; i--) {
      if (this.landingFrame[i] < unsent && this.state.waitingSeq !== this.landingSeq[i]) {
        this.removeLanding(i);
      }
    }
  }

  /**
   * Sends queued events, in order, once no frame at or before an event's tag is still held: the
   * sink has passed it, or nothing is held at all (a paused, stopped, empty or ended deck, or a
   * sink that holds nothing), since nothing there can be rewound.
   */
  private sendEvents(): void {
    const events = this.events;
    while (events.size > 0) {
      const head = events.at(0);
      const unsent = this.tap.firstUnsent();
      if (this.state.stream > unsent && unsent <= head.frame) return;
      const report = this.eventReport(head);
      events.shift();
      if (report !== null && this.reporting) this.plugs.report(report);
    }
  }

  private eventReport(event: QueuedEvent): DeckEvent | null {
    switch (event.kind) {
      case KIND_LANDED: {
        const entry = this.log.byIndex(event.entry);
        const command = entry.command;
        if (entry.seq !== event.seq || command === null) return null;
        entry.eventState = EVENT_SENT;
        const landed: Mutable<LandedEvent> = {
          kind: 'landed',
          deck: this.id,
          command,
          fixed: entry.passEnd
            ? { at: 'pass-end', from: entry.from }
            : { at: 'frame', frame: entry.frame },
          frame: event.frame,
          waitMs: Number.isNaN(entry.pressedAtMs) ? null : event.dueMs - entry.pressedAtMs,
        };
        if (
          command.kind === 'setting' ||
          command.kind === 'settings' ||
          command.kind === 'flip-lock'
        ) {
          if (event.c === 1) landed.dropped = true;
          else landed.settingsIn = event.b === 2 ? 'loop' : 'main';
        }
        if (command.kind === 'hot-cue') landed.resolved = RESOLUTIONS[event.a];
        return landed;
      }
      case KIND_LOADED:
        return {
          kind: 'loaded',
          deck: this.id,
          tune: event.text,
          subtune: event.a,
          subtuneCount: event.b,
          frame: event.frame,
        };
      case KIND_LOAD_FAILED:
        return { kind: 'load-failed', deck: this.id, tune: event.text, reason: event.reason };
      case KIND_JUMP_LANDED:
        return {
          kind: 'jump-landed',
          deck: this.id,
          frame: event.c === 1 ? event.frame : event.frame + 1,
          via: event.c === 1 ? 'ready' : 'pass-end',
          startFrame: event.a,
          endFrame: event.b < 0 ? null : event.b,
        };
      case KIND_CAPTURED:
        return { kind: 'captured', deck: this.id, frame: event.frame, position: event.a };
      case KIND_GRID_FITTED:
        return {
          kind: 'grid-fitted',
          deck: this.id,
          frame: event.frame,
          grid: { beatFrames: event.a, beatOneFrame: event.b },
          taps: event.c,
        };
      default:
        return null;
    }
  }

  /**
   * Fills the one reused update for the frame just delivered, keeps its due time and position for a
   * tap's mark to read, and hands it to the host.
   */
  private reportUpdate(frame: number, dueMs: number): void {
    const update = this.update;
    const position = this.player.getPosition();
    update.streamFrame = frame;
    update.dueAtMs = dueMs;
    update.intervalUs = this.clock.lastStepUs;
    update.position = position;
    const slot = frame % HISTORY_FRAMES;
    this.sentDueMs[slot] = dueMs;
    this.sentPosition[slot] = position;
    this.sentStepUs[slot] = update.intervalUs;
    this.sentLap[slot] = this.state.cells[LAP];
    if (this.historyFrom < 0 || frame < this.historyFrom) this.historyFrom = frame;
    if (frame > this.historyTop) this.historyTop = frame;
    update.lapProgress = this.lapProgress(position);
    update.slipPosition = this.slip.position();
    if (this.reporting) this.plugs.report(update);
  }

  /** 0 <= p < 1 through the running loop's lap in progress; null with no loop. Allocates nothing. */
  private lapProgress(position: number): number | null {
    const loop = this.player.getSnapshot().loop;
    if (loop === null) return null;
    const lap = lapLength(this.player.getLapPhase() ?? 0, loop.endFrame - loop.startFrame);
    if (!(lap > 0)) return 0;
    return Math.min(Math.max((position - loop.startFrame) / lap, 0), 1 - Number.EPSILON);
  }

  /**
   * Sends a picture when something it holds changed since the last one, compared cheaply; never
   * builds one on a frame where nothing did. `timing`, `output` and `rate` move every frame and
   * are read on `describe`.
   */
  private reportPictureIfChanged(): void {
    if (!this.reporting) return;
    const state = this.state;
    const snapshot = this.player.getSnapshot();
    const key = this.pictureKey;
    const own = state.ownInPlay ? 1 : 0;
    const phase =
      this.phase === 'empty' ? 0 : this.phase === 'loading' ? 1 : this.phase === 'failed' ? 2 : 3;
    const slots = this.ring === null ? 0 : this.ring.capacity;
    const slip = (this.slip.on ? 1 : 0) | (this.slip.departed ? 2 : 0);
    const live = state.liveOn ? (state.underneath === null ? 1 : 2) : 0;
    const stopped = this.heldStopped ? 1 : 0;
    if (
      snapshot === this.lastPictureSnapshot &&
      key[0] === state.speed &&
      key[1] === state.nudge &&
      key[2] === state.jump &&
      key[3] === state.waitingFrame &&
      key[4] === phase &&
      key[5] === slots &&
      key[6] === this.lookaheadMs &&
      key[7] === own &&
      key[8] === slip &&
      key[9] === state.handState &&
      key[10] === live &&
      key[11] === (state.liveOn ? state.liveStart : -1) &&
      key[12] === (state.liveOn ? state.liveEnd : -1) &&
      key[13] === (Number.isNaN(state.livePendingEnd) ? -1 : state.livePendingEnd) &&
      key[14] === (Number.isNaN(state.liveSize) ? -1 : state.liveSize) &&
      key[15] === stopped &&
      this.pictureError === this.error &&
      this.pictureQueued === state.queued &&
      this.pictureWaiting === state.waiting &&
      this.pictureGrid === state.grid &&
      this.picturePending === state.pending &&
      !this.settingsChanged()
    ) {
      return;
    }
    this.lastPictureSnapshot = snapshot;
    key[0] = state.speed;
    key[1] = state.nudge;
    key[2] = state.jump;
    key[3] = state.waitingFrame;
    key[4] = phase;
    key[5] = slots;
    key[6] = this.lookaheadMs;
    key[7] = own;
    key[8] = slip;
    key[9] = state.handState;
    key[10] = live;
    key[11] = state.liveOn ? state.liveStart : -1;
    key[12] = state.liveOn ? state.liveEnd : -1;
    key[13] = Number.isNaN(state.livePendingEnd) ? -1 : state.livePendingEnd;
    key[14] = Number.isNaN(state.liveSize) ? -1 : state.liveSize;
    key[15] = stopped;
    this.pictureMain.set(state.mainSettings);
    if (state.ownInPlay) this.pictureLoop.set(state.loopSettings);
    this.pictureError = this.error;
    this.pictureQueued = state.queued;
    this.pictureWaiting = state.waiting;
    this.pictureGrid = state.grid;
    this.picturePending = state.pending;
    this.plugs.report(this.buildPicture());
  }

  /**
   * Whether a list the picture shows differs from what the last picture showed, compared in place
   * and allocating nothing. The loop's own list counts only while it plays.
   */
  private settingsChanged(): boolean {
    const state = this.state;
    return (
      differs(state.mainSettings, this.pictureMain) ||
      (state.ownInPlay && differs(state.loopSettings, this.pictureLoop))
    );
  }

  private buildPicture(): DeckPicture {
    const state = this.state;
    const snapshot = this.player.getSnapshot();
    const tuneSnapshot = this.phase === 'ready' ? snapshot.tune : null;
    const loop = snapshot.loop;
    const waiting: JumpTarget | null =
      state.waiting ??
      (state.waitingFrame === NOT_WAITING
        ? null
        : { startFrame: state.waitingFrame, endFrame: null });
    const pending = state.pending;
    const transport: DeckPicture['transport'] =
      this.phase !== 'ready'
        ? this.phase
        : snapshot.transport === 'error'
          ? 'failed'
          : snapshot.transport === 'paused' && this.heldStopped
            ? 'stopped'
            : snapshot.transport;
    const stats = this.hasTune ? this.player.getStats() : null;
    const ring = this.ring;
    return {
      kind: 'picture',
      deck: this.id,
      transport,
      tune:
        tuneSnapshot === null || this.tuneRef === null
          ? null
          : {
              tune: this.tuneRef,
              subtune: tuneSnapshot.subtune,
              subtuneCount: tuneSnapshot.subtuneCount,
              lengthFrames: tuneSnapshot.lengthFrames,
              recordReady: tuneSnapshot.recordedFrames !== null,
            },
      tempo: {
        speed: state.speed,
        nudge: state.nudge,
        jump: state.jump,
        effective: effectiveTempo(state.speed, state.nudge, state.jump),
      },
      repeat: snapshot.repeatTrack,
      loop:
        loop === null
          ? null
          : {
              startFrame: loop.startFrame,
              endFrame: loop.endFrame,
              wraps: loop.varispeedStart === 'wrap',
              ...(loop.lapPhase === undefined ? {} : { lapPhase: loop.lapPhase }),
              live: state.liveOn,
            },
      queued: state.queued,
      waiting,
      pendingBounds:
        pending === null ? null : { startFrame: pending.startFrame, endFrame: pending.endFrame },
      liveLoop: state.liveOn
        ? {
            lengthFrames: state.liveEnd - state.liveStart,
            pendingEndFrame: Number.isNaN(state.livePendingEnd) ? null : state.livePendingEnd,
            overLoop: state.underneath !== null,
          }
        : null,
      liveLoopSize: Number.isNaN(state.liveSize) ? null : state.liveSize,
      slip: { on: this.slip.on, departed: this.slip.departed },
      hand:
        state.handState === HAND_DOWN ? 'down' : state.handState === HAND_THROWN ? 'thrown' : 'up',
      settingsInPlay: state.ownInPlay ? 'loop' : 'main',
      settings: {
        main: offHome(state.mainSettings),
        loop: state.ownInPlay ? offHome(state.loopSettings) : null,
      },
      readyFrames: [...(tuneSnapshot?.preparedFrames ?? [])],
      grid: state.grid,
      rate:
        stats === null
          ? null
          : {
              exactCallsPerFrame: stats.rate.exactCallsPerFrame,
              nominalIntervalUs: snapshot.tempo.nominalIntervalUs,
            },
      output:
        this.output === null
          ? null
          : {
              lookaheadMs: this.output.lookaheadMs,
              heldFrames: Math.max(0, state.stream - this.tap.firstUnsent()),
              ringSlots: ring === null ? 0 : ring.capacity,
              ringBytes: ring === null ? 0 : ring.bytes,
            },
      timing: {
        framesDelivered: this.framesDelivered,
        lateFrames: this.lateFrames,
        worstLateMs: this.times[WORST_LATE_MS],
        rewinds: this.rewinds,
        rewoundFrames: this.rewoundFrames,
        lastRewindMs: this.times[LAST_REWIND_MS],
        worstRewindMs: this.times[WORST_REWIND_MS],
        ringShort: this.ringShort,
        frontierLandings: this.frontierLandings,
      },
      error: this.error ?? snapshot.error,
    };
  }

  private readRegisters(): DeckRegisters {
    const written = new Uint8Array(25);
    const sent = new Uint8Array(25);
    this.player.readRegisters(written, sent);
    return { kind: 'registers', deck: this.id, streamFrame: this.state.stream, written, sent };
  }

  /**
   * Everything delivered since the last drain. A rewind leaves the engine's history alone, so a
   * drained batch can hold a frame a rewind replaced and then its replacement: the history is the
   * engine's record of what it delivered, not of what the sink passed.
   */
  private readDeliveries(): DeckDeliveries {
    const batch = createDeliveryBatch(this.deliveryCapacity);
    this.player.drainDeliveries(batch);
    return { kind: 'deliveries', deck: this.id, batch };
  }
}
