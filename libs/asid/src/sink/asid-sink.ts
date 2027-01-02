import type {
  SidSink,
  SinkCapabilities,
  FarEndConsumption,
  SidFrame,
  Frames,
  SidModel,
  TimeSource,
  EngineLog,
} from '@sidablist/core';
import type { Microseconds, Milliseconds } from '@sidablist/core';
import { milliseconds, MICROSECONDS_PER_SECOND } from '@sidablist/core';
import {
  buildDisplayCharsPacket,
  buildSidDataPacket,
  buildSidTypePacket,
  buildStartPacket,
  buildStopPacket,
  SID_DATA_PACKET_MAX_LENGTH,
  SID_DATA_PACKET_MIN_LENGTH,
  writeSidDataPacket,
} from '../wire/encoder.js';
import type { DeliveryStats } from './delivery-stats.js';
import type { MidiOutputPort } from './midi-output-port.js';

/**
 * `AsidSink` is core's `SidSink` plus the protocol-specific members core has no concept of: a far
 * end with a screen, and a live schedule-ahead window whose meaning is this sink's to define.
 */
export interface AsidSink extends SidSink {
  /** Sends text to the cartridge's display. ASID-specific: core's sink contract has no notion of a
   *  far end with a screen. Keeps the ownership line true — without it the application would have
   *  to import the display-chars encoder directly, and "the application never sees a SysEx byte"
   *  would be false. */
  showText(text: string): void;
  /** The live schedule-ahead control. The application sets it, this sink implements it, and
   *  another sink may ignore it or mean something different by it — which is why it lives here and
   *  not on core's contract. Reads back, clamped, via `capabilities.scheduleAheadMs`. */
  setScheduleAhead(ms: Milliseconds): void;
  /** The delivery counters this sink owns: packets sent, bytes sent, cancel support, last cancel
   *  latency and in-flight depth. Core's `SidSink` contract has no notion of them, so they are
   *  reachable only through this wider interface. */
  readonly stats: DeliveryStats;
}

/**
 * The `scheduleAheadMs` ceiling enforced whenever the selected MIDI port cannot cancel a pending
 * send — two PAL frames. Ear-derived: settled by listening on real hardware, not a value a test can
 * re-derive. Stale-tempo frames a tempo change can no longer catch still play out, so the window
 * they can be stale for has to stay short enough to be inaudible. A port that *can* cancel has no
 * need of this — `retime()` re-times whatever is still outstanding instead of merely bounding it.
 *
 * Enforced live, at every send, via `effectiveScheduleAheadMs()` — not only at the moment
 * `setScheduleAhead()` runs — because `supportsCancel` is something the injected `MidiOutputPort`
 * can flip on its own (a port swap, a same-device reconnect) with no call back into this sink.
 */
export const UNCANCELLABLE_SCHEDULE_AHEAD_CEILING_MS: Milliseconds = milliseconds(40);

/** ASID addresses a single chip on the wire today; a multi-chip cartridge is a future protocol
 *  extension this sink does not yet speak. */
const CHIP_INDEX = 0;

/** How far past the previous send an unscheduled one is stamped on a port that cannot cancel, so
 *  the port's ordering of two near-equal timestamps never decides which of them lands first. */
const UNSCHEDULED_SEND_SPACING_MS = 1;

/** The shortest frame interval the ring is first sized for, in ms. The engine plays at most 16 calls
 *  a frame, so a frame is never shorter than about 1.25 ms (PAL) or 1.04 ms (NTSC). The sink is not
 *  told a tune's own rate, so the ring is sized for that floor rather than for a typical tune. A
 *  tempo command that asks for a shorter interval still grows the ring through `retime()`. */
const DEFAULT_SHORTEST_FRAME_INTERVAL_MS = 1;
/** The fewest slots the ring ever has, whatever the schedule-ahead. */
const MIN_RING_SLOTS = 8;
/** The most slots the ring grows to. Sizing follows a schedule-ahead and a tempo the host chooses, so
 *  it needs a bound of its own; past it, the overflow rule applies. */
const MAX_RING_SLOTS = 256;

/** The `delivery` of a send no count includes. Below every real one, so `replaceFrom` always keeps it. */
const EARLIER_RUN = -1;

