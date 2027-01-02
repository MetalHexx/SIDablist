import type { Frames, Microseconds } from '../units.js';
import type { SidFile } from '../sid/sid-file.model.js';
import type { ReplayResult } from '../replay/replay-to-frame.js';
import type { DetectedLoopFrames } from '../timeline/track-structure.js';
import type { TimingMode } from '../clock/play-rate.js';
import type {
  RegisterFrameState,
  ScaledRegisterGroup,
  SidFilterMode,
} from '../registers/register-frame.js';
import type { RegisterRecord } from '../registers/register-record.js';
import type { SidField } from '../registers/sid-fields.js';
import type { ActiveLoop } from '../timeline/active-loop.js';
import type { CrossingLines, CrossingReserve } from '../timeline/crossing-captures.js';
import type { ShadowCount } from '../timeline/shadow-position.js';
import type { DeliveryBatch } from './delivery-history.js';
import type { JumpSettings, PlayerSnapshot, PlayerStats, QueuedJump } from './snapshot.js';

/** Called once a tick while in varispeed, before the tick moves the position. `position` is the
 *  playhead in play calls, fractional; `intervalUs` is this tick's interval. Returns the signed
 *  rate for this tick, in play calls to advance: 1 is normal speed at the current tempo, 0 holds,
 *  negative plays backward. A non-finite return reads as 0. Must not allocate or issue a player
 *  command; pure reads (`getSnapshot`, `getPosition`) are allowed. */
export type VarispeedRateSource = (position: number, intervalUs: number) => number;

/**
 * Everything that decides a player's next frames, held in storage made once by
 * `SidPlayer.createSavedState`. Opaque: a host makes one, fills it with `saveState` and hands it
 * back to `restoreState`, and reads nothing out of it.
 */
export interface SavedPlayerState {
  readonly __savedPlayerState: unique symbol;
}

/**
 * A tune whose init has already run elsewhere, such as `replayToFrame` to frame 0 on a worker, for
 * `SidPlayer.loadTune`. The images are used as handed: one of another file or subtune, or taken
 * with a voice muted, plays wrong with no error.
 */
export interface TuneStart {
  /** From 1; loaded in place of the file's start subtune. */
  readonly subtune: number;
  /** At frame 0: this file and subtune after init, no voice muted. */
  readonly image: ReplayResult;
  /** Images of this file and subtune the host has at other frames, no voice muted. One at the track
   *  loop's start, or a running loop's, saves the replay that would build it. */
  readonly held?: readonly ReplayResult[];
}

/**
 * The shape a consumer sees, decided once and in isolation from the coordinator that populates it
 * (`createSidPlayer`). Every operation a consumer needs has a route: through here, to the
 * application, or to the sink — nothing is dropped silently.
 *
 * The rule that shapes the read side: things a person did notify you; things time did, you go and
 * look at. A performer's action — loading a tune, muting a voice, changing the filter — is a
 * discrete event and rides `subscribe`. The playhead advancing is not something a person caused;
 * it happens fifty times a second whether anyone is watching, so `getPosition()` and `getStats()`
 * are plain reads with no notification, pulled by the consumer on its own schedule.
 */
export interface SidPlayer {
  /** Notifies on discrete state change only. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** Referentially stable: identity changes only when the state does. */
  getSnapshot(): PlayerSnapshot;
  /** Not notified — pulled by the consumer on its own schedule. */
  getPosition(): Frames;
  /** Not notified — drift, jitter, lag, late frames, cycle headroom, in-flight depth. */
  getStats(): PlayerStats;

