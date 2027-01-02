import { describeError } from '../common/errors.js';
import { clamp } from '../common/math.js';
import { DEFAULT_TIMING_MODE, msToPlayCalls, playCallIntervalUsAt } from '../clock/play-rate.js';
import type { PlayRate, TimingMode } from '../clock/play-rate.js';
import type { C64Machine, FrameResult } from '../cpu/c64-machine.js';
import type { FrameClock } from '../ports/clock.js';
import type { EngineLog } from '../ports/log.js';
import type { SidSink } from '../ports/sink.js';
import type { TimeSource } from '../ports/time.js';
import { clockRatio, NTSC_PHI2_HZ, PAL_PHI2_HZ } from '../registers/clock-ratio.js';
import { FILTER_MODE_BITS, createRegisterFrame } from '../registers/register-frame.js';
import type {
  RegisterFrame,
  RegisterFrameState,
  ScaledRegisterGroup,
  SidFilterMode,
} from '../registers/register-frame.js';
import { isUsableRegisterRecord } from '../registers/register-record.js';
import type { RegisterRecord } from '../registers/register-record.js';
import type { SidFrame } from '../registers/sid-frame.js';
import {
  SID_FIELD_TABLE,
  isUsableHold,
  isUsableOffset,
  resolveSidField,
} from '../registers/sid-fields.js';
import type { SidField } from '../registers/sid-fields.js';
import {
  NTSC_FRAME_INTERVAL_US,
  PAL_FRAME_INTERVAL_US,
  SID_REGISTER_COUNT,
  VOICE_CONTROL_REGISTERS,
  VOICE_COUNT,
} from '../registers/sid-constants.js';
import type { ReplayRunner } from '../replay/replay-runner.js';
import type { ReplayResult } from '../replay/replay-to-frame.js';
import type { SidFile } from '../sid/sid-file.model.js';
import {
  REENTRY_GATE_OFF_FRAMES,
  createActiveLoopTracker,
  isUsableLoopLength,
} from '../timeline/active-loop.js';
import type {
  ActiveLoop,
  ActiveLoopTracker,
  AdvanceResult,
  LoopChange,
} from '../timeline/active-loop.js';
import { createAnchorRing } from '../timeline/anchor-ring.js';
import type { AnchorRing, PositionAnchor } from '../timeline/anchor-ring.js';
import {
  copyImageBuffer,
  createCrossingCaptures,
  createImageBuffer,
} from '../timeline/crossing-captures.js';
import type {
  CrossingCaptures,
  CrossingLines,
  CrossingReserve,
  ImageBuffer,
} from '../timeline/crossing-captures.js';
import { seekToFrame } from '../timeline/seek.js';
import { ShadowPosition } from '../timeline/shadow-position.js';
import type { ShadowCount } from '../timeline/shadow-position.js';
import { createTrackStructure } from '../timeline/track-structure.js';
import type { DetectedLoopFrames, TrackStructure } from '../timeline/track-structure.js';
import { cycles, frames, microseconds, milliseconds } from '../units.js';
import type { Cycles, Frames, Microseconds, Milliseconds } from '../units.js';
import { DeliveryHistory } from './delivery-history.js';
import type { DeliveryBatch } from './delivery-history.js';
import {
  SCALED_GROUPS,
  SavedState,
  asSavedPlayerState,
  readSavedState,
  scaleSlot,
} from './saved-state.js';
import type { FieldHoldRecord, FieldOffsetRecord, PreparedSettings } from './saved-state.js';
import type { SavedPlayerState, SidPlayer, TuneStart, VarispeedRateSource } from './sid-player.js';
import type { JumpSettings, PlayerSnapshot, PlayerStats, QueuedJump } from './snapshot.js';
import { createPlayerSnapshotStore } from './store.js';
import type { PlayerSnapshotStore } from './store.js';
import { createTuneSession } from './tune-session.js';
import type { TuneSession } from './tune-session.js';
import { createVarispeed } from './varispeed.js';
import type { Varispeed } from './varispeed.js';

/** `emitted`'s default before any tune has loaded a register shadow to read. */
const EMPTY_REGISTER_BYTES = new Uint8Array(SID_REGISTER_COUNT);
const EMPTY_EMITTED: PlayerStats['emitted'] = {
  written: EMPTY_REGISTER_BYTES,
  sent: EMPTY_REGISTER_BYTES,
};
/** `voices`' default for a voice with no register shadow to decode yet. */
const EMPTY_VOICE_STATE: PlayerStats['voices'][number] = {
  gate: false,
  waveform: 0,
  frequency: 0,
  envelope: 0,
};

/**
 * The widest backward walk a seek target can carry, in real time — what the anchor ring is spaced
 * against. Held in milliseconds rather than frames so the reach is the same wall-clock span on a
 * 1x tune and on a 2x-multispeed one.
 */
const SEEK_REACH_MS = milliseconds(1000);

/** Microseconds in a millisecond — the lag measurements below read a µs interval as one. */
const MICROSECONDS_PER_MILLISECOND = 1000;

/**
 * Loop entry images kept at once. Each is a 68 KB machine image plus a register shadow, so this is
 * the same memory-against-replay-distance trade `AnchorRing`'s own size is, and it is held at the
 * same number for the same reason.
 *
 * More than one because a performer alternates: a set of two or three loops triggered against each
 * other is the ordinary gesture, and a cache of one would have every hand-off away from a loop
 * throw away the image the hand-off back to it is about to need.
 *
 * Bounds only the images no one declared: a declared jump frame is held in the prepared map for as
 * long as it stays declared, however many there are.
 */
const LOOP_ENTRY_CACHE_SIZE = 4;

/** The mutes every prepared build is seeded with. An image taken with a voice muted carries that
 *  voice's control register zeroed, which is wrong for a restore into an unmuted player. */
const NO_VOICES_MUTED: readonly boolean[] = [false, false, false];

/**
 * How far ahead of the playhead a handback asks for the machine's image, in seconds of music.
 * Replay time grows with the depth it is asked for, and the record played at rate 1 is the stream
 * itself, so the lead costs nothing audible — it only decides how long the record keeps playing
 * before the machine takes over.
 */
const HANDBACK_LEAD_SECONDS = 2;
const HANDBACK_LEAD_MS = milliseconds(HANDBACK_LEAD_SECONDS * 1000);

/** The most deliveries the history will keep: about 170 KB at the ceiling, which is the memory a
 *  host's request is allowed to cost. */
const MAX_KEPT_DELIVERIES = 4096;

/** Whether a loop's bounds and lap phase can run: a length that is not a whole number of frames is
 *  at least `MIN_FRACTIONAL_LOOP_FRAMES`, and a lap phase given is a finite number. */
function isRunnableLoop(
  startFrame: number,
  endFrame: number,
  lapPhase: number | undefined,
): boolean {
  return (
    isUsableLoopLength(startFrame, endFrame) &&
    (lapPhase === undefined || Number.isFinite(lapPhase))
  );
}

/** What a player is built around: the far end it streams to, the cadence it rides, and the thread a
 *  jump replays on. Every one of them is injected — core constructs none of them. */
export interface SidPlayerCollaborators {
  readonly sink: SidSink;
  readonly clock: FrameClock;
  readonly replayRunner: ReplayRunner;
  /** Runs prepared-snapshot builds. Supply a second runner (its own worker) so a scrub never
   *  waits behind a batch of builds; when absent, builds share `replayRunner`'s queue. */
  readonly prepareRunner?: ReplayRunner;
  /** The host's time, on the timeline the clock's `dueAtMs` uses. */
  readonly time: TimeSource;
  /** Where rejected input and failures are reported; absent means silent. */
  readonly log?: EngineLog;
}

/** An entry image and what is known about how it was taken. */
interface HeldImage {
  readonly anchor: PositionAnchor;
  /** Built by replay with every voice unmuted — the only kind a chained build may start from. A
   *  live capture never is: the live machine's history is not guaranteed to be a replay's. */
  readonly chainable: boolean;
  /** Some voice was effectively muted as the image was taken, which leaves its control register
   *  zeroed in the image. */
  readonly mutedAtCapture: boolean;
}

/** A prepared-snapshot build in flight, with what must still hold when its answer arrives. */
interface PreparedBuild {
  readonly frame: number;
  readonly generation: number;
  readonly file: SidFile;
  readonly subtune: number;
}

/**
 * Builds a player over `collaborators`. The coordinator class behind it is deliberately unexported:
 * a consumer holds the `SidPlayer` contract and nothing else, so no amount of casting reaches the
 * tune session, the anchor ring or the counters it sequences.
 */
export function createSidPlayer(collaborators: SidPlayerCollaborators): SidPlayer {
  return new SidPlayerCoordinator(collaborators);
}

/**
 * The timeline authority: it owns the tick loop, the transport state machine, tempo, the voices and
 * the delivery measurements, and sequences three collaborators for everything else — `TuneSession`
 * (the loaded tune, its machine/frame pair and the off-thread jump), the timeline modules (anchor
 * ring, track structure, active loop) and the snapshot store that publishes the read side.
 *
 * The measurement/scheduling split runs through `deliver` below: core knows the due time it computed
 * and the moment it handed the frame over, so lag, late frames, reorders and clamped advances are
 * its to count. Packets, bytes, cancel support and in-flight depth are the sink's, and reach a
 * consumer through `getStats().sink` rather than being recounted here.
 */
class SidPlayerCoordinator implements SidPlayer {
  private readonly sink: SidSink;
  private readonly clock: FrameClock;
  private readonly replayRunner: ReplayRunner;
  private readonly prepareRunner: ReplayRunner | undefined;
  private readonly time: TimeSource;
  private readonly log: EngineLog | undefined;
  private readonly session: TuneSession;
  private readonly store: PlayerSnapshotStore;

  private readonly ring: AnchorRing = createAnchorRing(() => this.seekReachFrames());
  private readonly track: TrackStructure = createTrackStructure();
  /** Wraps one frame early: the gate-off a re-entry owes (`gateOffOwed`) takes the loop's last
   *  slot, so a lap takes exactly as many ticks as the loop has frames. */
  private readonly activeLoop: ActiveLoopTracker = createActiveLoopTracker({
    wrapLeadFrames: REENTRY_GATE_OFF_FRAMES,
  });

  /** The scratch frame every gate-off is built on. Never the live frame: that one mirrors the
   *  emulated chip and is what a resume restores from. */
  private readonly gateOff = createRegisterFrame();
  /** Where a tick copies the live frame's state before shaping it (`keepFrameInputs`), and whether
   *  the latest tick did. */
  private frameInputs: RegisterFrameState | null = null;
  private frameInputsWereTaken = false;

  private transport: PlayerSnapshot['transport'] = 'stopped';
  private error: string | null = null;

  private tempoMultiplier = 1;
  private nominalIntervalUs: Microseconds = microseconds(PAL_FRAME_INTERVAL_US);
  private timingMode: TimingMode = DEFAULT_TIMING_MODE;
  /** The machine's two rates, mirrored on every subtune init — the CIA latch is only meaningful once
   *  init has run, so this cannot be read at load time — and kept in step by `followPlayRate` after
   *  every tick and every restore, since the tune can change its own rate and an image carries the one
   *  it was taken at. Two numbers rather than an object, so a sync builds nothing. */
  private machineExactRate = 1;
  private machineRoundedRate = 1;
  /** Where `mirrorMachineRates` has the machine write its two rates. */
  private readonly machineRates = new Float64Array(2);
  /** What the clock was last handed, or NaN before it has ever started — the rate diagnostics
   *  report, rather than one derived from a tempo that may have changed while stopped. A number
   *  rather than a nullable one: V8 boxes every fractional store into a field that can also hold
   *  null, and this is stored on every tick of a tune that keeps changing its rate. */
  private runningIntervalUs = microseconds(Number.NaN);

  private readonly mutedVoices = [false, false, false];
  private readonly heldVoices = [false, false, false];

  /** Held so a fresh `RegisterFrame` built by `loadTune` inherits them — otherwise every tune load
   *  would silently reset the output to full, at home, with no field held or offset. */
  private outputGain = 1;
  /** Each group's coefficient at its `scaleSlot`, NaN for a group never scaled. A fixed array, not a
   *  `Map`, so a saved state copies it without allocating. */
  private readonly registerScales = new Float64Array(SCALED_GROUPS.length).fill(Number.NaN);
  /** Indexed by the field's table index, so the same field named by two different objects is one
   *  hold; null for a field not held. The records are never mutated, so a saved state holds them by
   *  reference. The filter-type override is a hold of `filterType` here and has no state of its
   *  own. */
  private readonly fieldHolds = new Array<FieldHoldRecord | null>(SID_FIELD_TABLE.length).fill(
    null,
  );
  /** Indexed like `fieldHolds`; an amount of 0 is never stored. */
  private readonly fieldOffsets = new Array<FieldOffsetRecord | null>(SID_FIELD_TABLE.length).fill(
    null,
  );

  /** The φ2 of the machine on the far end. Null until the application — the only thing that knows
   *  what machine that is — names one, and null again once it no longer knows; null plays the tune's
   *  bytes uncorrected. Held across loads, since the machine does not change with the tune. */
  private targetClockHz: number | null = null;
  /** The φ2 the loaded tune was written for, read from its header on every load — never carried from
   *  the tune before, and never the application's to supply. */
  private tuneClockHz = PAL_PHI2_HZ;
  private readonly voicePitch = new Float64Array(VOICE_COUNT).fill(1);

  /** What the host asked to keep of the deliveries, or null while it has not. Held here rather than
   *  on the session or the register frame: `session.load` builds a new frame, and the request must
   *  outlive a load. */
  private history: DeliveryHistory | null = null;

  /** The one step a landed jump still owes the stream: a gate-off frame the next tick releases,
   *  leaving the resync — already armed on the live frame by `markAllDirty` — to ride the tick after
   *  it. Riding the clock is what gives each of them a frame slot and a due time of its own; sent
   *  between ticks they would share one slot and the release window would collapse. */
  private gateOffOwed = false;
  /** The gate-off a landing on a bare frame owes takes the tick an undisturbed player would have
   *  played the next frame on, so that tick moves the position and the record on by one without
   *  sounding. Every other gate-off (a lap, a landing on a held count) leaves them where they are,
   *  as a live one does. Cleared with the handback it belongs to. */
  private gateOffAdvances = false;

  /** The second, counted position: moves one tick at a time while playing, whatever the playhead
   *  does. */
  private readonly shadow = new ShadowPosition();

  /** The record-driven half of varispeed: the playhead, the record and the feed. */
  private readonly varispeed: Varispeed = createVarispeed();
  /** True from `enterVarispeed` until live playback or the paused landing takes over. The clock's
   *  ticks go to `varispeedTick` meanwhile, whatever the transport reads. */
  private varispeedActive = false;
  /** The loop, pending change and varispeed flag the snapshot last built published, so a lap can tell
   *  whether it moved any of them without building one to compare. */
  private publishedLoop: ActiveLoop = null;
  private publishedChange: LoopChange | null = null;
  private publishedVarispeed = false;
  /** Asked for the rate once a tick; null outside varispeed and while handing back. */
  private rateSource: VarispeedRateSource | null = null;
  /** The host has left varispeed while playing: the record plays at rate 1 until the machine's
   *  image is reached. */
  private handingBack = false;
  /** Bumped by anything that makes an image request describe a handback that is gone or has moved:
   *  a new request, a seek, a re-entry, any exit. A late answer carrying an old number is dropped. */
  private handbackGeneration = 0;
  private handbackLeadFrames = 0;
  /** The image that arrived ahead of the playhead, adopted when the playhead reaches its frame. */
  private handbackImage: ReplayResult | null = null;
  /** Bumped when varispeed is entered and when it ends, so a clock start that resolves late can tell
   *  it belongs to a run that is gone. */
  private varispeedRun = 0;
  /** Counts every `clock.start` this player issues, so a late-resolving start can tell whether a
   *  later one has since taken the clock over. */
  private clockStarts = 0;