/** One packet already handed to the port with a future delivery time — pruned as its delivery time
 *  passes. What a tempo change can still catch: `retime()` cancels the port's queue and re-sends
 *  exactly these, at the new spacing, rather than losing whatever they were carrying. It is also what a
 *  holding sink can still give back: `replaceFrom()` cancels and re-sends the ones that stay.
 *
 *  Each slot owns its `buffer` until it is pruned, because `retime()` re-sends those very bytes.
 *  `views[n - SID_DATA_PACKET_MIN_LENGTH]` is `buffer.subarray(0, n)`: `MidiOutputPort.send` takes no
 *  length, and a `subarray` made per send would be garbage on the frame path, so every length a data
 *  packet can have gets its view when the slot is made. */
interface CommittedSlot {
  readonly buffer: Uint8Array;
  readonly views: readonly Uint8Array[];
  length: number;
  scheduledAtMs: number;
  /** Which `deliver` since the last `begin` or `reset` this send carried, from 0; `EARLIER_RUN` for a
   *  send still outstanding when `begin` restarted the counts. */
  delivery: number;
}

function createSlot(): CommittedSlot {
  const buffer = new Uint8Array(SID_DATA_PACKET_MAX_LENGTH);
  const views: Uint8Array[] = [];
  for (let length = SID_DATA_PACKET_MIN_LENGTH; length <= SID_DATA_PACKET_MAX_LENGTH; length++) {
    views.push(buffer.subarray(0, length));
  }
  return { buffer, views, length: 0, scheduledAtMs: 0, delivery: 0 };
}

class AsidSinkImpl implements AsidSink {
  private scheduleAheadMsValue: Milliseconds;
  private packetsSent = 0;
  private bytesSent = 0;
  private lastCancelLatencyMs = -1;
  /** The ring of committed sends: `slots[0..committedCount)` are live, oldest first, and the rest are
   *  free. Grown only off the tick (`setScheduleAhead`, `retime`), pruned in place on the tick. When
   *  a send finds it full, the oldest live slot is recycled for it — that send is no longer tracked, so
   *  a later `retime()` does not re-send it. Nothing allocates on the tick. */
  private readonly slots: CommittedSlot[] = [];
  private committedCount = 0;
  /** Whether the ring has recycled a live slot since `begin()` or `reset()`, so the host hears of it once. */
  private ringOverflowReported = false;
  /** Where an untracked send — one already due when it arrives — is packed. */
  private readonly stagingSlot = createSlot();
  private shortestFrameIntervalMs = DEFAULT_SHORTEST_FRAME_INTERVAL_MS;
  /** `deliver` calls since the last `begin` or `reset`, less those `replaceFrom` dropped. */
  private deliveredCount = 0;
  /** The most deliveries counted as passed since the last `begin` or `reset` while holding, so that the
   *  count never goes back when the port loses cancel support and then has it again. */
  private passedFloor = 0;
  /** The latest delivery time among the sends the full ring gave up. Until it has passed, the port may
   *  hold a send a cancel would withdraw and this sink could not send again. */
  private recycledUntilMs = 0;
  private readonly liveCapabilities: SinkCapabilities;
  /** The latest delivery time handed to the port. Unlike the committed ring it survives `reset()`
   *  and `end()`: a port that cannot cancel still delivers everything up to here, whatever this
   *  sink has stopped counting. See `sendUnscheduled`. */
  private lastStampedAtMs = 0;

  constructor(
    private readonly port: MidiOutputPort,
    private readonly time: TimeSource,
    private readonly log: EngineLog | undefined,
    scheduleAheadMs: Milliseconds,
    private readonly holdMs: Milliseconds,
  ) {
    this.scheduleAheadMsValue = scheduleAheadMs;
    this.growRing();
    // One object for the sink's life, read live through accessors: a fresh object per read would be
    // garbage for a caller that reads it on the tick.
    const scheduleAhead = () => this.effectiveScheduleAheadMs();
    this.liveCapabilities = {
      perWriteOffsets: false, // ASID has no per-write time offset on the wire
      get cancellation() {
        return port.supportsCancel; // can flip on a port swap or reconnect
      },
      get scheduleAheadMs() {
        return scheduleAhead(); // the clamped value, not the requested one
      },
      // One SID_DATA packet carries a whole frame's present/value slots in the firmware's fixed
      // slot order (`ASID_SLOT_TO_REGISTER`) — the far end applies them in that order regardless
      // of the order the writes arrived in, so cross-register arrival order never reaches the wire.
      preservesWriteOrder: false,
    };
  }