  // Transport and timeline
  /** Loads `file` and initialises its start subtune on the calling thread. With `start`, that
   *  subtune's image is restored wherever its init would run (this load, a play from `stopped`, a
   *  `stop`), so this thread never runs it; another subtune still runs its own init. The next load
   *  drops `start`. */
  loadTune(file: SidFile, start?: TuneStart): void;
  play(): Promise<void>;
  pause(): void;
  stop(): void;
  /** Moves the playhead to `frame`. A target on a held image lands at once; anything else replays
   *  off this thread and resolves once that request has settled — landed, failed or superseded.
   *  With `settings`, they are applied as the jump lands: at once for a frame restored from a held
   *  image, when the replay lands otherwise, and never for a jump that is superseded or discarded
   *  first. In varispeed it moves the varispeed position at once, clamped to the record, with no
   *  replay; settings apply at once. */
  seek(frame: Frames, settings?: JumpSettings): Promise<void>;
  /** Puts `image` (this file and subtune) on the machine and leaves the player `paused` at its
   *  frame, sending nothing: a seek that needs no replay. Restarts the delivery history and drops a
   *  jump still in flight. False, changing nothing, while playing, in varispeed or with no tune. */
  placeAt(image: ReplayResult): boolean;
  /**
   * Moves on by `count` frames as live play would, sending none: laps, a queued hand-off and the
   * track's end are taken as a tick takes them, and the gate-off a lap owes uses up one of the
   * `count`. The shadow counts clock ticks, so it stays put. Every register is dirty afterwards.
   * With `release` and the transport `playing`, a gate-off is owed ahead of that resync, as after a
   * jump. A `stopped` player that moved reads `paused`, so `play()` carries on from there.
   *
   * Runs on the calling thread at the tune's own cost (about 0.04 ms a frame for most tunes, up to
   * 1.5 ms), so bound `count` with `lastCallCycles`. Allocates nothing a tick does not.
   *
   * Returns the frames run: fewer when the track ended or the play routine failed, and 0 with no
   * tune, a transport of `ended` or `error`, or a host's rate source driving varispeed.
   */
  runSilently(count: number, options?: { readonly release?: boolean }): number;
  selectSubtune(song: number): void;
  /** Selects the next subtune, clamped to the tune's range. A no-op at the last subtune. */
  nextSubtune(): void;
  /** Selects the previous subtune, clamped to the tune's range. A no-op at the first subtune. */
  previousSubtune(): void;
  /** Replaces the running loop; null clears it. A loop carrying `varispeedStart` also holds
   *  varispeed inside it — see `ActiveLoop`. A length that is not a whole number of frames laps in
   *  alternating whole-frame lengths from lap 0 at its `lapPhase`; setting the loop already running
   *  again, with the same start, end and lap phase, keeps the lap in progress. Ignored, with a
   *  warning, for such a length under `MIN_FRACTIONAL_LOOP_FRAMES` or a lap phase that is not a
   *  finite number. */
  setActiveLoop(loop: ActiveLoop): void;
  /** From the lap that ends at `frame`, run `loop` instead: the running loop wraps at `frame` as it
   *  would at an end there (the wrap lead applies), re-entering `loop`'s start, and `loop` runs from
   *  then on, from lap 0 at its `lapPhase`. Replaces any change already named; `setActiveLoop` and a
   *  stop drop it. A queued jump is kept, unlike with `setActiveLoop`: it lands at that wrap in the
   *  change's place and drops the change. A running loop whose length is not whole and a `frame`
   *  past the end of its lap in progress change at that lap's end instead. Returns false, changing
   *  nothing, when no loop is running, no image is held for `loop`'s start, or `loop` is one
   *  `setActiveLoop` would ignore. Published as `getSnapshot().tune.loopChange` while pending. */
  changeLoopAt(frame: Frames, loop: Exclude<ActiveLoop, null>): boolean;
  /** The reduced phase of the running loop's lap in progress — which of a loop's alternating lap
   *  lengths it is in (see `ActiveLoop`) — or null with no loop running. Pulled, never notified: it
   *  moves every lap. */
  getLapPhase(): number | null;
  /** Replaces the set of lines saved at. [] withdraws them all and frees the crossing slots' images.
   *  It never touches the loop-entry buffer, so a running loop's start survives a re-declare.
   *  Allocates the image buffers here, never on a tick. A stop, a `loadTune` and a subtune change
   *  drop the images held, and the lines stay declared. A `reserve` makes the pool at least that
   *  shape (sets and room), so lines declared within it later allocate nothing and leave every
   *  state made for the pool good: a host that re-declares while it keeps restore points reserves
   *  the most it will declare. */
  setCrossingCaptures(lines: readonly CrossingLines[], reserve?: CrossingReserve): void;
  /** True when the player holds an entry image for `frame`: prepared, cached, or saved at a
   *  crossing. Not notified — pulled on the consumer's own schedule. */
  holdsImageAt(frame: Frames): boolean;
  /**
   * Declares the frames the host wants to jump to instantly — loop starts and cue points alike —
   * replacing the previous set; an empty list withdraws all. Each declared frame gets its own
   * snapshot, built off the main thread without moving the playhead; readiness is published in
   * `getSnapshot().tune.preparedFrames`. Cleared by `loadTune` and by a subtune change, so the host
   * declares again after either.
   */
  setJumpTargets(frames: readonly Frames[]): void;
  /** Queues `target` to land at the end of the running loop's current lap, replacing any queued
   *  jump; null cancels. It lands at the first wrap at which its start frame's snapshot is ready —
   *  until then laps continue — and is dropped by `setActiveLoop`, `stop`, `loadTune` and a subtune
   *  change. Ignored, with a warning, when no loop is running: jump now with `setActiveLoop` and
   *  `seek` instead. `target.settings`, when given, are applied as the jump lands, never before,
   *  and are dropped with the queue. The start is rounded as a seek's is; the end is not. A queued
   *  loop whose length is not whole laps on from the running loop's clock (lap 0 starts at the
   *  phase the outgoing lap ended on, so hand-offs never add up drift); landing in place of a
   *  change `changeLoopAt` named, it starts at that change's `lapPhase`; handed off from the
   *  track's own loop, it starts at `target.lapPhase`. Ignored, with a warning, for a loop
   *  `setActiveLoop` would ignore. */
  queueJump(target: (QueuedJump & { readonly settings?: JumpSettings }) | null): void;
  /**
   * Snapshots the live position into the entry-image cache, a memory copy with no replay, and
   * returns the frame it captured (the same frame `getPosition()` reports), or null with nothing
   * loaded. When that frame is declared, it is ready at once. In varispeed it returns the frame and
   * caches nothing, since the live machine is not at the position.
   */
  capturePosition(): Frames | null;
  /** What detection found about this tune: its loop, its end, its measured length. The
   *  application supplies it; core turns it into the position basis and the end behaviour. */
  setTrackStructure(loop: DetectedLoopFrames | null): void;
  setRepeatTrack(enabled: boolean): void;