  /** The image the track's own loop re-enters through, captured off-thread. Held here as well as in
   *  the tracker so a performer's loop can take the entry image away and give it back without a
   *  fresh replay. */
  private trackLoopEntry: PositionAnchor | null = null;

  /** Every entry image captured for this machine, by the frame it was taken at, oldest first — what
   *  a loop being armed, or a jump landing on one's own start, is served from instead of a replay.
   *  Emptied wholesale by anything that replaces the machine the images describe. */
  private readonly loopEntries = new Map<number, HeldImage>();

  /** The images saved from the live machine as the playhead crosses the lines the host declared
   *  (`setCrossingCaptures`). A slot is recycled by later crossings, which is why a running loop
   *  re-enters from `loopEntry` and never from one. */
  private readonly crossing: CrossingCaptures = createCrossingCaptures();

  /** The one image a running loop re-enters from when it did not come from a replay — copied out of
   *  a crossing slot as the loop is set, or saved straight from the machine as the playhead reaches
   *  the loop's start. Allocated once; the tracker holds this very object as the loop's entry image,
   *  so a lap restores from it however many crossings have recycled the slots since. */
  private readonly loopEntry: ImageBuffer = createImageBuffer();
  /** Whether `loopEntry` holds an image of the machine now loaded. */
  private loopEntryFilled = false;
  /** Which fill `loopEntry` holds: every fill takes the next number of `imageVersions`, and a restore
   *  puts back the number of the content it copies in. A saved state copies the buffer only when
   *  its own copy is another fill, so saving every frame costs a copy per fill, not per frame. */
  private loopEntryVersion = 0;
  /** Only rises, and is never put back by a restore, so a version names one fill for good. */
  private imageVersions = 0;

  /** The frames the host asked to be able to jump to instantly, normalised the way `seek` is. */
  private readonly declared = new Set<number>();

  /** One image per declared frame that has one, kept for as long as the frame stays declared. Looked
   *  up before `loopEntries`. */
  private readonly prepared = new Map<number, HeldImage>();

  /** Declared frames still owed a build: not yet ready, or ready from a capture taken muted. A build
   *  that fails leaves its frame out, so a failure is retried by the next declaration and never in a
   *  loop. */
  private readonly buildQueue = new Set<number>();

  /** The one build running. Builds go one at a time, lowest frame first, so each can continue from
   *  the one before it and the whole set costs about one pass to its deepest frame. */
  private activeBuild: PreparedBuild | null = null;

  /** Bumped by anything that makes a running build's answer describe the wrong machine. */
  private preparedGeneration = 0;

  /** The start frames a capture is in flight for. A loop re-armed while its own image is still on
   *  its way — a trigger pressed twice, an end nudged repeatedly — would otherwise queue a second
   *  identical replay ahead of the jump that is about to want it. */
  private readonly capturesInFlight = new Set<number>();

  /** The jump queued for the running loop's next wrap, as the host asked for it (normalised). The
   *  tracker holds its own `QueuedNext` for the same jump; this record is what is published, and
   *  what an in-flight capture checks it is still answering for. */
  private queuedJump: QueuedJump | null = null;

  /** The settings the queued jump lands with, prepared when it was queued — what the tracker's
   *  `beforeLanding` hook applies. Held here, not in a closure, so a saved state can reference
   *  them. Null when none were given, and whenever `queuedJump` is. */
  private queuedSettings: PreparedSettings | null = null;
  private readonly landQueuedSettings = (): void => {
    if (this.queuedSettings !== null) this.applyPreparedSettings(this.queuedSettings);
  };

  /** Queued jumps handed off to since the tune and subtune loaded. Incremented on a landing only. */
  private handOffs = 0;

  private scheduledFrames = 0;
  private lateFrames = 0;
  private sumLagMs = 0;
  private worstLagMs = 0;
  private reorderedFrames = 0;
  private clampedFrames = 0;
  /** The previous frame's due time, so `record` can spot an inversion. Null before the first frame
   *  of a run — there is nothing yet to be earlier than. */
  private lastDueAtMs: Milliseconds | null = null;
  /** The most recent `runFrame()` call's cost, win or fail — `getStats()`'s cheap read against it
   *  rather than re-deriving it, since a pull must never re-run the frame it is reporting on. */
  private lastCyclesUsed: Cycles = cycles(0);
  /** `lastCallCycles`. Apart from `lastCyclesUsed`, which a tick that runs no play call zeroes. */
  private playCallCycles = 0;