  get capabilities(): SinkCapabilities {
    return this.liveCapabilities;
  }

  get stats(): DeliveryStats {
    const cancelSupported = this.port.supportsCancel;
    return {
      packetsSent: this.packetsSent,
      bytesSent: this.bytesSent,
      cancelSupported,
      // Derived rather than read straight off the field: `lastCancelLatencyMs` is sticky across a
      // mid-session port swap, so a swap to a non-cancelling port must force this back to -1 rather
      // than surface a stale reading from the port it replaced.
      lastCancelLatencyMs: cancelSupported ? this.lastCancelLatencyMs : -1,
      inFlight: this.inFlightCount(this.time.now()),
    };
  }

  begin(tune: { readonly chipModel: SidModel }): void {
    // The header already told us the model; this sink forwards it as its own packet, immediately
    // before the start packet — the order the engine used pre-extraction.
    this.restartCounts();
    // Whatever an earlier run left in the port stays there, outside the new counts.
    for (let index = 0; index < this.committedCount; index++) {
      this.slots[index].delivery = EARLIER_RUN;
    }
    this.sendControl(buildSidTypePacket(CHIP_INDEX, tune.chipModel === 'mos8580'));
    this.sendControl(buildStartPacket());
  }

  end(): void {
    // Stopping supersedes anything still outstanding — nothing is coming to land it.
    this.committedCount = 0;
    this.sendControl(buildStopPacket());
  }

  /** `frameNumber` and `catchUpClamped` are core's to know for delivery-against-due-time
   *  measurement (P05-T05, at the `deliver()` call site). Scheduling has no use for either, but
   *  the interface requires them: `frameNumber` identifies what was consumed if read back from a
   *  port that can report it, and `catchUpClamped` flags a frame that was stalled and is reporting
   *  a due time later than truth. ASID is one-way, so we acknowledge them without using them. */
  deliver(
    frame: SidFrame,
    frameNumber: Frames,
    dueAtMs: Milliseconds,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    catchUpClamped: boolean,
  ): void {
    const nowMs = this.time.now();
    const scheduledAtMs = milliseconds(dueAtMs + this.effectiveScheduleAheadMs());
    this.pruneCommittedHostSends(nowMs);
    // A send whose delivery time has already passed, because the host stalled between the frame
    // falling due and reaching this sink, has been handed over for immediate release: there is
    // nothing left to cancel or re-time, so it is not tracked.
    const tracked = scheduledAtMs > nowMs;
    const slot = tracked ? this.acquireSlot() : this.stagingSlot;
    const length = writeSidDataPacket(frame, slot.buffer);
    slot.length = length;
    slot.scheduledAtMs = scheduledAtMs;
    slot.delivery = this.deliveredCount;
    this.port.send(slot.views[length - SID_DATA_PACKET_MIN_LENGTH], scheduledAtMs);
    if (tracked) {
      this.committedCount++;
    }
    if (scheduledAtMs > this.lastStampedAtMs) {
      this.lastStampedAtMs = scheduledAtMs;
    }
    this.packetsSent++;
    this.bytesSent += length;
    this.deliveredCount++;
  }

  /** Packs and sends unscheduled — the pause gate-off's contract, and why this never touches
   *  the committed ring. Ahead of anything scheduled on a port that can cancel; just behind what
   *  is already committed on one that cannot (`sendUnscheduled`). */
  deliverNow(frame: SidFrame): void {
    this.sendControl(buildSidDataPacket(frame));
  }