  // Varispeed
  /** The record of the tune and subtune loaded now, or null to withdraw it. Dropped by `loadTune`
   *  and by a subtune change that changes the subtune. Refused, with a warning, while in varispeed
   *  or when its shape is unusable. Notifies. */
  setRegisterRecord(record: RegisterRecord | null): void;
  /** Enters varispeed at the current position, or swaps the source when already in it (cancelling
   *  a handback in progress). False, with no effect, when nothing is loaded, the transport is
   *  `error`, there is no record, or the position lies past the record. Notifies. */
  enterVarispeed(source: VarispeedRateSource): boolean;
  /** Leaves varispeed. Playing: hands back to live playback with no seam. Otherwise: the player is
   *  left paused at the position. A no-op outside varispeed. Notifies. */
  leaveVarispeed(): void;
  /** Lands the playhead on `at`: the voices released and struck again, as a jump lands, playing from the
   *  register record while the machine is rebuilt ahead, then handing back to the machine. A bare frame
   *  (`getPosition()`'s unit) lands with no gate-off pending; a `ShadowCount` lands with its phase
   *  (`held`), and with its `lapPhase`, when it carries one, as the running loop's lap in progress — the
   *  loop running at the landing: a loop set after it starts from its own lap phase. Works from live play
   *  and from inside varispeed (it drops any rate source). `settings` are applied at the landing. Returns
   *  false, changing nothing, when no record is held, the frame lies past it, the transport is not
   *  playing, or the frame or lap phase is not a finite number. Notifies. */
  land(at: Frames | ShadowCount, settings?: JumpSettings): boolean;