  constructor(collaborators: SidPlayerCollaborators) {
    this.sink = collaborators.sink;
    this.clock = collaborators.clock;
    this.replayRunner = collaborators.replayRunner;
    this.prepareRunner = collaborators.prepareRunner;
    this.time = collaborators.time;
    this.log = collaborators.log;
    this.session = createTuneSession(collaborators.replayRunner, {
      nominalIntervalUs: () => this.nominalIntervalUs,
      playRate: () => this.playRate(),
      syncPlayRate: (machine) => {
        this.mirrorMachineRates(machine);
      },
      followPlayRate: () => this.followPlayRate(),
      effectiveMutes: () => this.effectiveMutes(),
      clearError: () => {
        this.error = null;
      },
      fail: (reason) => this.fail(reason),
      warn: (message) => this.log?.warn(message),
      // A restore (seek, scrub, jump landing) moves the playhead, so the stream is discontinuous
      // here. Restarting before the resync means a paused landing's immediate frame is recorded into
      // the fresh history.
      queueResync: () => {
        this.history?.restart();
        this.queueResync();
      },
      resetAnchors: () => this.ring.reset(),
      recordAnchor: (machine, frame, framesRendered) =>
        this.ring.record(machine, frame, framesRendered),
      applyIntervalChange: () => this.applyIntervalChange(),
      markDirty: () => this.markDirty(),
    });
    this.store = createPlayerSnapshotStore(this.buildSnapshot());
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener);
  }

  getSnapshot(): PlayerSnapshot {
    return this.store.getSnapshot();
  }

  getPosition(): Frames {
    return this.session.framesRendered;
  }

  get lastCallCycles(): number {
    return this.playCallCycles;
  }

  getStats(): PlayerStats {
    const frame = this.session.frame;
    return {
      framesRendered: this.session.framesRendered,
      clock: this.clock.stats,
      effectiveIntervalUs: this.reportedIntervalUs(),
      delivery: {
        scheduledFrames: this.scheduledFrames,
        lateFrames: this.lateFrames,
        meanLagMs: milliseconds(
          this.scheduledFrames === 0 ? 0 : this.sumLagMs / this.scheduledFrames,
        ),
        worstLagMs: milliseconds(this.worstLagMs),
        reorderedFrames: this.reorderedFrames,
        clampedFrames: this.clampedFrames,
      },
      sink: { farEnd: this.sink.readAt(), capabilities: this.sink.capabilities },
      suppressedWrites: frame?.suppressedWriteCount ?? 0,
      illegalOpcodeCount: this.session.machine?.illegalOpcodeCount ?? 0,
      cpu: { cyclesUsed: this.lastCyclesUsed, headroom: this.cpuHeadroom() },
      voices: this.voiceStats(frame),
      emitted: frame?.emittedValues() ?? EMPTY_EMITTED,
      resync: { inFlightDepth: this.gateOffOwed ? 1 : 0 },
      rate: {
        exactCallsPerFrame: this.machineExactRate,
        roundedCallsPerFrame: this.machineRoundedRate,
      },
    };
  }

  /** `1 - cyclesUsed / frameCycleBudget`, clamped — no machine loaded reports full headroom, since
   *  nothing is spending any of a budget that does not yet exist. */
  private cpuHeadroom(): number {
    const machine = this.session.machine;
    if (machine === null) return 1;
    return clamp(1 - this.lastCyclesUsed / machine.frameCycleBudget, 0, 1);
  }

  /** Decoded fresh from the shadow on every call — see `RegisterFrame.voiceState`'s own doc for why
   *  that is cheap enough for a pull. */
  private voiceStats(frame: RegisterFrame | null): PlayerStats['voices'] {
    const voices: PlayerStats['voices'][number][] = [];
    for (let voice = 0; voice < VOICE_COUNT; voice++) {
      voices.push(frame?.voiceState(voice) ?? EMPTY_VOICE_STATE);
    }
    return voices;
  }

  /** Rebuilds the machine and register frame for `file` and initialises its start subtune, or
   *  restores `start`'s from its image. */
  loadTune(file: SidFile, start?: TuneStart): void {
    const varispeedOwnedClock = this.varispeedActive && this.transport !== 'playing';
    this.leaveVarispeedForRebuild();
    this.shadow.stop();
    if (!varispeedOwnedClock && (this.transport === 'playing' || this.transport === 'paused')) {
      this.clock.stop();
      this.sink.end();
    }
    this.varispeed.setRecord(null);
    // Whatever a jump is replaying describes the outgoing tune, not this one. The same goes for the
    // frames declared against it and the images prepared for them: gone before the new file is
    // loaded, so nothing published or scheduled from here on names the old tune's frames.
    this.session.discardOutstandingJump();
    this.declared.clear();
    this.dropPreparedImages();
    this.forgetQueuedJump();
    this.activeLoop.queue(null);
    this.session.load(file, start);
    this.history?.restart();

    // The header's clock decides both the rate this tune's frames are paced at and the φ2 its
    // frequencies were written against: NTSC only when it says so, PAL otherwise ('unknown' and
    // 'any' included). One rule for both, so tempo and pitch never disagree about what it is.
    const ntsc = file.clock === 'ntsc';
    this.tuneClockHz = ntsc ? NTSC_PHI2_HZ : PAL_PHI2_HZ;

    // A fresh frame starts at full gain, every group at home, every voice at its own clock and pitch
    // and no field held or offset, so every carried setting is re-applied here, before this load can
    // emit a packet at the wrong setting.
    const frame = this.session.frame;
    frame?.setOutputGain(this.outputGain);
    for (let slot = 0; slot < SCALED_GROUPS.length; slot++) {
      const coefficient = this.registerScales[slot];
      if (!Number.isNaN(coefficient)) frame?.setRegisterScale(SCALED_GROUPS[slot], coefficient);
    }
    for (const hold of this.fieldHolds) {
      if (hold !== null) frame?.holdField(hold.field, hold.value, hold.amount);
    }
    for (const offset of this.fieldOffsets) {
      if (offset !== null) frame?.setFieldOffset(offset.field, offset.amount);
    }
    this.applyPitch();

    this.mutedVoices.fill(false);
    // A fresh frame starts fully unmuted, so a held button must not survive into a tune it was never
    // pressed against — `effectiveMutes` would disagree with the chip it just replaced.
    this.heldVoices.fill(false);
    this.nominalIntervalUs = microseconds(ntsc ? NTSC_FRAME_INTERVAL_US : PAL_FRAME_INTERVAL_US);
    // The outgoing tune's mode was that tune's own; the application re-applies whatever detection
    // found for this one.
    this.timingMode = DEFAULT_TIMING_MODE;
    this.resetCounters();
    this.playCallCycles = 0;
    // The outgoing tune's detected structure describes a file this session no longer holds, and its
    // loop is measured in frames of it.
    this.setTrackStructure(null);
    this.handOffs = 0;
    this.setActiveLoop(null);

    if (this.session.initSubtune(start?.subtune ?? file.startSong)) {
      this.transport = 'stopped';
    }
    this.markDirty();
  }

  /** Starts, or resumes, playback. In varispeed it only sets the transport: the clock is already
   *  running, so nothing is started, initialised or reset. */
  async play(): Promise<void> {
    const file = this.session.file;
    const frame = this.session.frame;
    if (file === null || frame === null) {
      this.fail('no tune is loaded');
      return;
    }
    if (this.transport === 'playing') {
      return;
    }
    if (this.varispeedActive) {
      this.transport = 'playing';
      this.markDirty();
      return;
    }

    if (this.transport === 'paused') {
      // Restore the chip to the emulated state rather than to whatever the pause gate-off left it
      // holding.
      frame.markAllDirty();
    } else {
      if (!this.session.initSubtune(this.session.currentSubtune)) {
        return;
      }
      this.resetCounters();
      this.history?.restart();
    }

    this.error = null;
    // The chip model is the tune header's, which is why core reads it and hands it over rather than
    // have the sink go looking.
    this.sink.begin({ chipModel: file.chips[0].model });

    const intervalUs = this.effectiveIntervalUs();
    this.clockStarts++;
    try {
      await this.clock.start(intervalUs, this.onTick);
    } catch (error) {
      // `begin` has already gone out, so the far end is waiting on a stream that will never start.
      this.sink.end();
      this.fail(`the frame clock could not start — ${describeError(error)}`);
      return;
    }
    this.runningIntervalUs = intervalUs;
    this.transport = 'playing';
    this.markDirty();
  }

  /**
   * Stops the clock and gates every voice off, so a pause leaves silence rather than a held note.
   *
   * The active loop deliberately survives it: a pause is a hold on a passage, not a get-out from it,
   * so `play()` resumes into the same lap. `stop()` is the one that drops it.
   *
   * In varispeed the source still drives the clock, so a pause there only sets the transport; the
   * clock keeps running and no gate-off is sent. During a handback it is the paused landing, since
   * nothing else will leave varispeed once the host has handed back.
   */
  pause(): void {
    if (this.transport !== 'playing') {
      return;
    }
    if (this.varispeedActive) {
      if (this.handingBack) {
        this.landPaused();
      } else {
        this.transport = 'paused';
        this.markDirty();
      }
      return;
    }
    this.haltPlayback();
    // Immediate rather than scheduled: queued behind frames the sink still holds, the gate-off would
    // land after they had all played and the voices would ring on until then.
    this.deliverNow(this.gateOffFrame());
    this.sink.end();
    this.transport = 'paused';
    this.markDirty();
  }

  /**
   * Stops the clock, closes the far end, re-initialises the machine and disarms whatever loop was
   * running.
   *
   * Dropping the loop is what makes this the hard stop `pause()` is not: the re-init puts the
   * machine back at the top of the subtune, and a loop left armed across that would have the very
   * next play run into a lap the performer had already stopped — and, in an application that infers
   * a wrap from the playhead moving backward, read the restart itself as one.
   */
  stop(): void {
    // No landing: the re-init below puts the machine back at the top. The halt and the sink end
    // below are what stop a clock varispeed was running.
    this.endVarispeed();
    this.haltPlayback();
    this.shadow.stop();
    // Landing a jump still in flight would restart playback at a position nobody asked for, and the
    // re-init below invalidates whatever it was carrying anyway.
    this.session.discardOutstandingJump();
    this.transport = 'stopped';
    this.history?.restart();
    // After the transport, so the one snapshot this publishes already reads as stopped rather than
    // announcing a player that is still playing with its loop taken away.
    this.setActiveLoop(null);
    // Not `dropEntryImages`: that would drop the prepared images and build every declared frame
    // again on each Stop. Only what was saved from the live machine goes; the lines stay declared.
    this.dropLiveImages();
    if (this.session.file !== null) {
      this.sink.end();
      this.session.initSubtune(this.session.currentSubtune);
    }
    this.markDirty();
  }

  /**
   * Asks for `frame`.
   *
   * A target landing exactly on the frame the active loop's entry image was taken at is applied from
   * that image here and now — the same restore a lap re-entry takes, no replay and no thread to
   * cross — and the returned promise is already resolved. That is what makes triggering, auditioning
   * or handing off to an armed loop cost the same whether it sits at the top of the tune or two
   * minutes into it; without it, every deliberate jump to a loop's own start paid the replay the
   * image exists to avoid, because a loop that only ever revisits its own narrow range never keeps a
   * usable anchor on the ring and falls back to the frame-0 seed.
   *
   * The match is exact by design. An image describes one frame, so applying it at any other would
   * land a position nobody asked for — a scrub is held to the same rule and takes the generic path
   * for every target but that one frame.
   *
   * The same holds for a target exactly on a declared jump frame that is ready: it is restored from
   * that frame's prepared image, whatever the active loop is.
   *
   * Anything else replays off this thread, and the promise resolves once that request has settled
   * (landed, failed, or been superseded), not when it was issued.
   *
   * A target before the start of the tune resolves to frame 0 rather than erroring: a scrub dragged
   * off the left end of the bar is a gesture, not a fault.
   *
   * `settings` are prepared here and applied as the jump lands: before the restore on the image
   * path, so the restore re-zeroes the voices they leave muted, and when the replay lands otherwise.
   * A replay carrying settings is seeded with no voice muted, since a muted seed would leave that
   * voice's control register at 0 in the image and no restore could bring the voice back. A jump
   * that is superseded or discarded never applies them.
   *
   * In varispeed it moves the varispeed position to the target, clamped to the record, and resolves
   * at once with no replay.
   */
  seek(frame: Frames, settings?: JumpSettings): Promise<void> {
    const target = frames(Math.max(0, Math.round(frame)));
    if (this.varispeedActive) return this.seekVarispeed(target, settings);
    const prepared = settings === undefined ? null : this.prepareSettings(settings);
    const entry = this.activeLoop.entryImage();
    const image =
      entry !== null && entry.frame === target
        ? entry
        : (this.prepared.get(target)?.anchor ?? null);
    if (image !== null) {
      // A replay still in flight would land a moment later and move the playhead off what this has
      // just placed — the same supersession `jumpToFrame` gets from claiming the outstanding id.
      this.session.discardOutstandingJump();
      if (prepared !== null) this.applyPreparedSettings(prepared);
      this.session.restoreState(image.machine, image.registers, image.frame);
      // Last, for the reason `enforceLoop` gives: a listener may call straight back in.
      if (prepared !== null) this.markDirty();
      return Promise.resolve();
    }
    if (prepared === null) return this.session.jumpToFrame(target);
    return this.session.jumpToFrame(target, {
      beforeLanding: () => this.applyPreparedSettings(prepared),
      mutes: NO_VOICES_MUTED,
    });
  }

  placeAt(image: ReplayResult): boolean {
    const frame = this.session.frame;
    if (frame === null || this.transport === 'playing' || this.varispeedActive) return false;
    this.session.discardOutstandingJump();
    this.session.adoptState(image.machine, image.registers, image.frame);
    frame.markAllDirty();
    // A silent run's lap may have left a gate-off owed, which this jump supersedes.
    this.gateOffOwed = false;
    this.history?.restart();
    this.transport = 'paused';
    this.error = null;
    this.markDirty();
    return true;
  }

  /** Every frame goes through `onTick`, as a clock tick's does, with no due time: that is what keeps
   *  it from being sent. */
  runSilently(count: number, options?: { readonly release?: boolean }): number {
    if (
      this.session.machine === null ||
      this.transport === 'ended' ||
      this.transport === 'error' ||
      this.rateSourceDrives()
    ) {
      return 0;
    }
    if (!Number.isFinite(count) || count < 0) {
      this.log?.warn(`SID player: ignoring a silent run of ${count} frames.`);
      return 0;
    }
    const wanted = Math.floor(count);
    const leavesTop = wanted > 0 && this.transport === 'stopped';
    // `play()` from `stopped` begins again at frame 0, so a player that has moved reads `paused`.
    if (leavesTop) this.transport = 'paused';
    // Frames go by unsent, so what is delivered next does not follow on from what was.
    if (wanted > 0) this.history?.restart();

    const transport = this.transport;
    const load = this.session.loadGeneration;
    let ran = 0;
    while (ran < wanted) {
      this.onTick(null, false);
      // Read afresh each frame: the frame may have failed the player, and a listener told of a
      // hand-off or the track's end may have called back in.
      const now = this.transportNow();
      if (now === 'error') break;
      ran++;
      if (now !== transport || this.session.loadGeneration !== load || this.rateSourceDrives()) {
        break;
      }
    }

    this.session.frame?.markAllDirty();
    if (options?.release === true && this.transport === 'playing') this.gateOffOwed = true;
    if (leavesTop) this.markDirty();
    return ran;
  }

  /** The transport, read through a call so a check made before a frame does not narrow it. */
  private transportNow(): PlayerSnapshot['transport'] {
    return this.transport;
  }

  /** Whether a host's rate source is moving the playhead, which only a clock tick may ask. A
   *  handback is live play on its way back. */
  private rateSourceDrives(): boolean {
    return this.varispeedActive && !this.handingBack;
  }

  selectSubtune(song: number): void {
    const before = this.session.currentSubtune;
    this.session.selectSubtune(song);
    if (this.session.currentSubtune === before) {
      return;
    }
    // A silent run can leave a player that is not playing owing the outgoing subtune's gate-off.
    if (this.transport !== 'playing') this.gateOffOwed = false;
    this.history?.restart();
    this.leaveVarispeedForRebuild();
    this.shadow.stop();
    this.varispeed.setRecord(null);
    // Every entry image describes a machine the re-init has just replaced — the track's own and
    // whichever loop is presently active alike — and so does every frame declared against it. The
    // declarations go before the recaptures below, which skip a declared frame.
    this.dropEntryImages();
    this.declared.clear();
    this.forgetQueuedJump();
    this.activeLoop.queue(null);
    this.activeLoop.cancelChange();
    this.handOffs = 0;
    this.markDirty();
    void this.captureTrackLoopEntry();
    const activeLoop = this.activeLoop.get();
    if (activeLoop !== null) {
      void this.captureActiveLoopEntry(activeLoop);
    }
  }

  /** Routes through `selectSubtune` rather than `session.nextSubtune()` directly, so a step still
   *  drops and recaptures the track loop's entry image exactly as any other subtune change does. */
  nextSubtune(): void {
    this.selectSubtune(this.session.currentSubtune + 1);
  }

  previousSubtune(): void {
    this.selectSubtune(this.session.currentSubtune - 1);
  }

  setActiveLoop(loop: ActiveLoop): void {
    if (loop !== null && !isRunnableLoop(loop.startFrame, loop.endFrame, loop.lapPhase)) {
      this.log?.warn(
        `SID player: ignoring a loop of ${loop.startFrame}-${loop.endFrame} at lap phase ${loop.lapPhase}.`,
      );
      return;
    }
    this.forgetQueuedJump();
    this.activeLoop.set(loop);
    // A loop already captured for this machine is armed with its image straight away, so the seek a
    // trigger, an audition or a queued hand-off makes right after this one lands instantly rather
    // than replaying — and so does its first wrap. The host's own image at the start counts as one.
    // Only a loop neither holds an image for pays the one-time off-thread capture `captureTrackLoopEntry` already pays for the track's
    // own loop. A start the host declared is not captured here at all: the build scheduler owns
    // that frame and hands the image to the loop when it lands. Nor is one still ahead of the
    // playhead in live play: the tick that reaches it saves the machine as the loop's entry image.
    this.takeHostImage(loop);
    const cached = this.entryImageFor(loop);
    this.activeLoop.setEntryImage(cached);
    if (loop !== null && cached === null && !this.crossingArms(loop)) {
      // Not awaited: nothing on this path needs the image, and a lap cannot reach this loop's own
      // end for a whole pass yet.
      void this.captureActiveLoopEntry(loop);
    }
    this.markDirty();
  }

  changeLoopAt(frame: Frames, loop: Exclude<ActiveLoop, null>): boolean {
    if (
      !Number.isFinite(frame) ||
      !Number.isFinite(loop.startFrame) ||
      !(loop.endFrame > loop.startFrame) ||
      !isRunnableLoop(loop.startFrame, loop.endFrame, loop.lapPhase)
    ) {
      this.log?.warn(
        `SID player: ignoring a loop change at ${frame} to ${loop.startFrame}-${loop.endFrame}.`,
      );
      return false;
    }
    if (this.activeLoop.get() === null) return false;
    this.takeHostImage(loop);
    const image = this.entryImageFor(loop);
    if (image === null) return false;
    this.activeLoop.changeAt(frame, loop, image);
    this.markDirty();
    return true;
  }

  setCrossingCaptures(lines: readonly CrossingLines[], reserve?: CrossingReserve): void {
    const usable: CrossingLines[] = [];
    for (const line of lines) {
      if (
        !Number.isFinite(line.originFrame) ||
        !Number.isFinite(line.periodFrames) ||
        line.periodFrames < 1 ||
        !Number.isFinite(line.keep) ||
        line.keep < 1
      ) {
        this.log?.warn(
          `SID player: ignoring crossing lines from ${line.originFrame} every ${line.periodFrames} keeping ${line.keep}.`,
        );
        continue;
      }
      usable.push({
        originFrame: line.originFrame,
        periodFrames: line.periodFrames,
        keep: Math.floor(line.keep),
      });
    }
    const usableReserve =
      reserve !== undefined &&
      Number.isInteger(reserve.sets) &&
      reserve.sets > 0 &&
      Number.isInteger(reserve.keep) &&
      reserve.keep >= 1
        ? reserve
        : undefined;
    if (reserve !== undefined && usableReserve === undefined) {
      this.log?.warn(
        `SID player: ignoring a crossing reserve of ${reserve.sets} x ${reserve.keep}.`,
      );
    }
    this.crossing.declare(usable, usableReserve);
  }

  holdsImageAt(frame: Frames): boolean {
    return this.imageAt(frame) !== null;
  }

  queueJump(target: (QueuedJump & { readonly settings?: JumpSettings }) | null): void {
    if (target === null) {
      this.forgetQueuedJump();
      this.activeLoop.queue(null);
      this.markDirty();
      return;
    }
    if (!Number.isFinite(target.startFrame)) {
      this.log?.warn(`SID player: ignoring a queued jump to ${target.startFrame}.`);
      return;
    }
    const startFrame = frames(Math.max(0, Math.round(target.startFrame)));
    // The end is not rounded: a length that is not a whole number of frames laps in alternating
    // whole-frame lengths once it lands.
    const endFrame = target.endFrame;
    const lapPhase = endFrame === null ? undefined : target.lapPhase;
    if (
      endFrame !== null &&
      (!(endFrame > startFrame) || !isRunnableLoop(startFrame, endFrame, lapPhase))
    ) {
      this.log?.warn(
        `SID player: ignoring a queued jump to ${startFrame} ending at ${target.endFrame} at lap phase ${lapPhase}.`,
      );
      return;
    }
    if (this.activeLoop.get() === null) {
      this.log?.warn(`SID player: ignoring a queued jump to ${startFrame} with no loop running.`);
      return;
    }

    // The published record never carries settings: they are held apart in `queuedSettings`, which
    // the tracker's hook reads when the jump lands, and go when the queue does.
    const prepared = target.settings === undefined ? null : this.prepareSettings(target.settings);
    const varispeedStart = endFrame === null ? undefined : target.varispeedStart;
    const record: QueuedJump = {
      startFrame,
      endFrame,
      ...(varispeedStart === undefined ? {} : { varispeedStart }),
      ...(lapPhase === undefined ? {} : { lapPhase }),
    };
    this.queuedJump = record;
    this.queuedSettings = prepared;
    this.activeLoop.queue({
      startFrame,
      loop:
        endFrame === null
          ? null
          : {
              startFrame,
              endFrame,
              ...(varispeedStart === undefined ? {} : { varispeedStart }),
              ...(lapPhase === undefined ? {} : { lapPhase }),
            },
      ...(prepared === null ? {} : { beforeLanding: this.landQueuedSettings }),
    });
    this.armQueuedImage(record);
    this.markDirty();
  }

  /** Drops the queued jump's published record and the settings it would have landed with. The
   *  tracker's own queue is the caller's to drop: some callers' tracker call already does. */
  private forgetQueuedJump(): void {
    this.queuedJump = null;
    this.queuedSettings = null;
  }

  setJumpTargets(requested: readonly Frames[]): void {
    this.declared.clear();
    for (const requestedFrame of requested) {
      if (!Number.isFinite(requestedFrame)) {
        this.log?.warn(`SID player: ignoring a jump target of ${requestedFrame}.`);
        continue;
      }
      this.declared.add(Math.max(0, Math.round(requestedFrame)));
    }

    for (const frame of this.prepared.keys()) {
      if (!this.declared.has(frame)) this.prepared.delete(frame);
    }
    // The host usually captures a position and declares it afterwards, so an image already in the
    // cache at a declared frame is the main way a frame becomes ready — with no replay at all.
    this.buildQueue.clear();
    for (const frame of this.declared) {
      if (!this.prepared.has(frame)) {
        const cached = this.loopEntries.get(frame);
        if (cached !== undefined) this.prepared.set(frame, cached);
      }
      const held = this.prepared.get(frame);
      if (held === undefined || held.mutedAtCapture) this.buildQueue.add(frame);
    }

    this.scheduleBuilds();
    this.markDirty();
  }

  /**
   * Snapshots the live machine and register frame at the current position straight into the
   * entry-image cache `entryImageFor`/`rememberEntryImage` already serve `setActiveLoop` and `seek`
   * from — no replay, since the live machine is already at this exact frame.
   *
   * Meant to be called by a caller marking the current position as a loop's future start: arming
   * that loop afterwards through `setActiveLoop` finds this image already cached and never falls
   * back to `captureActiveLoopEntry`'s off-thread replay, so even that loop's very first trigger is
   * instant rather than paying a cost proportional to how deep it sits in the tune.
   *
   * A frame that is already declared is ready the moment this returns. If a voice was muted as the
   * image was taken, it stands in until a clean one is built, since a muted voice's control register
   * is zeroed in it.
   */
  capturePosition(): Frames | null {
    const machine = this.session.machine;
    const frame = this.session.frame;
    if (machine === null || frame === null) return null;
    // The live machine is not at the position, so there is nothing true to snapshot.
    if (this.varispeedActive) return this.session.framesRendered;

    const position = this.session.framesRendered;
    const image: HeldImage = {
      anchor: { frame: position, machine: machine.snapshot(), registers: frame.snapshotValues() },
      chainable: false,
      mutedAtCapture: this.anyVoiceMuted(),
    };
    this.rememberEntryImage(image);
    if (this.queuedJump?.startFrame === position) this.activeLoop.setQueuedImage(image.anchor);
    if (this.declared.has(position)) {
      this.prepared.set(position, image);
      if (image.mutedAtCapture) {
        this.buildQueue.add(position);
      } else {
        this.buildQueue.delete(position);
      }
      this.scheduleBuilds();
      this.markDirty();
    }
    return position;
  }

  setTrackStructure(loop: DetectedLoopFrames | null): void {
    this.track.setTrackStructure(loop);
    // The track's end is the tune's measured length: what the playhead is drawn against, unless
    // detection answered nothing and the fixed ceiling stands in.
    this.session.setIndexedLengthFrames(this.track.trackEndFrame());
    this.dropEntryImages();
    // The declared frames stay declared; only their images went, so each is built again.
    for (const frame of this.declared) this.buildQueue.add(frame);
    this.scheduleBuilds();
    if (this.queuedJump !== null) this.armQueuedImage(this.queuedJump);
    this.markDirty();
    // Not awaited: nothing on this path needs the image, and playback cannot reach the loop's end
    // for a whole lap yet.
    void this.captureTrackLoopEntry();
    // A marker loop already running keeps running straight through the structure change; its own
    // entry image was just dropped above along with the track's, and recapturing it here — rather
    // than waiting on the performer to re-arm it — keeps its very next lap instant too.
    const activeLoop = this.activeLoop.get();
    if (activeLoop !== null) {
      void this.captureActiveLoopEntry(activeLoop);
    }
  }

  setRepeatTrack(enabled: boolean): void {
    this.track.setRepeatEnabled(enabled);
    this.markDirty();
  }

  setRegisterRecord(record: RegisterRecord | null): void {
    if (this.varispeedActive) {
      this.log?.warn('SID player: ignoring a register record while in varispeed.');
      return;
    }
    if (record !== null && !isUsableRegisterRecord(record)) {
      this.log?.warn('SID player: ignoring a register record of an unusable shape.');
      return;
    }
    this.varispeed.setRecord(record);
    this.markDirty();
  }

  /**
   * The record drives the stream from here: nothing of the tune's own code runs until the host
   * leaves. An outstanding jump and an owed gate-off are dropped, since the record now says what
   * the chip does.
   *
   * With the clock not running (paused, stopped or ended) varispeed starts it, restoring all 25
   * registers on the first frame — the pause left the chip's gates zeroed. The transport is not
   * changed. Already in varispeed, only the source is swapped, and a handback in progress is
   * cancelled.
   */
  enterVarispeed(source: VarispeedRateSource): boolean {
    const file = this.session.file;
    const frame = this.session.frame;
    const record = this.varispeed.record;
    if (file === null || frame === null || record === null || this.transport === 'error') {
      return false;
    }

    if (this.varispeedActive) {
      this.rateSource = source;
      this.dropHandback();
      this.markDirty();
      return true;
    }
    if (this.session.framesRendered > record.frames) return false;

    this.session.discardOutstandingJump();
    this.gateOffOwed = false;
    this.varispeed.begin(this.session.framesRendered);
    this.rateSource = source;
    this.varispeedActive = true;
    const run = ++this.varispeedRun;

    if (this.transport !== 'playing') {
      // The pause gated every voice off on the real chip, so the first frame restores it all.
      frame.markAllDirty();
      this.sink.begin({ chipModel: file.chips[0].model });
      const intervalUs = this.effectiveIntervalUs();
      this.runningIntervalUs = intervalUs;
      void this.startVarispeedClock(run, intervalUs);
    }
    this.markDirty();
    return true;
  }

  /**
   * Playing: the source is dropped and the record plays on at rate 1 while the machine's image is
   * replayed ahead of the playhead; when the playhead reaches it the machine takes over from it,
   * with no gate-off and nothing re-sent. Otherwise: the player lands paused at the position.
   */
  leaveVarispeed(): void {
    if (!this.varispeedActive || this.handingBack) return;
    if (this.transport !== 'playing') {
      this.landPaused();
      return;
    }

    this.beginHandback();
    this.markDirty();
  }

  /**
   * Lands the playhead on `at`. The record plays from there while the machine's image is replayed
   * ahead, and the machine takes over when the playhead reaches it, as when the host leaves varispeed.
   * Unlike that handback this is a jump: the history restarts and a resync is owed, the gate-off
   * leading a full re-emit.
   *
   * A bare frame lands with no gate-off pending, so the gate-off tick takes the slot of the tick an
   * undisturbed player at that frame would play next and moves the position on by one. A held count
   * lands as it stands: its gate-off tick leaves the position where it is.
   */
  land(at: Frames | ShadowCount, settings?: JumpSettings): boolean {
    const target = typeof at === 'number' ? at : at.frame;
    const held = typeof at === 'number' ? false : at.held;
    const lapPhase = typeof at === 'number' ? undefined : at.lapPhase;
    const record = this.varispeed.record;
    if (
      this.session.file === null ||
      this.session.frame === null ||
      record === null ||
      this.transport !== 'playing'
    ) {
      return false;
    }
    if (!Number.isFinite(target) || (lapPhase !== undefined && !Number.isFinite(lapPhase))) {
      this.log?.warn(`SID player: ignoring a landing on ${target} at lap phase ${lapPhase}.`);
      return false;
    }
    const landing = frames(Math.max(0, Math.round(target)));
    if (landing > record.frames) return false;

    const prepared = settings === undefined ? null : this.prepareSettings(settings);
    this.dropHandback();
    if (prepared !== null) this.applyPreparedSettings(prepared);
    // Before the resync, like every restart: the landing is where the stream goes somewhere else.
    this.history?.restart();
    this.putRecordAt(landing, held);
    // The lap the count is in, not the one the playhead left: a loop of alternating lap lengths
    // then ends this lap where the count's own would.
    if (lapPhase !== undefined) this.activeLoop.setLapPhase(lapPhase);
    this.beginHandback();
    this.markDirty();
    return true;
  }

  /** The record takes the stream at `position` with the machine left behind: any jump still in
   *  flight is dropped, the varispeed playhead is placed (the next feed writes the whole entry), and
   *  a resync is owed. `held` says whether the gate-off leaves the position where it is. */
  private putRecordAt(position: Frames, held: boolean): void {
    this.session.discardOutstandingJump();
    if (!this.varispeedActive) {
      this.varispeedActive = true;
      this.varispeedRun++;
    }
    this.varispeed.begin(position);
    this.session.framesRendered = frames(Math.floor(this.varispeed.position));
    this.gateOffAdvances = !held;
    this.queueResync();
  }

  /** Drops the rate source and hands the stream back to the machine: the record plays at rate 1
   *  while an image is replayed `HANDBACK_LEAD_SECONDS` ahead of the playhead. */
  private beginHandback(): void {
    this.rateSource = null;
    this.handingBack = true;
    this.session.frame?.setRatePitch(1);
    this.handbackLeadFrames = Math.max(
      1,
      msToPlayCalls(HANDBACK_LEAD_MS, this.nominalIntervalUs, this.playRate()),
    );
    void this.requestHandbackImage();
  }

  /**
   * Starts the shadow, or re-bases it. With no `from` it counts from the player's own position and
   * phase: a pending gate-off that will leave the position where it is makes the count held, and a
   * `loop` with the running loop's start and end is counted in the lap the player is in.
   */
  startShadow(loop: ActiveLoop, from?: ShadowCount): boolean {
    if (this.session.file === null) return false;
    const lapPhase =
      from === undefined ? (this.activeLoop.lapPhaseOf(loop) ?? undefined) : from.lapPhase;
    const origin = from ?? {
      frame: this.session.framesRendered,
      held: this.gateOffOwed && !this.gateOffAdvances,
    };
    if (
      !Number.isFinite(origin.frame) ||
      (lapPhase !== undefined && !Number.isFinite(lapPhase)) ||
      (loop !== null && (!Number.isFinite(loop.startFrame) || !Number.isFinite(loop.endFrame)))
    ) {
      this.log?.warn('SID player: ignoring a shadow started on a frame that is not a number.');
      return false;
    }
    if (loop !== null && !isRunnableLoop(loop.startFrame, loop.endFrame, loop.lapPhase)) {
      this.log?.warn(
        `SID player: ignoring a shadow lapping ${loop.startFrame}-${loop.endFrame} at lap phase ${loop.lapPhase}.`,
      );
      return false;
    }
    this.shadow.start(loop, {
      frame: frames(Math.max(0, Math.round(origin.frame))),
      held: origin.held,
      ...(lapPhase === undefined ? {} : { lapPhase }),
    });
    this.markDirty();
    return true;
  }

  getLapPhase(): number | null {
    return this.activeLoop.lapPhase();
  }

  stopShadow(): void {
    if (!this.shadow.isRunning()) return;
    this.shadow.stop();
    this.markDirty();
  }

  getShadowPosition(): Frames | null {
    return this.shadow.position();
  }

  getShadowCount(): ShadowCount | null {
    return this.shadow.count();
  }

  getShadowTicks(): number | null {
    return this.shadow.tickCount();
  }

  landOnShadow(settings?: JumpSettings): boolean {
    const count = this.shadow.count();
    if (count === null) return false;
    const record = this.varispeed.record;
    if (record === null || count.frame > record.frames || this.transport !== 'playing') {
      return false;
    }
    const there =
      !this.varispeedActive &&
      this.session.framesRendered === count.frame &&
      this.gateOffOwed === count.held;
    if (there) {
      // Nothing to send, but the lap may still be another one of a loop of alternating lengths.
      if (count.lapPhase !== undefined) this.activeLoop.setLapPhase(count.lapPhase);
      return true;
    }
    return this.land(count, settings);
  }

  /** A divisor on the clock and nothing else, which is what makes a tempo change nearly free. The
   *  span a tempo may reach is the application's to decide; core rejects only what it cannot divide
   *  by. */
  setTempo(multiplier: number): void {
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
      this.log?.warn(`SID player: ignoring a tempo multiplier of ${multiplier}.`);
      return;
    }
    this.tempoMultiplier = multiplier;
    this.applyIntervalChange();
  }

  setNominalIntervalUs(us: Microseconds): void {
    if (!Number.isFinite(us) || us <= 0) {
      this.log?.warn(`SID player: ignoring a nominal interval of ${us} µs.`);
      return;
    }
    this.nominalIntervalUs = us;
    this.applyIntervalChange();
  }

  /** Sets the mode and re-resolves the clock — the only path that makes a mode change audible. */
  setTimingMode(mode: TimingMode): void {
    if (this.timingMode === mode) return;
    this.timingMode = mode;
    this.applyIntervalChange();
  }

  /**
   * Voice 0/1/2 — the latched state. Replicates the firmware's own hardware-mute technique: forces
   * that voice's control register to 0 once, then drops every further write the tune's code makes to
   * it until unmuted.
   */
  resendRegisters(): void {
    this.session.frame?.markAllDirty();
  }

  setVoiceMuted(voice: number, muted: boolean): void {
    if (voice < 0 || voice >= VOICE_COUNT) return;
    this.mutedVoices[voice] = muted;
    this.applyEffectiveMute(voice);
  }

  /** Voice 0/1/2 — the momentary state a press-and-hold button drives. Release always restores
   *  whatever the latched state says, even if it changed while held. */
  setVoiceHeld(voice: number, held: boolean): void {
    if (voice < 0 || voice >= VOICE_COUNT) return;
    this.heldVoices[voice] = held;
    this.applyEffectiveMute(voice);
  }

  /** Drops every latched mute without disturbing whichever voice is currently held. */
  clearVoiceMutes(): void {
    this.mutedVoices.fill(false);
    for (let voice = 0; voice < VOICE_COUNT; voice++) {
      this.applyEffectiveMute(voice);
    }
  }

  /** Gain is documented as 0…1; a non-finite or out-of-range value would scale a register to NaN,
   *  which a typed-array write silently coerces to 0 and mutes the channel instead of erroring. */
  setOutputGain(gain: number): void {
    if (!Number.isFinite(gain) || gain < 0 || gain > 1) {
      this.log?.warn(`SID player: ignoring an output gain of ${gain} (must be 0…1).`);
      return;
    }
    this.outputGain = gain;
    this.session.frame?.setOutputGain(gain);
  }

  setRegisterScale(group: ScaledRegisterGroup, coefficient: number): void {
    this.registerScales[scaleSlot(group)] = coefficient;
    this.session.frame?.setRegisterScale(group, coefficient);
  }

  /**
   * Holds `field` at `value`, blended by `amount`, and carries it into every tune loaded after. A
   * refused hold is neither applied nor carried, and leaves any hold already on the field alone.
   */
  holdField(field: SidField, value: number, amount = 1): void {
    const index = resolveSidField(field);
    if (!isUsableHold(index, value, amount)) {
      this.log?.warn(
        `SID player: ignoring a hold of ${value} (amount ${amount}) on ${describeField(field)}.`,
      );
      return;
    }
    this.fieldHolds[index] = { field: { ...field }, value, amount };
    this.session.frame?.holdField(field, value, amount);
  }

  releaseField(field: SidField): void {
    const index = resolveSidField(field);
    if (index < 0) {
      this.log?.warn(`SID player: ignoring a release of ${describeField(field)}.`);
      return;
    }
    this.fieldHolds[index] = null;
    this.session.frame?.releaseField(field);
  }

  /**
   * Offsets `field` by `amount` and carries it into every tune loaded after. A refused offset is
   * neither applied nor carried, and leaves any offset already on the field alone; an amount of 0
   * hands the field back.
   */
  setFieldOffset(field: SidField, amount: number): void {
    const index = resolveSidField(field);
    if (!isUsableOffset(index, amount)) {
      this.log?.warn(`SID player: ignoring an offset of ${amount} on ${describeField(field)}.`);
      return;
    }
    this.fieldOffsets[index] = amount === 0 ? null : { field: { ...field }, amount };
    this.session.frame?.setFieldOffset(field, amount);
  }

  clearFieldOffset(field: SidField): void {
    const index = resolveSidField(field);
    if (index < 0) {
      this.log?.warn(`SID player: ignoring an offset release of ${describeField(field)}.`);
      return;
    }
    this.fieldOffsets[index] = null;
    this.session.frame?.clearFieldOffset(field);
  }

  setRestoringWrites(armed: boolean): void {
    this.session.frame?.setRestoringWrites(armed);
  }

  keepFrameInputs(target: RegisterFrameState | null): void {
    this.frameInputs = target;
    if (target === null) this.frameInputsWereTaken = false;
  }

  frameInputsTaken(): boolean {
    return this.frameInputsWereTaken;
  }

  /**
   * Validates and resolves every entry of `settings` once, so landing them is only assignment. A
   * refused entry is skipped with the warning its single-field method gives, and the rest still
   * apply.
   */
  private prepareSettings(settings: JumpSettings): PreparedSettings {
    const pitches: { voice: number; coefficient: number }[] = [];
    const voicePitch = settings.voicePitch ?? [];
    for (let voice = 0; voice < Math.min(voicePitch.length, VOICE_COUNT); voice++) {
      const coefficient = voicePitch[voice];
      if (!Number.isFinite(coefficient) || coefficient <= 0) {
        this.log?.warn(`SID player: ignoring a pitch coefficient of ${coefficient}.`);
        continue;
      }
      pitches.push({ voice, coefficient });
    }

    const offsets: { index: number; record: FieldOffsetRecord }[] = [];
    for (const { field, amount } of settings.fieldOffsets ?? []) {
      const index = resolveSidField(field);
      if (!isUsableOffset(index, amount)) {
        this.log?.warn(`SID player: ignoring an offset of ${amount} on ${describeField(field)}.`);
        continue;
      }
      offsets.push({ index, record: { field: { ...field }, amount } });
    }

    const holds: { index: number; field: SidField; record: FieldHoldRecord | null }[] = [];
    for (const { field, value, amount } of settings.fieldHolds ?? []) {
      const index = resolveSidField(field);
      const carried = { ...field };
      if (value === null) {
        if (index < 0) {
          this.log?.warn(`SID player: ignoring a release of ${describeField(field)}.`);
          continue;
        }
        holds.push({ index, field: carried, record: null });
        continue;
      }
      const blend = amount ?? 1;
      if (!isUsableHold(index, value, blend)) {
        this.log?.warn(
          `SID player: ignoring a hold of ${value} (amount ${blend}) on ${describeField(field)}.`,
        );
        continue;
      }
      holds.push({ index, field: carried, record: { field: carried, value, amount: blend } });
    }

    const mutes: { voice: number; muted: boolean }[] = [];
    const voiceMutes = settings.voiceMutes ?? [];
    for (let voice = 0; voice < Math.min(voiceMutes.length, VOICE_COUNT); voice++) {
      const muted = voiceMutes[voice];
      if (typeof muted !== 'boolean') {
        this.log?.warn(`SID player: ignoring a mute of ${String(muted)} on voice ${voice}.`);
        continue;
      }
      mutes.push({ voice, muted });
    }

    return { pitches, offsets, holds, mutes };
  }

  /**
   * Lands `prepared` on the coordinator's carried state and on the live frame, exactly as the
   * single-field methods do, so the next `loadTune` carries what landed. Builds no object, array or
   * closure and notifies no one: it runs on the frame path, ahead of the image restore that
   * re-zeroes the voices these mutes leave muted, and the landing's own `markDirty` follows the
   * restore.
   */
  private applyPreparedSettings(prepared: PreparedSettings): void {
    const frame = this.session.frame;
    const { pitches, offsets, holds, mutes } = prepared;

    for (const { voice, coefficient } of pitches) {
      this.voicePitch[voice] = coefficient;
      frame?.setVoicePitch(voice, coefficient);
    }
    for (const { index, record } of offsets) {
      if (record.amount === 0) {
        this.fieldOffsets[index] = null;
        frame?.clearFieldOffset(record.field);
      } else {
        this.fieldOffsets[index] = record;
        frame?.setFieldOffset(record.field, record.amount);
      }
    }
    for (const { index, field, record } of holds) {
      if (record === null) {
        this.fieldHolds[index] = null;
        frame?.releaseField(field);
      } else {
        this.fieldHolds[index] = record;
        frame?.holdField(field, record.value, record.amount);
      }
    }
    for (const { voice, muted } of mutes) {
      this.mutedVoices[voice] = muted;
      frame?.setVoiceMuted(voice, muted !== this.heldVoices[voice]);
    }
  }

  /** Allocates nothing: both buffers are the caller's, and zero-filled by index when no tune is
   *  loaded. */
  readRegisters(written: Uint8Array, sent: Uint8Array): void {
    const shortest = Math.min(written.length, sent.length);
    if (shortest < SID_REGISTER_COUNT) {
      throw new RangeError(
        `register buffers must hold ${SID_REGISTER_COUNT} bytes, got ${shortest}`,
      );
    }
    const frame = this.session.frame;
    if (frame === null) {
      for (let i = 0; i < SID_REGISTER_COUNT; i++) {
        written[i] = 0;
        sent[i] = 0;
      }
      return;
    }
    frame.readRegisters(written, sent);
  }

  /**
   * Turns the delivery history on at `capacity`, or off at 0, and carries the request into every
   * tune loaded after. A capacity already in force is left alone, so a host may repeat the call.
   *
   * A history built while a tune is loaded is seeded from the registers that tune last sent and
   * starts with `restarted` raised: the history only learns a register when a delivery writes it,
   * and a tune writes some of them once, long before the host asked.
   */
  keepDeliveries(capacity: number): void {
    if (!Number.isFinite(capacity) || capacity < 0 || capacity > MAX_KEPT_DELIVERIES) {
      this.log?.warn(
        `SID player: ignoring a delivery history of ${capacity} (must be 0…${MAX_KEPT_DELIVERIES}).`,
      );
      return;
    }
    const kept = Math.floor(capacity);
    if (kept === 0) {
      this.history = null;
      return;
    }
    if (this.history?.capacity === kept) return;

    const history = new DeliveryHistory(kept);
    const frame = this.session.frame;
    if (frame !== null) {
      const written = new Uint8Array(SID_REGISTER_COUNT);
      const sent = new Uint8Array(SID_REGISTER_COUNT);
      frame.readRegisters(written, sent);
      history.restart();
      history.seed(sent);
    }
    this.history = history;
  }

  /** Allocates nothing: `into` is the caller's. */
  drainDeliveries(into: DeliveryBatch): void {
    if (this.history === null) {
      into.count = 0;
      into.dropped = 0;
      into.restarted = false;
      return;
    }
    this.history.drain(into);
  }

  /** A hold or release of `filterType`, so the override has no copy of its own to disagree with. */
  setFilterMode(mode: SidFilterMode | null): void {
    if (mode === null) {
      this.releaseField({ name: 'filterType' });
    } else {
      this.holdField({ name: 'filterType' }, FILTER_MODE_BITS[mode]);
    }
  }

  /**
   * The φ2 of the machine on the far end, or null for one nobody knows. Only the application knows
   * what is there, so this is the route by which it tells the register shadow, and it is held, so
   * every tune loaded after plays against it. The other half of the ratio is the tune's own, read
   * from each tune's header as it loads, so one tune's clock never carries into the next.
   */
  setTargetClock(targetHz: number | null): void {
    if (targetHz !== null && clockRatio(this.tuneClockHz, targetHz) === null) {
      this.log?.warn(`SID player: ignoring a target clock of ${targetHz} Hz.`);
      return;
    }
    this.targetClockHz = targetHz;
    this.session.frame?.setTargetClock(this.tuneClockHz, targetHz ?? this.tuneClockHz);
  }

  /**
   * Voice `voice`'s own pitch coefficient, which composes with the clock correction and never
   * disturbs it. The three are independent; ganging them is this player's caller's business.
   */
  setVoicePitch(voice: number, coefficient: number): void {
    if (voice < 0 || voice >= VOICE_COUNT) return;
    if (!Number.isFinite(coefficient) || coefficient <= 0) {
      this.log?.warn(`SID player: ignoring a pitch coefficient of ${coefficient}.`);
      return;
    }
    this.voicePitch[voice] = coefficient;
    this.session.frame?.setVoicePitch(voice, coefficient);
  }

  createSavedState(): SavedPlayerState {
    return asSavedPlayerState(
      new SavedState(this, {
        // Every register frame's state has one shape, so a player with no tune makes it on its scratch
        // frame.
        registers: (this.session.frame ?? this.gateOff).createState(),
        loop: this.activeLoop.createState(),
        track: this.track.createState(),
        shadow: this.shadow.createState(),
        varispeed: this.varispeed.createState(),
        crossing: this.crossing.createState(),
      }),
    );
  }

  /**
   * Copies everything that decides the next frames into `into` and allocates nothing: one machine
   * image, a few small typed arrays, and references to what never changes once made. The two
   * mutable images a state would otherwise copy every time, the loop-entry buffer and the crossing
   * slots, are copied only when a fill has replaced the one the state holds, so a save a frame
   * costs about the machine image.
   */
  saveState(into: SavedPlayerState): void {
    const state = readSavedState(into);
    if (state === null || state.owner !== this) {
      this.log?.warn('SID player: ignoring a save into a state this player did not make.');
      return;
    }
    const machine = this.session.machine;
    const frame = this.session.frame;
    const file = this.session.file;
    if (machine === null || frame === null || file === null) {
      this.log?.warn('SID player: ignoring a save with no tune loaded.');
      return;
    }
    if (!this.crossing.fits(state.crossing)) {
      this.log?.warn('SID player: ignoring a save into a state made for other crossing lines.');
      return;
    }

    state.file = file;
    state.subtune = this.session.currentSubtune;
    state.loadGeneration = this.session.loadGeneration;
    state.framesRendered = this.session.framesRendered;
    machine.snapshotInto(state.machine);
    frame.saveInto(state.registers);
    this.activeLoop.saveInto(state.loop);
    this.track.saveInto(state.track);
    this.shadow.saveInto(state.shadow);
    this.varispeed.saveInto(state.varispeed);
    this.crossing.saveInto(state.crossing);

    if (state.loopEntryVersion !== this.loopEntryVersion) {
      copyImageBuffer(this.loopEntry, state.loopEntry);
      state.loopEntryVersion = this.loopEntryVersion;
    }
    state.loopEntryFilled = this.loopEntryFilled;
    state.trackLoopEntry = this.trackLoopEntry;
    state.queuedJump = this.queuedJump;
    state.queuedSettings = this.queuedSettings;
    state.handOffs = this.handOffs;

    state.tempoMultiplier = this.tempoMultiplier;
    state.nominalIntervalUs = this.nominalIntervalUs;
    state.timingMode = this.timingMode;
    state.machineExactRate = this.machineExactRate;
    state.machineRoundedRate = this.machineRoundedRate;

    for (let voice = 0; voice < VOICE_COUNT; voice++) {
      state.mutedVoices[voice] = this.mutedVoices[voice];
      state.heldVoices[voice] = this.heldVoices[voice];
    }
    state.voicePitch.set(this.voicePitch);
    state.outputGain = this.outputGain;
    state.registerScales.set(this.registerScales);
    state.targetClockHz = this.targetClockHz ?? Number.NaN;
    for (let index = 0; index < SID_FIELD_TABLE.length; index++) {
      state.fieldHolds[index] = this.fieldHolds[index];
      state.fieldOffsets[index] = this.fieldOffsets[index];
    }

    state.varispeedActive = this.varispeedActive;
    state.rateSource = this.rateSource;
    state.handingBack = this.handingBack;
    state.handbackLeadFrames = this.handbackLeadFrames;
    state.handbackImage = this.handbackImage;
    state.gateOffOwed = this.gateOffOwed;
    state.gateOffAdvances = this.gateOffAdvances;
  }

  /**
   * Puts every part back from `from`, or none of them: everything that can refuse is checked before
   * anything changes.
   *
   * The stream is left alone. A restore owes it no gate-off and queues no resync, since the frames
   * played on are the ones an undisturbed player sends; the transport is the host's, and stays.
   * The clock is re-timed when the restored rate or tempo moves it, the sink only when the tempo
   * does (a rate change, as everywhere, never retimes it).
   *
   * Crossing varispeed: restored into the hand, the running clock is the transport's already; out of
   * it, a non-playing varispeed's clock and sink end as they do for any exit, and the rate pitch
   * returns home through `endVarispeed`. A handback whose image had not yet arrived asks for it again.
   *
   * The anchor ring is reset to its seed, not kept: an anchor recorded after the save may have
   * been taken with a voice muted, which leaves that voice's control register zeroed in the image,
   * and a seek from it after the restore would carry the zero into a player that is not muted.
   */
  restoreState(from: SavedPlayerState): void {
    const state = readSavedState(from);
    const refusal = this.refusalFor(state);
    if (state === null || refusal !== null) {
      this.log?.warn(`SID player: ignoring a saved state ${refusal}.`);
      return;
    }
    const machine = this.session.machine;
    const frame = this.session.frame;
    if (machine === null || frame === null) return;

    const playing = this.transport === 'playing';
    const priorIntervalUs = this.runningIntervalUs;
    const tempoMoved =
      this.tempoMultiplier !== state.tempoMultiplier ||
      this.nominalIntervalUs !== state.nominalIntervalUs ||
      this.timingMode !== state.timingMode;
    const rateMoved =
      this.machineExactRate !== state.machineExactRate ||
      this.machineRoundedRate !== state.machineRoundedRate;

    // A replay on its way would land on the position this puts back, and so would a handback's
    // image request, which the new generation strands.
    this.session.discardOutstandingJump();
    this.handbackGeneration++;
    if (this.varispeedActive && !state.varispeedActive) {
      this.leaveVarispeedForRebuild();
    } else if (!this.varispeedActive && state.varispeedActive) {
      this.varispeedRun++;
    }

    machine.restore(state.machine);
    frame.restoreFrom(state.registers);
    this.session.framesRendered = frames(state.framesRendered);
    this.activeLoop.restoreFrom(state.loop);
    this.track.restoreFrom(state.track);
    this.session.adoptIndexedLengthFrames(this.track.trackEndFrame());
    this.shadow.restoreFrom(state.shadow);
    this.varispeed.restoreFrom(state.varispeed);
    this.crossing.restoreFrom(state.crossing);
    this.ring.keepSeedOnly();

    if (this.loopEntryVersion !== state.loopEntryVersion) {
      copyImageBuffer(state.loopEntry, this.loopEntry);
      this.loopEntryVersion = state.loopEntryVersion;
    }
    this.loopEntryFilled = state.loopEntryFilled;
    this.trackLoopEntry = state.trackLoopEntry;
    this.queuedJump = state.queuedJump;
    this.queuedSettings = state.queuedSettings;
    this.handOffs = state.handOffs;

    // Assigned only where they differ: a number stored again into a field the engine keeps boxed
    // is a new box, and a restore that moves nothing here is the common one.
    if (tempoMoved || rateMoved) {
      this.tempoMultiplier = state.tempoMultiplier;
      this.nominalIntervalUs = microseconds(state.nominalIntervalUs);
      this.timingMode = state.timingMode;
      this.machineExactRate = state.machineExactRate;
      this.machineRoundedRate = state.machineRoundedRate;
    }

    for (let voice = 0; voice < VOICE_COUNT; voice++) {
      this.mutedVoices[voice] = state.mutedVoices[voice];
      this.heldVoices[voice] = state.heldVoices[voice];
    }
    this.voicePitch.set(state.voicePitch);
    if (this.outputGain !== state.outputGain) this.outputGain = state.outputGain;
    this.registerScales.set(state.registerScales);
    const targetClockHz = Number.isNaN(state.targetClockHz) ? null : state.targetClockHz;
    if (this.targetClockHz !== targetClockHz) this.targetClockHz = targetClockHz;
    for (let index = 0; index < SID_FIELD_TABLE.length; index++) {
      this.fieldHolds[index] = state.fieldHolds[index];
      this.fieldOffsets[index] = state.fieldOffsets[index];
    }

    this.varispeedActive = state.varispeedActive;
    this.rateSource = state.rateSource;
    this.handingBack = state.handingBack;
    this.handbackLeadFrames = state.handbackLeadFrames;
    this.handbackImage = state.handbackImage;
    // A paused player keeps an owed gate-off for the first tick of `play()`: a silent run leaves one.
    this.gateOffOwed = state.gateOffOwed;
    // A landing's gate-off moves the position only while something runs the clock.
    const ticking = playing || this.varispeedActive;
    this.gateOffAdvances = ticking && state.gateOffAdvances;

    if (ticking && (tempoMoved || rateMoved)) {
      const intervalUs = this.effectiveIntervalUs();
      if (intervalUs !== priorIntervalUs) {
        this.clock.setIntervalUs(intervalUs);
        this.runningIntervalUs = intervalUs;
      }
      if (tempoMoved) this.sink.retime(intervalUs);
    }
    if (this.handingBack && this.handbackImage === null) void this.requestHandbackImage();

    // Last, for the reason `enforceLoop` gives: a listener may call straight back in. And only when
    // a published field moved, since the store builds the snapshot before it compares.
    if (this.restoreMovedPublished()) this.markDirty();
  }

  /** Why `state` cannot be restored into this player now, as the end of "ignoring a saved state …",
   *  or null when it can. Allocates nothing for a state that can. */
  private refusalFor(state: SavedState | null): string | null {
    if (state === null || state.owner !== this) return 'that this player did not make';
    if (state.file === null) return 'that was never saved into';
    if (
      this.session.machine === null ||
      state.file !== this.session.file ||
      state.loadGeneration !== this.session.loadGeneration
    ) {
      return 'taken on another load';
    }
    if (state.subtune !== this.session.currentSubtune) return 'taken on another subtune';
    if (!this.crossing.fits(state.crossing)) return 'made for other crossing lines';
    // Nothing here can start the clock a varispeed runs on, and no clock means no tick to play it.
    if (state.varispeedActive && !this.varispeedActive && this.transport !== 'playing') {
      return 'taken in varispeed while the player is not playing';
    }
    if (this.transport === 'stopped' || this.transport === 'ended') {
      return 'into a player that has not started';
    }
    return null;
  }

  /**
   * Whether anything a restore can move differs from what the published snapshot holds, compared
   * field against field so that a restore which changes nothing a consumer reads builds nothing. A
   * lap-style gate: a published field a restore can change has to join it, or a restore stops
   * publishing it. Out, because a restore cannot move them: the transport, the error, the subtune
   * and its count, and the prepared frames.
   */
  private restoreMovedPublished(): boolean {
    const published = this.store.getSnapshot();
    const tune = published.tune;
    if (tune === null || this.publishedLoopStale()) return true;
    const tempo = published.tempo;
    // Off the clock the interval is a function of what is compared below, so only a running one can
    // differ on its own.
    const clocked = this.transport === 'playing' || this.varispeedActive;
    if (
      tune.lengthFrames !== this.track.trackEndFrame() ||
      !sameQueuedJump(tune.queuedJump, this.queuedJump) ||
      tune.handOffs !== this.handOffs ||
      tune.recordedFrames !== this.recordedFrames() ||
      tune.shadowRunning !== this.shadow.isRunning() ||
      published.repeatTrack !== this.track.repeatEnabled() ||
      tempo.multiplier !== this.tempoMultiplier ||
      tempo.nominalIntervalUs !== this.nominalIntervalUs ||
      tempo.timingMode !== this.timingMode ||
      tempo.rate.exactCallsPerFrame !== this.machineExactRate ||
      tempo.rate.roundedCallsPerFrame !== this.machineRoundedRate ||
      (clocked && tempo.effectiveIntervalUs !== this.runningIntervalUs)
    ) {
      return true;
    }
    for (let voice = 0; voice < VOICE_COUNT; voice++) {
      const { muted, held } = published.voices[voice];
      if (muted !== this.mutedVoices[voice] || held !== this.heldVoices[voice]) return true;
    }
    return false;
  }

  /**
   * Tears playback down. Deliberately lighter than `stop()`: re-initialising the subtune here costs
   * a synchronous machine run nothing will ever play.
   */
  dispose(): void {
    this.clock.stop();
    this.session.discardOutstandingJump();
    this.declared.clear();
    this.dropPreparedImages();
    this.session.dispose();
    if (this.prepareRunner !== undefined && this.prepareRunner !== this.replayRunner) {
      this.prepareRunner.dispose();
    }
    this.fieldHolds.fill(null);
    this.fieldOffsets.fill(null);
    this.history = null;
    this.frameInputs = null;
    if (this.varispeedActive || this.transport === 'playing' || this.transport === 'paused') {
      this.sink.end();
    }
    this.endVarispeed();
  }

  /**
   * One emulated frame, one delivered frame — including frames where nothing changed, so the stream
   * and the frame grid stay one-to-one and a frame's place in the grid always names its due time.
   *
   * `dueAtMs` is when the clock says this frame fell due, which is before now and one interval apart
   * from its neighbour when a callback releases several at once. It rides through to the sink so
   * delivery is anchored to the frame grid rather than to whenever this thread reached it. It is
   * null for a frame `runSilently` moves through: everything happens as on a tick, and nothing is
   * sent.
   */
  private readonly onTick = (dueAtMs: Milliseconds | null, catchUpClamped: boolean): void => {
    const ticked = dueAtMs !== null;
    if (ticked) this.frameInputsWereTaken = false;
    const machine = this.session.machine;
    const frame = this.session.frame;
    if (machine === null || frame === null) {
      return;
    }

    // Counted before anything else this tick does, so a listener a tick wakes reads the shadow and
    // the position of the same tick. A paused player's shadow stands still, even while a non-playing
    // varispeed runs the clock.
    if (ticked && this.transport === 'playing') this.shadow.tick(this.track);

    if (this.varispeedActive) {
      this.varispeedTick(machine, frame, dueAtMs, catchUpClamped);
      return;
    }

    // The gate-off a jump owes takes this tick's slot: the resync it leads is already armed on the
    // live frame and goes out on the next one.
    if (this.gateOffOwed) {
      this.gateOffOwed = false;
      this.deliver(this.gateOffFrame(), dueAtMs, catchUpClamped);
      return;
    }

    let result: FrameResult;
    try {
      result = machine.runFrame();
    } catch (error) {
      this.fail(`the play routine could not run — ${describeError(error)}`);
      return;
    }
    // Recorded before the completion check: a runaway routine's headroom is exactly what a
    // consumer needs to see, alongside the failure the incomplete branch below raises for it.
    this.lastCyclesUsed = cycles(result.cyclesUsed);
    this.playCallCycles = result.cyclesUsed;
    if (!result.completed) {
      this.fail(
        `the play routine did not return within its cycle budget (${result.cyclesUsed} cycles)`,
      );
      return;
    }

    if (ticked) this.keepInputsOf(frame);
    this.deliver(frame.takeSnapshot(), dueAtMs, catchUpClamped);
    this.session.framesRendered = frames(this.session.framesRendered + 1);
    this.captureAtCrossing(machine, frame, this.session.framesRendered);
    this.ring.maybeRecord(machine, frame, this.session.framesRendered);
    this.enforceLoop(machine, frame, !ticked);
    // Last, so one comparison sees both what the play call did to the rate and what a lap's or a
    // hand-off's restore put in its place.
    this.followPlayRate();
  };

  /**
   * Saves the live machine when the playhead has just reached a frame something wants kept: the
   * active loop's own start while the loop has no entry image, else a frame on a declared line.
   * Never more than one copy a tick, and nothing but a few comparisons when there is no hit —
   * nothing is allocated and no host code runs.
   *
   * The loop's start is saved straight into `loopEntry` and the declared lines skip that frame, so a
   * loop set a frame ahead of the playhead laps from the image saved as it crossed its start. Not
   * while a change is pending: its image may be `loopEntry`, and the running loop never re-enters
   * its own start again.
   *
   * Reached only on a tick that ran the machine, so neither varispeed nor a gate-off tick saves.
   */
  private captureAtCrossing(machine: C64Machine, frame: RegisterFrame, position: Frames): void {
    const loop = this.activeLoop.get();
    if (
      loop !== null &&
      loop.startFrame === position &&
      this.activeLoop.entryImage() === null &&
      this.activeLoop.pendingChange() === null
    ) {
      this.saveLive(this.loopEntry, machine, frame, position);
      this.markLoopEntryFilled();
      this.activeLoop.setEntryImage(this.loopEntry);
      return;
    }
    const slot = this.crossing.take(position);
    if (slot !== null) this.saveLive(slot, machine, frame, position);
  }

  /** Copies the live pair into `target` in place, allocating nothing. */
  private saveLive(
    target: ImageBuffer,
    machine: C64Machine,
    frame: RegisterFrame,
    position: Frames,
  ): void {
    machine.snapshotInto(target.machine);
    frame.snapshotValuesInto(target.registers);
    target.frame = position;
  }

  /** `loopEntry` has just been filled: it holds a fill no state has copied yet. */
  private markLoopEntryFilled(): void {
    this.loopEntryFilled = true;
    this.loopEntryVersion = ++this.imageVersions;
  }

  /** Copies the live frame's state into the host's `keepFrameInputs` target, if it gave one, just
   *  before the frame is shaped and delivered. Allocates nothing. */
  private keepInputsOf(frame: RegisterFrame): void {
    const target = this.frameInputs;
    if (target === null) return;
    frame.saveInto(target);
    this.frameInputsWereTaken = true;
  }

  /** Hands one frame to the sink and measures the hand-off. The reading is taken before the call so
   *  it measures core's own lag against the frame grid, not the sink's work. A silent run's frame,
   *  with no due time, goes nowhere. */
  private deliver(frame: SidFrame, dueAtMs: Milliseconds | null, catchUpClamped: boolean): void {
    if (dueAtMs === null) return;
    const handOffMs = this.time.now();
    this.sink.deliver(frame, this.session.framesRendered, dueAtMs, catchUpClamped);
    // After the sink call, so the append never delays the wire.
    this.history?.record(frame, dueAtMs);

    this.scheduledFrames++;
    const lagMs = handOffMs - dueAtMs;
    this.sumLagMs += lagMs;
    if (lagMs > this.worstLagMs) {
      this.worstLagMs = lagMs;
    }
    if (lagMs > this.effectiveIntervalUs() / MICROSECONDS_PER_MILLISECOND) {
      this.lateFrames++;
    }
    // A clamped advance carries a due time later than the truth, so this frame's lag under-reports.
    // Counted rather than dropped from the average: a consumer reading a clamped count above zero
    // knows the lag figures beside it are a floor, which excluding them would hide.
    if (catchUpClamped) {
      this.clampedFrames++;
    }
    if (this.lastDueAtMs !== null && dueAtMs < this.lastDueAtMs) {
      this.reorderedFrames++;
    }
    this.lastDueAtMs = dueAtMs;
  }

  /**
   * One tick of varispeed: the source names a rate, the playhead moves by it, the record entry
   * under the playhead is fed through the live frame, and one frame goes out — even when nothing
   * changed, so the stream and the frame grid stay one-to-one. No machine runs.
   *
   * A loop carrying `varispeedStart` holds the playhead inside it: a wrap is a move along the record,
   * never a lap, so it restores no image, owes no resync and leaves the queued jump alone. The pitch
   * follows the distance travelled, so a playhead held at a stopped start or the record's ends is
   * silent.
   *
   * While handing back the rate is 1 and the loop in force is enforced as a live tick enforces it.
   * Once the playhead reaches the frame of the image the handback is waiting on, the machine takes
   * over from it.
   *
   * A pending gate-off (a landing's, or a lap on the record's) takes the tick's slot: the record is
   * not fed and the gate-off goes out. A landing on a bare frame moves the position and the record
   * on by one meanwhile; every other leaves them where they are, as a live gate-off tick does.
   */
  private varispeedTick(
    machine: C64Machine,
    frame: RegisterFrame,
    dueAtMs: Milliseconds | null,
    catchUpClamped: boolean,
  ): void {
    const varispeed = this.varispeed;
    if (this.gateOffOwed) {
      this.gateOffOwed = false;
      this.lastCyclesUsed = cycles(0);
      this.deliver(this.gateOffFrame(), dueAtMs, catchUpClamped);
      if (!this.gateOffAdvances) return;
      this.gateOffAdvances = false;
      varispeed.moveBy(1);
    } else {
      let rate = 1;
      if (!this.handingBack) {
        try {
          rate = this.rateSource === null ? 0 : this.rateSource(varispeed.position, this.tickUs());
        } catch (error) {
          this.fail(`the varispeed rate source threw — ${describeError(error)}`);
          return;
        }
        if (!Number.isFinite(rate)) rate = 0;
      }

      // A handback tick runs the loop through `enforceLoop`, so it is never held.
      const travelled = varispeed.moveBy(rate, this.handingBack ? null : this.activeLoop.get());
      varispeed.feed(frame);
      frame.setRatePitch(Math.abs(travelled));
      this.lastCyclesUsed = cycles(0);
      if (dueAtMs !== null) this.keepInputsOf(frame);
      this.deliver(frame.takeSnapshot(), dueAtMs, catchUpClamped);
    }
    this.session.framesRendered = frames(Math.floor(varispeed.position));

    if (!this.handingBack) return;
    const action = this.enforceLoop(machine, frame, dueAtMs === null);
    // A lap or a hand-off restored the machine, and either one ended this varispeed: the clock
    // re-times here, on the last tick of the varispeed that owned it.
    this.followPlayRate();
    if (action !== 'none') return;
    const image = this.handbackImage;
    if (image !== null && this.session.framesRendered === image.frame) this.adoptHandback(image);
  }

  /** The interval the running clock paces at — what a varispeed tick is handed as its own. Read
   *  from the value the clock was last given, since recomputing it builds a rate object. */
  private tickUs(): number {
    return Number.isNaN(this.runningIntervalUs) ? 0 : this.runningIntervalUs;
  }

  /** Runs whatever loop is in force against the frame just rendered: a lap re-enters and owes the
   *  stream a resync, as does a hand-off to a queued jump; a track end with repeat off ends the
   *  track. Each of those ends a handback, so every branch that moves the stream also ends
   *  varispeed, except a lap with no entry image held whose start the record covers: that one goes
   *  on the record and the handback carries on. Reports what it did. */
  private enforceLoop(
    machine: C64Machine,
    frame: RegisterFrame,
    silent: boolean,
  ): AdvanceResult['action'] {
    const outcome = this.activeLoop.advance(
      machine,
      frame,
      this.ring,
      this.track,
      this.session.framesRendered,
    );
    if (outcome.action === 'none') return 'none';
    if (outcome.action === 'stopped') {
      this.endTrack();
      return 'stopped';
    }
    // The result is the tracker's own and the next `advance` refills it, so what is read of it is
    // read here.
    let action = outcome.action;
    const landedFrame = outcome.frame;
    if (action === 'due-unheld') {
      const record = this.varispeed.record;
      // The record needs ticks to play it, which a silent run of a paused player will not get.
      if (this.transport === 'playing' && record !== null && landedFrame <= record.frames) {
        this.lapOnRecord(landedFrame);
        return action;
      }
      // Nothing else covers the start: the replay the tracker held back runs here, as it always has.
      if (seekToFrame(machine, frame, this.ring, landedFrame) === null) return 'none';
      action = 'looped';
    }
    if (action === 'looped') {
      this.endVarispeed();
      this.session.framesRendered = landedFrame;
      this.queueResync(silent);
      // A lap that changes nothing a consumer reads builds nothing. What can change on one is the
      // loop (the track's own loop arming, a named change landing) and the varispeed a lap ends.
      if (this.publishedLoopStale()) this.markDirty();
    } else if (action === 'handed-off') {
      // Every coordinator and tracker update comes before `markDirty`, whose listeners run
      // synchronously and may call straight back in: they must see a consistent snapshot, and what
      // they do must not be overwritten afterwards.
      this.endVarispeed();
      this.session.framesRendered = landedFrame;
      this.forgetQueuedJump();
      this.handOffs++;
      if (this.activeLoop.get() === null) this.activeLoop.setEntryImage(this.trackLoopEntry);
      // A hand-off lands the playhead somewhere else; a lap, above, does not, and is recorded like
      // any frame.
      this.history?.restart();
      this.queueResync(silent);
      this.markDirty();
    }
    return action;
  }

  /** Whether the loop, the pending change or the varispeed flag differs from what the snapshot last
   *  built published — the only published fields a lap can move. Reference compares, so a lap that
   *  keeps its loop asks nothing of the snapshot. */
  private publishedLoopStale(): boolean {
    return (
      this.activeLoop.get() !== this.publishedLoop ||
      this.activeLoop.pendingChange() !== this.publishedChange ||
      this.varispeedActive !== this.publishedVarispeed
    );
  }

  /**
   * A lap with no entry image held re-enters on the record at the loop's start, so it never replays
   * on this thread: the record position moves to the start and the lap's resync is owed, a gate-off
   * that leaves the position where it is. In live play it starts a handback; one already under way
   * carries on, with the image it asked for. The loop's own entry image is asked for here as well,
   * which ends the handback at the next lap once it is built. A lap is not a discontinuity, so the
   * history is not restarted.
   */
  private lapOnRecord(startFrame: Frames): void {
    const handingBack = this.handingBack;
    this.putRecordAt(startFrame, true);
    if (!handingBack) this.beginHandback();
    const loop = this.activeLoop.get();
    if (loop !== null) void this.captureActiveLoopEntry(loop);
    this.markDirty();
  }

  /**
   * The track played through and stopped. Leaves the playhead at the track's end rather than
   * snapping it to zero, so a consumer can see where playback finished, and deliberately does not
   * re-initialise the subtune — that would reset the position counter, and `play()` from `'ended'`
   * already falls through its own non-paused branch to restart from the beginning.
   */
  private endTrack(): void {
    this.endVarispeed();
    this.haltPlayback();
    // A scrub still in flight would otherwise land after this reports `ended`, restore a position
    // and queue a resync that — with the clock stopped — goes out at once, so the player would report
    // `ended` and then audibly resume.
    this.session.discardOutstandingJump();
    this.sink.end();
    this.transport = 'ended';
    this.markDirty();
  }

  /** What every transport halt shares: the clock stops, the step a jump still owed is dropped, and
   *  so is whatever the sink still holds — no tick is coming to drain either. */
  private haltPlayback(): void {
    this.clock.stop();
    this.gateOffOwed = false;
    this.sink.reset();
  }

  /** The register record's length as the snapshot publishes it, or null without a record. */
  private recordedFrames(): Frames | null {
    const record = this.varispeed.record;
    return record === null ? null : frames(record.frames);
  }

  /**
   * Starts the clock a varispeed entered from a stopped transport runs on, failing the player as
   * `play()` does when it cannot. A start that resolves after its varispeed has already ended stops
   * the clock again, unless something else — a later start, or live playback — wants it running.
   */
  private async startVarispeedClock(run: number, intervalUs: Microseconds): Promise<void> {
    const start = ++this.clockStarts;
    try {
      await this.clock.start(intervalUs, this.onTick);
    } catch (error) {
      if (this.varispeedRun !== run) return;
      this.sink.end();
      this.fail(`the frame clock could not start — ${describeError(error)}`);
      return;
    }
    const abandoned = this.varispeedRun !== run && !this.varispeedActive;
    if (abandoned && this.clockStarts === start && this.transport !== 'playing') {
      this.clock.stop();
    }
  }

  /**
   * The one routine every exit from varispeed runs: the handback is dropped, the source let go and
   * the rate pitch returned to home. The rate pitch lives on the `RegisterFrame`, which `stop()` and
   * a subtune change keep, so one left at 0 would silence the next play.
   *
   * It leaves the clock, the sink and the transport to the exit that called it, and does not
   * notify.
   */
  private endVarispeed(): void {
    if (!this.varispeedActive) return;
    this.varispeedActive = false;
    this.varispeedRun++;
    this.rateSource = null;
    this.dropHandback();
    this.session.frame?.setRatePitch(1);
  }

  /** Abandons the handback, and with it any image request still on its way. */
  private dropHandback(): void {
    this.handingBack = false;
    this.gateOffAdvances = false;
    this.handbackImage = null;
    this.handbackGeneration++;
  }

  /**
   * The exit for a caller about to re-init or rebuild the machine, so no landing is owed. A varispeed
   * that is not playing owns the running clock and the open sink, and nothing else would stop them.
   */
  private leaveVarispeedForRebuild(): void {
    if (!this.varispeedActive) return;
    if (this.transport !== 'playing') {
      this.haltPlayback();
      this.sink.end();
    }
    this.endVarispeed();
  }

  /**
   * Leaves varispeed for a player that is not playing, or whose handback is abandoned: silence the
   * chip, stop the clock, and bring the machine to the position silently through the same paused
   * landing a seek while paused takes. The transport reads `paused` even from `stopped` or `ended`,
   * since the position is no longer the top.
   */
  private landPaused(): void {
    this.haltPlayback();
    // Immediate, as in `pause()`: queued behind frames the sink still holds it would land late.
    this.deliverNow(this.gateOffFrame());
    this.sink.end();
    this.endVarispeed();
    this.transport = 'paused';
    void this.session.jumpToFrame(frames(Math.floor(this.varispeed.position)));
    this.markDirty();
  }

  private seekVarispeed(target: Frames, settings?: JumpSettings): Promise<void> {
    if (Number.isNaN(target)) {
      this.log?.warn(`SID player: ignoring a seek to ${target}.`);
      return Promise.resolve();
    }
    const prepared = settings === undefined ? null : this.prepareSettings(settings);
    this.varispeed.moveTo(target);
    this.session.framesRendered = frames(Math.floor(this.varispeed.position));
    if (prepared !== null) this.applyPreparedSettings(prepared);
    // The image asked for was ahead of the old position, so the answer would land in the wrong place.
    if (this.handingBack) void this.requestHandbackImage();
    if (prepared !== null) this.markDirty();
    return Promise.resolve();
  }

  /**
   * Asks for the machine's image `handbackLeadFrames` ahead of the playhead, under a new generation.
   * An answer that is still current and not behind the playhead is held until the playhead reaches
   * it; one behind it asks again with double the lead, since replay time is what outran the record.
   */
  private async requestHandbackImage(): Promise<void> {
    const record = this.varispeed.record;
    if (record === null) return;
    const generation = ++this.handbackGeneration;
    this.handbackImage = null;
    const target = frames(
      Math.min(Math.floor(this.varispeed.position) + this.handbackLeadFrames, record.frames),
    );
    const start = this.chainStartFor(target);
    const image = await this.session.replayImage(target, {
      mutes: NO_VOICES_MUTED,
      ...(start === null ? {} : { start }),
    });
    if (generation !== this.handbackGeneration) return;

    if (image === null) {
      this.fail('the handback could not rebuild the tune ahead of the playhead');
      return;
    }
    const position = Math.floor(this.varispeed.position);
    if (image.frame < position) {
      this.handbackLeadFrames *= 2;
      void this.requestHandbackImage();
    } else if (image.frame === position) {
      // The playhead is already there and its record frame already out: no tick is left to wait for.
      this.adoptHandback(image);
    } else {
      this.handbackImage = image;
    }
  }

  /**
   * Hands the stream to the machine at `image`. The chip state the record has built to this frame
   * is the state live playback would have built, so nothing is gated off or re-sent: the image goes
   * onto the live pair and the next tick runs the tune.
   */
  private adoptHandback(image: ReplayResult): void {
    this.session.adoptState(image.machine, image.registers, image.frame);
    this.endVarispeed();
    this.markDirty();
  }

  /**
   * Arms the chip resync a restore owes the stream.
   *
   * `markAllDirty` is the resync itself: it forces all 25 registers into whichever frame is taken
   * next. While playing that is the tick after the gate-off, which leads by a frame so every voice
   * gets a real release window before it re-attacks.
   *
   * Nothing is ticking while paused or stopped, so there is no tick to ride and no stream to stay in
   * step with — the frame goes out at once instead.
   *
   * A lap in a silent run owes its gate-off whatever the transport reads, since it uses up one of
   * the run's frames, and sends nothing.
   */
  private queueResync(silent = false): void {
    const frame = this.session.frame;
    if (frame === null) return;

    frame.markAllDirty();
    if (this.transport === 'playing' || silent) {
      this.gateOffOwed = true;
      return;
    }
    // This jump supersedes a gate-off a silent run left owed.
    this.gateOffOwed = false;

    // A jump landing while paused must stay silent: the pause already zeroed the three voice control
    // registers on the real chip, and this is a full re-emit, so sent verbatim it could re-open a
    // gate while the consumer still reads `paused`. Only the outgoing frame is forced — the live
    // frame keeps its true values, which `play()`'s paused branch restores.
    const resync = frame.takeSnapshot();
    this.deliverNow(this.transport === 'paused' ? withVoiceGatesOff(resync) : resync);
  }

  /** Hands one frame to the sink at once and records it, off the frame grid: the time is when it
   *  went out, not a due time. */
  private deliverNow(frame: SidFrame): void {
    this.sink.deliverNow(frame);
    this.history?.record(frame, this.time.now());
  }

  /** A frame that gates every voice off — enough to release every note, and nothing else. */
  private gateOffFrame(): SidFrame {
    for (let voice = 0; voice < VOICE_COUNT; voice++) {
      this.gateOff.onSidWrite(VOICE_CONTROL_REGISTERS[voice], 0);
    }
    return this.gateOff.takeSnapshot();
  }

  /**
   * A replay to `startFrame` off-thread; or null when it needs none (frame 0 — the anchor ring's own
   * seed already is one) or the file/subtune moved on underneath the request while it was in flight. Shared by `captureTrackLoopEntry` and
   * `captureActiveLoopEntry`, which each layer on the staleness check specific to what they are
   * caching the image for.
   */
  private async captureEntryImage(startFrame: Frames): Promise<HeldImage | null> {
    if (startFrame === 0) return null;
    return this.replayEntryImage(startFrame);
  }

  /** The image `TuneStart.held` has at `frame`, as an entry image. Not chainable, since nothing says
   *  how the host took it. */
  private hostImageAt(frame: Frames): HeldImage | null {
    const anchor = this.session.heldImageAt(frame);
    return anchor === null ? null : { anchor, chainable: false, mutedAtCapture: false };
  }

  /** Files the host's image at `loop`'s start, when it has one and nothing else stands there, so a
   *  loop armed now re-enters from it in this same turn. */
  private takeHostImage(loop: ActiveLoop): void {
    if (loop === null || this.imageAt(loop.startFrame) !== null) return;
    const held = this.hostImageAt(loop.startFrame);
    if (held !== null) this.rememberEntryImage(held);
  }

  /** The replay behind `captureEntryImage`, with no frame-0 shortcut: an image is a replay to
   *  `startFrame` whatever that frame is, checked against the file and subtune it was issued for. */
  private async replayEntryImage(startFrame: Frames): Promise<HeldImage | null> {
    const file = this.session.file;
    if (file === null) return null;
    const subtune = this.session.currentSubtune;

    // The session reads the mutes it seeds the replay with as it issues the request, so this is
    // read at the same moment to say what the image was taken under.
    const mutedAtCapture = this.anyVoiceMuted();
    const result = await this.session.replayImage(startFrame);
    if (result === null) return null;
    if (this.session.file !== file || this.session.currentSubtune !== subtune) return null;
    return { anchor: result, chainable: !mutedAtCapture, mutedAtCapture };
  }

  /**
   * Produces the track loop's own re-entry image once, off-thread — run ahead of need, from
   * `setTrackStructure`, since `advance` arms this loop itself only once the track first wraps.
   *
   * Re-checked against the loop start on the way back, on top of `captureEntryImage`'s own file and
   * subtune guard: a fresh detection landing mid-capture would otherwise cache an image for a loop
   * that is no longer the one detected.
   */
  private async captureTrackLoopEntry(): Promise<void> {
    const startFrame = this.track.loopStartFrame();
    if (startFrame === null) return;
    // The host's own is taken at once, so a silent run straight after laps on it.
    const result = this.hostImageAt(startFrame) ?? (await this.captureEntryImage(startFrame));
    if (result === null) return;
    if (this.track.loopStartFrame() !== startFrame) return;

    this.trackLoopEntry = result.anchor;
    this.rememberEntryImage(result);
    if (this.activeLoop.get() === null || this.activeLoop.get()?.startFrame === startFrame) {
      this.activeLoop.setEntryImage(result.anchor);
    }
  }

  /**
   * Produces `loop`'s own re-entry image once, off-thread unless the host holds it — the mechanism `captureTrackLoopEntry`
   * already gives the track's own loop, generalized to any loop a performer arms through
   * `setActiveLoop`. Without it, a marker loop's narrow, endlessly-repeated frame range never earns
   * itself a usable anchor on the ring (`AnchorRing.select` needs one recorded a full nudge range
   * *before* the target, which a loop that only ever revisits its own start never gets), so every
   * lap would replay from the frame-0 seed at a cost proportional to how deep the loop sits.
   *
   * Also re-run wherever something strands an already-captured image out from under the presently
   * active loop — a subtune change, a fresh track-structure detection — rather than leaving that
   * loop to pay a slow lap before the performer happens to re-arm it.
   *
   * The image is cached whatever the performer did to the loop while it was in flight — it describes
   * a frame of this file and subtune, which `captureEntryImage` has already checked, and nothing
   * about the loop's bounds changes what it is an image *of*. Only handing it to the tracker is
   * re-checked, and against the start frame alone: a loop whose end moved mid-capture still enters
   * through this very image.
   */
  private async captureActiveLoopEntry(loop: ActiveLoop): Promise<void> {
    if (loop === null) return;
    // The host's own is taken at once, so a silent run straight after laps on it.
    const held = this.hostImageAt(loop.startFrame);
    // A declared start is the build scheduler's: it lands the image and hands it to the loop, so a
    // capture here would replay the same frame a second time.
    if (held === null && this.declared.has(loop.startFrame)) return;
    if (held === null && this.capturesInFlight.has(loop.startFrame)) return;
    this.capturesInFlight.add(loop.startFrame);
    let result: HeldImage | null = null;
    try {
      result = held ?? (await this.captureEntryImage(loop.startFrame));
    } finally {
      this.capturesInFlight.delete(loop.startFrame);
    }
    if (result === null) return;

    this.rememberEntryImage(result);
    if (this.activeLoop.get()?.startFrame !== loop.startFrame) return;
    // The playhead may have crossed the start while this was in flight and armed the loop itself.
    if (this.activeLoop.entryImage()?.frame === loop.startFrame) return;
    this.activeLoop.setEntryImage(result.anchor);
  }

  /**
   * Hands the tracker the image for the queued jump `record`: whichever already stands at its start
   * frame, else — for a frame no one declared — a one-off capture. A declared frame's build hands
   * the image over when it lands.
   */
  private armQueuedImage(record: QueuedJump): void {
    const held = this.prepared.get(record.startFrame) ?? this.loopEntries.get(record.startFrame);
    this.activeLoop.setQueuedImage(held?.anchor ?? null);
    if (held === undefined && !this.declared.has(record.startFrame)) {
      void this.captureQueuedImage(record);
    }
  }

  /** Captures the start frame of `record` once, off-thread, and hands it over if `record` is still
   *  the jump queued when the image arrives. Frame 0 is replayed here too: a loop at 0 re-enters
   *  through the ring's seed, but a queued hand-off restores only from an image it is given. */
  private async captureQueuedImage(record: QueuedJump): Promise<void> {
    const result = await this.replayEntryImage(record.startFrame);
    if (result === null) return;

    this.rememberEntryImage(result);
    if (this.queuedJump === record) this.activeLoop.setQueuedImage(result.anchor);
  }

  /** Whichever image already stands at `loop`'s own start frame, from the lookup `imageAt` makes, or
   *  the track's own loop's entry when nothing is looping. What `setActiveLoop` and `changeLoopAt`
   *  arm a loop with in place of a fresh capture.
   *
   *  An image found in a crossing slot is copied into `loopEntry` and that is returned: a later
   *  crossing recycles the slot, and a running loop must keep the image it re-enters from. One
   *  already in `loopEntry` — a running loop grown or shrunk keeps its start — is used as it is. */
  private entryImageFor(loop: ActiveLoop): PositionAnchor | null {
    if (loop === null) return this.trackLoopEntry;
    const image = this.imageAt(loop.startFrame);
    const slot = this.crossing.imageAt(loop.startFrame);
    if (image === null || slot === null || image !== slot) return image;
    copyImageBuffer(slot, this.loopEntry);
    this.markLoopEntryFilled();
    return this.loopEntry;
  }

  /** The one lookup for an image held at `frame`: the loop-entry buffer, the prepared images, the
   *  cache, then the crossing slots. */
  private imageAt(frame: number): PositionAnchor | null {
    if (this.loopEntryFilled && this.loopEntry.frame === frame) return this.loopEntry;
    const held = this.prepared.get(frame) ?? this.loopEntries.get(frame);
    return held?.anchor ?? this.crossing.imageAt(frame);
  }

  /** Whether the tick that reaches `loop`'s start will save its entry image: live play with the
   *  start still ahead of the playhead. Varispeed and a handback save nothing at a crossing, and a
   *  start at or behind the playhead is not crossed again. */
  private crossingArms(loop: Exclude<ActiveLoop, null>): boolean {
    return (
      this.transport === 'playing' &&
      !this.varispeedActive &&
      loop.startFrame > this.session.framesRendered
    );
  }

  /** Files `entry` under the frame it was taken at, evicting the oldest once the cache is full.
   *  Re-inserted rather than overwritten in place, so a loop being armed again counts as the newest
   *  and a set of loops played against each other keeps every one of their images. */
  private rememberEntryImage(entry: HeldImage): void {
    const frame = entry.anchor.frame;
    this.loopEntries.delete(frame);
    this.loopEntries.set(frame, entry);
    if (this.loopEntries.size > LOOP_ENTRY_CACHE_SIZE) {
      const oldest = this.loopEntries.keys().next();
      if (!oldest.done) this.loopEntries.delete(oldest.value);
    }
  }

  /** Drops every cached entry image, and the prepared ones with them, along with whatever the
   *  tracker presently holds — the same call whether an image came from the track's own loop or a
   *  marker's, since all of them describe a machine a subtune re-init or a fresh detection has just
   *  invalidated. The declared frames are the caller's to keep or clear. */
  private dropEntryImages(): void {
    this.trackLoopEntry = null;
    this.loopEntries.clear();
    // Whatever is in flight is about to come back describing the replaced machine and be dropped by
    // `captureEntryImage`'s own guard, so it must not stand in the way of the recapture that
    // follows.
    this.capturesInFlight.clear();
    this.activeLoop.setEntryImage(null);
    this.activeLoop.setQueuedImage(null);
    this.dropLiveImages();
    this.dropPreparedImages();
  }

  /** Lets go of the images saved from the live machine: the crossing slots and `loopEntry`. The
   *  declared lines stay, so the next crossings fill the slots again. */
  private dropLiveImages(): void {
    this.crossing.clearImages();
    this.loopEntryFilled = false;
  }

  /** Drops every prepared image and the builds still owed, and strands the one in flight: its answer
   *  fails the generation check when it arrives, and a new build need not wait for it. */
  private dropPreparedImages(): void {
    this.prepared.clear();
    this.buildQueue.clear();
    this.activeBuild = null;
    this.preparedGeneration++;
  }

  /** Starts the lowest-framed owed build unless one is already running. Reached only from promise
   *  callbacks and the discrete calls that change what is owed — never from a tick. */
  private scheduleBuilds(): void {
    if (this.activeBuild !== null) return;
    const file = this.session.file;
    if (file === null) return;

    let next: number | null = null;
    for (const frame of this.buildQueue) {
      if (next === null || frame < next) next = frame;
    }
    if (next === null) return;

    const build: PreparedBuild = {
      frame: next,
      generation: this.preparedGeneration,
      file,
      subtune: this.session.currentSubtune,
    };
    this.activeBuild = build;
    void this.runBuild(build);
  }

  /**
   * Replays one declared frame unmuted, continuing from the nearest earlier chainable image so a set
   * costs about one pass to its deepest frame, and lands the answer if it still describes what is
   * declared. Builds one frame and then starts the next.
   *
   * A failed replay is logged by the session and drops the frame from the queue without a retry:
   * the next declaration that names it asks again.
   */
  private async runBuild(build: PreparedBuild): Promise<void> {
    const start = this.chainStartFor(build.frame);
    const result = await this.session.replayImage(frames(build.frame), {
      mutes: NO_VOICES_MUTED,
      ...(start === null ? {} : { start }),
      ...(this.prepareRunner === undefined ? {} : { runner: this.prepareRunner }),
    });
    if (this.activeBuild === build) this.activeBuild = null;

    const current =
      this.preparedGeneration === build.generation &&
      this.session.file === build.file &&
      this.session.currentSubtune === build.subtune &&
      this.declared.has(build.frame);
    if (current) {
      this.buildQueue.delete(build.frame);
      if (result !== null) {
        this.prepared.set(build.frame, { anchor: result, chainable: true, mutedAtCapture: false });
        if (this.activeLoop.get()?.startFrame === build.frame) {
          this.activeLoop.setEntryImage(result);
        }
        if (this.queuedJump?.startFrame === build.frame) {
          this.activeLoop.setQueuedImage(result);
        }
        this.markDirty();
      }
    }
    this.scheduleBuilds();
  }

  /** The chainable prepared image closest to `target` without passing it, or null to build from
   *  init. */
  private chainStartFor(target: number): PositionAnchor | null {
    let nearest: PositionAnchor | null = null;
    for (const held of this.prepared.values()) {
      const frame = held.anchor.frame;
      if (held.chainable && frame <= target && (nearest === null || frame > nearest.frame)) {
        nearest = held.anchor;
      }
    }
    return nearest;
  }

  /** Whether any voice is silenced right now, by a latched mute or a held button — the same
   *  `effectiveMutes` every replay is seeded with. */
  private anyVoiceMuted(): boolean {
    return this.effectiveMutes().some((muted) => muted);
  }

  private fail(reason: string): void {
    this.clock.stop();
    this.error = reason;
    this.transport = 'error';
    this.endVarispeed();
    this.markDirty();
    this.log?.error(`SID player: ${reason}`);
  }

  private resetCounters(): void {
    this.session.resetPosition();
    this.gateOffOwed = false;
    this.scheduledFrames = 0;
    this.lateFrames = 0;
    this.sumLagMs = 0;
    this.worstLagMs = 0;
    this.reorderedFrames = 0;
    this.clampedFrames = 0;
    this.lastDueAtMs = null;
    this.lastCyclesUsed = cycles(0);
    this.sink.reset();
  }

  /**
   * Moves the clock the instant the tempo does, so the pitch tracks the hand, and re-times whatever
   * the sink still holds at the old spacing.
   */
  private applyIntervalChange(): void {
    if (this.transport === 'playing' || this.varispeedActive) {
      const intervalUs = this.effectiveIntervalUs();
      this.clock.setIntervalUs(intervalUs);
      this.runningIntervalUs = intervalUs;
      this.sink.retime(intervalUs);
    }
    // Nothing is pacing anything otherwise — `play()` reads the interval fresh when it starts the
    // clock — but the rate a consumer reads has still moved.
    this.markDirty();
  }

  /**
   * The real inter-frame time. Multispeed is a tick rate, never a batch: `runFrame` plays the
   * routine once, so a 2x tune ticks twice per video frame at half the interval.
   */
  private effectiveIntervalUs(): Microseconds {
    return microseconds(
      playCallIntervalUsAt(this.nominalIntervalUs, this.callsPerFrameInForce()) /
        this.tempoMultiplier,
    );
  }

  /** The mirror's rate in the timing mode in force: a number, so the frame path reads the rate
   *  without building the `PlayRate` that `playRate()` does for what is off the tick. */
  private callsPerFrameInForce(): number {
    return this.timingMode === 'exact' ? this.machineExactRate : this.machineRoundedRate;
  }

  /** The interval a consumer reads: what the clock is running while playing or in varispeed, and
   *  the rate the next `play()` would start at otherwise. */
  private reportedIntervalUs(): Microseconds {
    if (this.session.file === null) return microseconds(0);
    return (this.transport === 'playing' || this.varispeedActive) &&
      !Number.isNaN(this.runningIntervalUs)
      ? this.runningIntervalUs
      : this.effectiveIntervalUs();
  }

  /** The rate in force for every duration in the player — the seek reach, the ceiling and the clock
   *  interval all read this rather than choosing between the two rates themselves. */
  private playRate(): PlayRate {
    return {
      callsPerFrame: this.callsPerFrameInForce(),
      exactCallsPerFrame: this.machineExactRate,
      roundedCallsPerFrame: this.machineRoundedRate,
      mode: this.timingMode,
    };
  }

  /** Copies `machine`'s two rates into the mirror — 1 and 1 with no machine — and says whether
   *  either moved. Two number compares, and nothing built. */
  private mirrorMachineRates(machine: C64Machine | null): boolean {
    if (machine === null) {
      this.machineRates[0] = 1;
      this.machineRates[1] = 1;
    } else {
      machine.readRatesInto(this.machineRates);
    }
    const exact = this.machineRates[0];
    const rounded = this.machineRates[1];
    if (exact === this.machineExactRate && rounded === this.machineRoundedRate) return false;
    this.machineExactRate = exact;
    this.machineRoundedRate = rounded;
    return true;
  }

  /**
   * Brings the mirror up to the machine's rate, and the running clock with it. The tune changes its
   * own rate when it writes the timer, and an image restored onto the machine carries the rate it was
   * taken at, so this runs after every tick and after every restore.
   *
   * It re-times the clock only. The frames the sink already holds were played at the rate they had,
   * so `sink.retime` stays with a tempo command (`applyIntervalChange`). It builds no snapshot
   * either: `PlayerSnapshot`'s published rate catches up at the next notification for any other
   * reason, a lag that is deliberate, and `getStats().rate` reads the mirror as it stands.
   */
  private followPlayRate(): void {
    if (!this.mirrorMachineRates(this.session.machine)) return;
    // Stopped, paused and ended read the interval fresh when the clock next starts.
    if (this.transport === 'playing' || this.varispeedActive) {
      const intervalUs = this.effectiveIntervalUs();
      this.clock.setIntervalUs(intervalUs);
      this.runningIntervalUs = intervalUs;
    }
  }

  /** Derived from the tune's own rate, never the tempo multiplier — riding the tempo must not make
   *  the ring's spacing breathe. Runs on every tick, through the ring's spacing check, so it reads the
   *  rate as a number. */
  private seekReachFrames(): Frames {
    return frames(
      Math.round(
        (SEEK_REACH_MS * MICROSECONDS_PER_MILLISECOND) /
          playCallIntervalUsAt(this.nominalIntervalUs, this.callsPerFrameInForce()),
      ),
    );
  }

  /** What the chip actually does: latched XOR held. */
  private effectiveMutes(): readonly boolean[] {
    return this.mutedVoices.map((latched, voice) => latched !== this.heldVoices[voice]);
  }

  private applyEffectiveMute(voice: number): void {
    this.session.frame?.setVoiceMuted(voice, this.effectiveMutes()[voice]);
    this.markDirty();
  }

  /** Re-applies the correction and the three pitches to whichever register shadow is current. A
   *  fresh one starts at home, so without this a load would emit its first frames at the source
   *  machine's pitch. Runs after `tuneClockHz` is read from the new tune's header. */
  private applyPitch(): void {
    const frame = this.session.frame;
    if (frame === null) return;
    if (this.targetClockHz !== null) {
      frame.setTargetClock(this.tuneClockHz, this.targetClockHz);
    }
    for (let voice = 0; voice < VOICE_COUNT; voice++) {
      frame.setVoicePitch(voice, this.voicePitch[voice]);
    }
  }

  private markDirty(): void {
    this.store.markDirty(() => this.buildSnapshot());
  }

  private buildSnapshot(): PlayerSnapshot {
    const rate = this.playRate();
    const trackEndFrame = this.track.trackEndFrame();
    this.publishedLoop = this.activeLoop.get();
    this.publishedChange = this.activeLoop.pendingChange();
    this.publishedVarispeed = this.varispeedActive;
    return {
      transport: this.transport,
      tune:
        this.session.file === null
          ? null
          : {
              subtune: this.session.currentSubtune,
              subtuneCount: this.session.subtuneCount,
              lengthFrames: trackEndFrame,
              preparedFrames: Array.from(this.prepared.keys())
                .sort((a, b) => a - b)
                .map((frame) => frames(frame)),
              queuedJump: this.queuedJump,
              loopChange: this.activeLoop.pendingChange(),
              handOffs: this.handOffs,
              recordedFrames: this.recordedFrames(),
              shadowRunning: this.shadow.isRunning(),
            },
      tempo: {
        multiplier: this.tempoMultiplier,
        effectiveIntervalUs: this.reportedIntervalUs(),
        nominalIntervalUs: this.nominalIntervalUs,
        callsPerFrame: rate.roundedCallsPerFrame,
        rate,
        timingMode: this.timingMode,
        varispeed: this.varispeedActive,
      },
      loop: this.activeLoop.get(),
      voices: this.mutedVoices.map((muted, voice) => ({
        muted,
        held: this.heldVoices[voice],
      })),
      basis: {
        positionBasisFrames: this.session.positionBasisFrames,
        ceilingFrames: this.session.ceilingFrames,
        trackEndFrame,
      },
      repeatTrack: this.track.repeatEnabled(),
      error: this.error,
    };
  }
}