  /**
   * The cancellation half of a tempo change.
   *
   * With a port that can cancel, whatever is still sitting in its queue was scheduled against the
   * old interval and would land at the wrong spacing; wiping it and re-sending the same packets at
   * the new one is what "re-time" means here — the content is unchanged, only the delivery times
   * move. Without cancellation, or when `cancelPending()` reports it did not actually cancel
   * anything, this is a no-op: resending on top of sends the port still holds would duplicate them,
   * so `setScheduleAhead()`'s live clamp is what keeps that window inaudible instead.
   */
  retime(intervalUs: Microseconds): void {
    const nowMs = this.time.now();
    const newIntervalMs = intervalUs / (MICROSECONDS_PER_SECOND / 1000);
    if (newIntervalMs > 0 && newIntervalMs < this.shortestFrameIntervalMs) {
      this.shortestFrameIntervalMs = newIntervalMs;
      this.growRing();
    }
    this.pruneCommittedHostSends(nowMs);
    if (this.committedCount === 0 || !this.port.supportsCancel) {
      return;
    }
    if (!this.port.cancelPending()) {
      return;
    }

    // The furthest-out entry is the one that would have kept arriving longest without the cancel —
    // how far past this request it was still committed to land is the cancel's measured reach.
    let furthestMs = this.slots[0].scheduledAtMs;
    for (let index = 1; index < this.committedCount; index++) {
      furthestMs = Math.max(furthestMs, this.slots[index].scheduledAtMs);
    }
    this.lastCancelLatencyMs = furthestMs - nowMs;
    // `supportsCancel` is already confirmed true above, so this equals `scheduleAheadMsValue` —
    // read via the same helper `deliver` uses purely so both call sites agree on one source of
    // truth for "the window actually in effect right now."
    const aheadMs = this.effectiveScheduleAheadMs();
    // The same `nowMs` the latency above was measured against: a second reading would put the
    // measurement and the first re-sent packet on two different anchors.
    let scheduledAtMs = nowMs + aheadMs;
    for (let index = 0; index < this.committedCount; index++) {
      const slot = this.slots[index];
      slot.scheduledAtMs = scheduledAtMs;
      this.port.send(slot.views[slot.length - SID_DATA_PACKET_MIN_LENGTH], scheduledAtMs);
      this.lastStampedAtMs = scheduledAtMs;
      this.packetsSent++;
      this.bytesSent += slot.length;
      scheduledAtMs += newIntervalMs;
    }
  }

  /**
   * Drops what is outstanding without sending a stop packet. Stopping the far end is `end()`, and
   * the two are separate because a seek resets without stopping.
   *
   * Withdraws from the port itself, not only from local bookkeeping — otherwise a stale frame the
   * port already holds still lands after the reset, while `stats.inFlight` reports 0 the whole time.
   * A port that cannot cancel has no way to satisfy "drops everything outstanding": the packet is
   * already irrevocably in the port's hands, so the best this can do is stop counting it as
   * in-flight rather than claim a withdrawal that did not happen.
   */
  reset(): void {
    if (this.port.supportsCancel) {
      this.port.cancelPending();
      this.recycledUntilMs = 0;
    }
    this.committedCount = 0;
    this.restartCounts();
  }

  /** While holding, the deliveries before the oldest one whose delivery time is still to come.
   *  Otherwise every frame went to the port for good as it arrived, so all of them have passed. */
  passedCount(): number {
    if (!this.holding()) {
      this.passedFloor = this.deliveredCount;
      return this.deliveredCount;
    }
    return this.passedAt(this.time.now());
  }

  /**
   * While holding, withdraws the port's queue and sends again, at their own delivery times, the
   * frames before `fromCount` that had not passed; the rest are dropped. A frame the port releases
   * between the clock reading and the cancel goes out twice, which is harmless, where losing one is
   * not: a frame carries only what changed. Passing is judged by the clock, not by the port, so a
   * frame a late port still holds after its delivery time is withdrawn and not sent again: it is
   * lost.
   *
   * Drops nothing, and answers with the delivery count, when not holding, or while the port may still
   * have a send the ring gave up, which a cancel would lose.
   */
  replaceFrom(fromCount: number): number {
    if (fromCount >= this.deliveredCount || !this.holding()) {
      return this.deliveredCount;
    }
    const nowMs = this.time.now();
    const resume = Math.max(fromCount, this.passedAt(nowMs));
    if (resume >= this.deliveredCount || this.recycledUntilMs > nowMs) {
      return this.deliveredCount;
    }
    if (!this.port.cancelPending()) {
      // Everything went out between the reading and the cancel.
      this.committedCount = 0;
      this.passedFloor = this.deliveredCount;
      return this.deliveredCount;
    }

    let kept = 0;
    for (let index = 0; index < this.committedCount; index++) {
      const slot = this.slots[index];
      if (slot.delivery < resume) {
        this.slots[index] = this.slots[kept];
        this.slots[kept] = slot;
        kept++;
        this.port.send(slot.views[slot.length - SID_DATA_PACKET_MIN_LENGTH], slot.scheduledAtMs);
        this.packetsSent++;
        this.bytesSent += slot.length;
      }
    }
    this.committedCount = kept;
    this.deliveredCount = resume;
    return resume;
  }