  // The shadow position
  /** Starts (or re-bases) the shadow: a count that advances one frame per tick while the transport is
   *  playing and is unmoved by jumps, loops, landings and varispeed. It laps `loop` when one is given,
   *  otherwise wraps where the track wraps; a loop whose length is not whole is lapped in alternating
   *  lengths, as the player laps it. It counts from `from` — in the lap `from.lapPhase` names, else the
   *  loop's lap 0 — or from the player's own position and phase when `from` is omitted, in the lap the
   *  player is in when `loop` has the running loop's start and end. False with no tune, and, with a
   *  warning, for a frame or lap phase that is not a number or a loop `setActiveLoop` would ignore.
   *  Notifies. */
  startShadow(loop: ActiveLoop, from?: ShadowCount): boolean;
  /** Stops the shadow. A load, a subtune change and a stop stop it too. Notifies. */
  stopShadow(): void;
  /** The frame the shadow counts now, or null when it is stopped. For painting: a pulled read that never
   *  notifies. */
  getShadowPosition(): Frames | null;
  /** The shadow's exact count, frame and phase — and the lap's `lapPhase` on a loop whose length is
   *  not whole — or null when it is stopped. For re-basing and `countAfter`. */
  getShadowCount(): ShadowCount | null;
  /** Ticks counted since the shadow last started or re-based, or null when it is stopped. */
  getShadowTicks(): number | null;
  /** Lands the playhead on the shadow's count, frame and phase, as `land` does. When the live player
   *  already reads that count and phase, it sends nothing, applies no `settings` and returns true — and
   *  still takes the count's `lapPhase` as the running loop's lap in progress, when it carries one. False,
   *  changing nothing, where `land` would be, or with the shadow stopped. The shadow keeps running: the
   *  host stops it. */
  landOnShadow(settings?: JumpSettings): boolean;

  // Restore points
  /**
   * Space for one saved state, sized for the tune loaded now and the crossing lines declared now.
   * Allocates (about 68 KB for the machine, 68 KB for the loop-entry image, and the same again for
   * every image the crossing pool can hold): call it off the tick, after `loadTune` and
   * `setCrossingCaptures`. A state is for the load it was saved from and can be saved into again
   * for as long as the crossing lines it was made for stay declared.
   */
  createSavedState(): SavedPlayerState;
  /**
   * Copies everything that decides the next frames into `into`: the machine and the register
   * frame's whole output stage, the position, tempo, mutes, output settings, field holds and
   * offsets, the running loop with its queued jump, pending change and entry images, the track
   * structure, the crossing pool, the shadow and the hand (varispeed, handback and the gate-off
   * owed). Not what only reports (stats, the delivery history, snapshots), what the host owns (its
   * clock, sink, rate source's own state and the transport) or what the tune alone determines (the
   * prepared images and the declared jump frames).
   *
   * Allocates nothing and costs about one machine image copy, so it is safe every frame. Call it
   * between ticks, never from a sink or a listener a tick reaches. Ignored, with a warning, with no
   * tune loaded, for a state this player did not make, or one made for other crossing lines.
   */
  saveState(into: SavedPlayerState): void;
  /**
   * Puts the player back exactly as it was at `saveState`: playing on gives the same frames, with
   * the same frame numbers and due times, as a player that never left. Synchronous, allocating
   * nothing outside a handback still waiting on its image, and calling no listener from inside:
   * listeners are told after it, and only when something a snapshot publishes differs.
   *
   * It owes the stream no gate-off and queues no resync, since a rewound player sends what the
   * undisturbed one would have. It keeps the transport, so a host rewinding while playing keeps
   * playing; re-times the clock when the restored rate or tempo differs, and the sink only when the
   * tempo does; resets the anchor ring to its seed; and drops a jump still being replayed.
   *
   * Ignored, with a warning and no change, for a state from another file, subtune or load, one made
   * for other crossing lines, one this player did not make, one taken in varispeed while the player
   * is not playing (nothing can start the clock from here), and any state into a `stopped` or
   * `ended` player: it keeps the transport, and `play()` from there begins again at frame 0, not at
   * the restored position.
   */
  restoreState(from: SavedPlayerState): void;

  /** 6502 cycles the last play call took, live or silent; 0 before the loaded tune's first.
   *  Pulled, never notified, and allocates nothing. */
  readonly lastCallCycles: number;

  // Rate
  setTempo(multiplier: number): void;
  setNominalIntervalUs(us: Microseconds): void;
  setTimingMode(mode: TimingMode): void;