/** Whether two queued-jump records say the same, which two records built from one `queueJump` call
 *  and its twin on a restored state do without being the same object. */
function sameQueuedJump(a: QueuedJump | null, b: QueuedJump | null): boolean {
  if (a === b) return true;
  return (
    a !== null &&
    b !== null &&
    a.startFrame === b.startFrame &&
    a.endFrame === b.endFrame &&
    a.varispeedStart === b.varispeedStart &&
    a.lapPhase === b.lapPhase
  );
}

/** `name`, or `name` of voice `n` — enough to tell a refused hold's field apart in a warning. */
function describeField(field: SidField): string {
  return 'voice' in field ? `${field.name} of voice ${field.voice}` : field.name;
}

/**
 * A copy of `frame` with every voice control register's byte forced to 0.
 *
 * Addressed by register number rather than by position: a frame carries the tune's own writes in the
 * order it made them and the forced ones around them, so nothing guarantees where — or whether — a
 * given register sits. Getting this wrong costs a voice its release window, which is audible and
 * invisible to a check on frame length.
 */
function withVoiceGatesOff(frame: SidFrame): SidFrame {
  const values = frame.values.slice();
  for (let index = 0; index < frame.count; index++) {
    if (VOICE_CONTROL_REGISTERS.includes(frame.registers[index])) {
      values[index] = 0;
    }
  }
  return {
    count: frame.count,
    registers: frame.registers,
    values,
    offsetsUs: frame.offsetsUs,
  };
}