  readAt(): FarEndConsumption {
    // ASID cannot know what the far end has consumed, but it does know its own in-flight depth.
    return { kind: 'unknown', inFlight: this.inFlightCount(this.time.now()) };
  }

  showText(text: string): void {
    this.port.send(buildDisplayCharsPacket(text));
  }

  setScheduleAhead(ms: Milliseconds): void {
    if (!Number.isFinite(ms) || ms < 0) {
      this.log?.warn(`ASID sink: ignoring a schedule-ahead of ${ms} ms.`);
      return;
    }
    const clamped = this.port.supportsCancel
      ? ms
      : milliseconds(Math.min(ms, UNCANCELLABLE_SCHEDULE_AHEAD_CEILING_MS));
    if (clamped !== ms) {
      this.log?.warn(
        `ASID sink: clamped schedule-ahead from ${ms} ms to ${clamped} ms — the selected MIDI ` +
          `port cannot cancel a pending send, so a deeper window would risk stale-tempo frames ` +
          `playing out audibly.`,
      );
    }
    this.scheduleAheadMsValue = clamped;
    this.growRing();
  }

  /**
   * The schedule-ahead window actually honoured for the next send, re-derived fresh against the
   * live `port.supportsCancel` rather than trusted from whatever `setScheduleAhead()` last stored —
   * capability can flip on its own (a port swap, a same-device reconnect) with no matching call
   * back into `setScheduleAhead()`.
   */
  private effectiveScheduleAheadMs(): Milliseconds {
    return this.port.supportsCancel
      ? this.scheduleAheadMsValue
      : milliseconds(Math.min(this.scheduleAheadMsValue, UNCANCELLABLE_SCHEDULE_AHEAD_CEILING_MS));
  }

  /** Whether frames can be taken back now: the host asked for it and the port can cancel. */
  private holding(): boolean {
    return this.holdMs > 0 && this.port.supportsCancel;
  }

  private restartCounts(): void {
    this.deliveredCount = 0;
    this.passedFloor = 0;
    this.ringOverflowReported = false;
  }

  /** The passed count while holding, at `nowMs`. The ring keeps delivery order, so the oldest send
   *  still to come is the first one in it that the counts include. */
  private passedAt(nowMs: number): number {
    this.pruneCommittedHostSends(nowMs);
    let passed = this.deliveredCount;
    for (let index = 0; index < this.committedCount; index++) {
      const { delivery } = this.slots[index];
      if (delivery !== EARLIER_RUN) {
        passed = delivery;
        break;
      }
    }
    if (passed > this.passedFloor) {
      this.passedFloor = passed;
    }
    return this.passedFloor;
  }

  private sendControl(packet: Uint8Array): void {
    this.sendUnscheduled(packet);
    this.packetsSent++;
    this.bytesSent += packet.length;
  }

  /**
   * Sends a packet that has no due time — start, stop, a pause's gate-off — as early as it can
   * without overtaking a frame the port will still deliver.
   *
   * A port that can cancel takes it at once: whatever it still holds is either withdrawn by the
   * `reset()` core makes first, or meant to land after it. A port that cannot cancel will play every
   * frame stamped up to `lastStampedAtMs` regardless, so a packet sent ahead of them is undone by
   * them — a gate-off followed by frames that re-open the gates leaves the voices ringing through
   * the pause. It is stamped just behind them instead, each such send a step behind the last so two
   * of them keep their order. The wait is bounded by the schedule-ahead window, which
   * `UNCANCELLABLE_SCHEDULE_AHEAD_CEILING_MS` caps for exactly this kind of port.
   */
  private sendUnscheduled(packet: Uint8Array): void {
    if (this.port.supportsCancel || this.lastStampedAtMs <= this.time.now()) {
      this.port.send(packet);
      return;
    }
    this.lastStampedAtMs += UNSCHEDULED_SEND_SPACING_MS;
    this.port.send(packet, this.lastStampedAtMs);
  }