  // Register state the performer drives
  /** Marks every register dirty, so the next frame carries all of them. A saved state holds the
   *  mark. */
  resendRegisters(): void;
  setVoiceMuted(voice: number, muted: boolean): void;
  setVoiceHeld(voice: number, held: boolean): void;
  clearVoiceMutes(): void;
  setOutputGain(gain: number): void;
  setFilterMode(mode: SidFilterMode | null): void;
  setRegisterScale(group: ScaledRegisterGroup, coefficient: number): void;
  /** Holds a chip field at `value` (raw, at the field's width) blended by `amount` 0…1 (default 1),
   *  and carries it into every tune loaded after — see `RegisterFrame.holdField`. */
  holdField(field: SidField, value: number, amount?: number): void;
  /** Hands the field back to the tune. The player never releases a hold on its own, except on
   *  dispose. */
  releaseField(field: SidField): void;
  /** Adds `amount` (signed, the field's raw units) to a numeric field on the way out, after any
   *  multiplier and before any hold, and carries it into every tune loaded after — see
   *  `RegisterFrame.setFieldOffset`. An amount of 0 is the same as `clearFieldOffset`. */
  setFieldOffset(field: SidField, amount: number): void;
  /** Hands the field back. The player never clears an offset on its own, except on dispose. */
  clearFieldOffset(field: SidField): void;
  /**
   * Whether the offset, hold, multiplier and pitch calls above arm the one restoring write when
   * they bring a field home or release a hold — see `RegisterFrame.setRestoringWrites`. On by
   * default; a host turns it off around the calls that put a change in as if it had landed on a
   * frame already sent, and back on after. Not saved state.
   */
  setRestoringWrites(armed: boolean): void;
  /**
   * Asks for the register frame's state, taken just before each frame the output stage shapes, in
   * `target` (made by `createRegisterFrame().createState()`): the frame's writes in order, the
   * shadow, and the stage that was about to shape them, which is everything a host needs to shape
   * the same frame again under another stage. Null stops it. A tick that sends a frame the stage
   * does not shape (a gate-off) leaves `target` as it was; `frameInputsTaken()` says which. Copies
   * into `target` and allocates nothing; the host owns `target` and reads it between ticks.
   */
  keepFrameInputs(target: RegisterFrameState | null): void;
  /** Whether the latest tick copied the frame's state into the `keepFrameInputs` target. */
  frameInputsTaken(): boolean;
  /** Not notified — pulled on the consumer's own schedule, like `getPosition()`. Fills two
   *  caller-owned buffers (≥ SID_REGISTER_COUNT) with the registers as written and as sent;
   *  zeros when nothing is loaded. Allocates nothing. */
  readRegisters(written: Uint8Array, sent: Uint8Array): void;
  /** Keeps the last `capacity` deliveries for the host to drain, so a host that samples slower than
   *  the engine builds frames still sees each one; 0 turns it off and drops what is kept. Carried
   *  into every tune loaded after, like holds and offsets. A non-finite, negative or over-4096
   *  capacity is ignored with a warning. A capacity already in force changes nothing; any other
   *  starts a fresh history, seeded from the registers the live tune last sent when one is loaded.
   *  Allocates here, once. */
  keepDeliveries(capacity: number): void;
  /** Not notified — pulled on the consumer's own schedule. Moves everything delivered since the last
   *  drain into `into`, oldest first, with `dropped` and `restarted` as `DeliveryBatch` defines
   *  them. Allocates nothing. With nothing kept, leaves `into.count` 0. */
  drainDeliveries(into: DeliveryBatch): void;
  /** The φ2 of the machine on the far end, in Hz (`PAL_PHI2_HZ` or `NTSC_PHI2_HZ` for a C64), or
   *  null for a machine nobody knows, which plays the tune's bytes uncorrected. Held across loads.
   *  The clock each tune was written for is read from its header as it loads (NTSC only when the
   *  header says so, PAL otherwise, the same rule its tempo follows), so the far end sounds the pitch
   *  the tune was written at. Session-lifetime, not a performance control, and the application's to
   *  supply, since core cannot know the far end. A non-finite or non-positive clock is ignored with
   *  a warning. */
  setTargetClock(targetHz: number | null): void;
  /** Live, per voice, user-driven. Composes with the clock ratio and never disturbs it. */
  setVoicePitch(voice: number, coefficient: number): void;

  dispose(): void;
}