  /** Drops whatever has already reached its scheduled delivery time, so the ring never holds more
   *  than a tempo change or a replacement could actually still catch. Compacts in place, keeping the order of what
   *  stays; the slots that leave the live range are swapped, not discarded, so each is reused. */
  private pruneCommittedHostSends(nowMs: number): void {
    let kept = 0;
    for (let index = 0; index < this.committedCount; index++) {
      const slot = this.slots[index];
      if (slot.scheduledAtMs > nowMs) {
        this.slots[index] = this.slots[kept];
        this.slots[kept] = slot;
        kept++;
      }
    }
    this.committedCount = kept;
  }

  /** The slot the next tracked send is packed into, once the ring has been pruned. A full ring gives
   *  up its oldest live slot: that send stops being tracked, so a later `retime()` does not re-send
   *  it and a holding sink counts it as passed. It is the soonest due, so it is the one least worth keeping. The caller counts the slot in
   *  with `committedCount++` after the send. The first recycle after `begin()` or `reset()` is
   *  reported to the log, once: the one string built is off the steady state, which never recycles. */
  private acquireSlot(): CommittedSlot {
    if (this.committedCount === this.slots.length) {
      if (!this.ringOverflowReported) {
        this.ringOverflowReported = true;
        this.log?.warn(
          `ASID sink: more sends are outstanding than the ${this.slots.length}-slot ring holds; the oldest can no longer be re-timed or replaced.`,
        );
      }
      const oldest = this.slots[0];
      this.recycledUntilMs = Math.max(this.recycledUntilMs, oldest.scheduledAtMs);
      this.slots.copyWithin(0, 1);
      this.slots[this.slots.length - 1] = oldest;
      this.committedCount--;
    }
    return this.slots[this.committedCount];
  }

  /** Adds slots until the ring can hold every send that can be outstanding: the schedule-ahead and
   *  the hold over the shortest frame interval seen, plus a little. Never shrinks, and never runs on
   *  the tick. */
  private growRing(): void {
    const aheadMs = this.scheduleAheadMsValue + this.holdMs;
    const outstanding = Math.ceil(aheadMs / this.shortestFrameIntervalMs) + 2;
    const wanted = Math.min(MAX_RING_SLOTS, Math.max(MIN_RING_SLOTS, outstanding));
    while (this.slots.length < wanted) {
      this.slots.push(createSlot());
    }
  }

  private inFlightCount(nowMs: number): number {
    let count = 0;
    for (let index = 0; index < this.committedCount; index++) {
      if (this.slots[index].scheduledAtMs > nowMs) {
        count++;
      }
    }
    return count;
  }
}

/**
 * Builds an ASID sink over an injected `MidiOutputPort`, reading time from the host's
 * `TimeSource` and reporting rejected input to `log` (silent when absent). The class itself is not
 * exported — `AsidSink` is the contract a consumer builds against.
 *
 * `holdMs` is how far ahead of its due time the host delivers a frame it may want back. Above 0, on
 * a port that can cancel, `passedCount` and `replaceFrom` work on the frames whose delivery time,
 * by `time`, is still to come.
 * At 0, the default, every delivered frame counts as passed.
 */
export function createAsidSink(
  port: MidiOutputPort,
  options: {
    readonly time: TimeSource;
    readonly scheduleAheadMs?: Milliseconds;
    readonly log?: EngineLog;
    readonly holdMs?: Milliseconds;
  },
): AsidSink {
  let holdMs = options.holdMs ?? milliseconds(0);
  if (!Number.isFinite(holdMs) || holdMs < 0) {
    options.log?.warn(`ASID sink: ignoring a hold of ${holdMs} ms.`);
    holdMs = milliseconds(0);
  }
  return new AsidSinkImpl(
    port,
    options.time,
    options.log,
    options.scheduleAheadMs ?? milliseconds(0),
    holdMs,
  );
}
