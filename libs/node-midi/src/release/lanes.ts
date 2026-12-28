/**
 * The shared-memory layout between a port's thread (the producer) and its release thread (the
 * consumer), and the ring operations on each side. Everything lives in one `SharedArrayBuffer`
 * made by `createLaneMemory`, so a send is a few typed-array stores and one `Atomics.notify`:
 * nothing is posted, nothing is allocated.
 *
 * Each ring has a single writer per sequence number, so a sequence is published with an
 * `Atomics` store only after its slot's bytes are written, and read with an `Atomics` load before
 * they are. Sequences are `Int32` values that wrap; every distance is taken as `(a - b) | 0`.
 */

/** Bytes a packet may hold. ASID packets are at most 40, display text is short. */
export const SLOT_BYTES = 256;
export const SCHEDULED_SLOTS = 256;
export const IMMEDIATE_SLOTS = 32;
/** `(timestampMs, releasedAtMs)` pairs held for the port to drain. */
export const READINGS_CAPACITY = 4096;

const SCHEDULED_MASK = SCHEDULED_SLOTS - 1;
const IMMEDIATE_MASK = IMMEDIATE_SLOTS - 1;
const READINGS_MASK = READINGS_CAPACITY - 1;

// Control cells (Int32). A sequence is the count of packets ever written (or read) on its lane.
const SCHEDULED_WRITE = 0;
const SCHEDULED_READ = 1;
const IMMEDIATE_WRITE = 2;
const IMMEDIATE_READ = 3;
/** Scheduled packets with a sequence below this are withdrawn. */
const CANCEL_UP_TO = 4;
/** Bumped on every wake-worthy change; the release thread waits on it. */
const NOTIFY = 5;
const CLOSING = 6;
const DROPPED = 7;
const READINGS_WRITE = 8;
const READINGS_READ = 9;
const CONTROL_CELLS = 16;

const CONTROL_OFFSET = 0;
const SCHEDULED_TIMES_OFFSET = CONTROL_OFFSET + CONTROL_CELLS * 4;
const READINGS_OFFSET = SCHEDULED_TIMES_OFFSET + SCHEDULED_SLOTS * 8;
const SCHEDULED_LENGTHS_OFFSET = READINGS_OFFSET + READINGS_CAPACITY * 2 * 8;
const IMMEDIATE_LENGTHS_OFFSET = SCHEDULED_LENGTHS_OFFSET + SCHEDULED_SLOTS * 4;
const SCHEDULED_DATA_OFFSET = IMMEDIATE_LENGTHS_OFFSET + IMMEDIATE_SLOTS * 4;
const IMMEDIATE_DATA_OFFSET = SCHEDULED_DATA_OFFSET + SCHEDULED_SLOTS * SLOT_BYTES;
const MEMORY_BYTES = IMMEDIATE_DATA_OFFSET + IMMEDIATE_SLOTS * SLOT_BYTES;

interface LaneViews {
  readonly control: Int32Array;
  readonly scheduledTimes: Float64Array;
  readonly scheduledLengths: Int32Array;
  readonly immediateLengths: Int32Array;
  readonly readings: Float64Array;
  readonly scheduledData: Uint8Array;
  readonly immediateData: Uint8Array;
}

function viewLanes(memory: SharedArrayBuffer): LaneViews {
  return {
    control: new Int32Array(memory, CONTROL_OFFSET, CONTROL_CELLS),
    scheduledTimes: new Float64Array(memory, SCHEDULED_TIMES_OFFSET, SCHEDULED_SLOTS),
    scheduledLengths: new Int32Array(memory, SCHEDULED_LENGTHS_OFFSET, SCHEDULED_SLOTS),
    immediateLengths: new Int32Array(memory, IMMEDIATE_LENGTHS_OFFSET, IMMEDIATE_SLOTS),
    readings: new Float64Array(memory, READINGS_OFFSET, READINGS_CAPACITY * 2),
    scheduledData: new Uint8Array(memory, SCHEDULED_DATA_OFFSET, SCHEDULED_SLOTS * SLOT_BYTES),
    immediateData: new Uint8Array(memory, IMMEDIATE_DATA_OFFSET, IMMEDIATE_SLOTS * SLOT_BYTES),
  };
}

/** Fresh, empty lane memory, to hand to a `LaneProducer` and (through `workerData`) a `LaneConsumer`. */
export function createLaneMemory(): SharedArrayBuffer {
  return new SharedArrayBuffer(MEMORY_BYTES);
}

/**
 * The port's side: writes packets, withdraws scheduled ones and reads back the release
 * measurements. One instance per port, used from one thread.
 */
export class LaneProducer {
  private readonly views: LaneViews;

  constructor(memory: SharedArrayBuffer) {
    this.views = viewLanes(memory);
  }

  /** Packets accepted on either lane and not yet released (or withdrawn). */
  get pending(): number {
    const { control } = this.views;
    const scheduled =
      Atomics.load(control, SCHEDULED_WRITE) - Atomics.load(control, SCHEDULED_READ);
    const immediate =
      Atomics.load(control, IMMEDIATE_WRITE) - Atomics.load(control, IMMEDIATE_READ);
    return (scheduled | 0) + (immediate | 0);
  }

  /** Sends refused because a lane was full. */
  get dropped(): number {
    return Atomics.load(this.views.control, DROPPED);
  }

  /**
   * Copies `bytes` into the immediate lane. Returns false, counting a drop, when the lane is full.
   * @throws RangeError when `bytes` is longer than a slot.
   */
  writeImmediate(bytes: Uint8Array): boolean {
    const { control, immediateLengths, immediateData } = this.views;
    const length = bytes.length;
    if (length > SLOT_BYTES) throw packetTooLong(length);
    if (length === 0) return true;
    const write = Atomics.load(control, IMMEDIATE_WRITE);
    if (((write - Atomics.load(control, IMMEDIATE_READ)) | 0) >= IMMEDIATE_SLOTS) {
      Atomics.add(control, DROPPED, 1);
      return false;
    }
    const slot = write & IMMEDIATE_MASK;
    immediateData.set(bytes, slot * SLOT_BYTES);
    immediateLengths[slot] = length;
    Atomics.store(control, IMMEDIATE_WRITE, (write + 1) | 0);
    this.wake();
    return true;
  }

  /**
   * Copies `bytes` into the scheduled lane, to be released no earlier than `timestampMs`. Returns
   * false, counting a drop, when the lane is full.
   * @throws RangeError when `bytes` is longer than a slot.
   */
  writeScheduled(bytes: Uint8Array, timestampMs: number): boolean {
    const { control, scheduledTimes, scheduledLengths, scheduledData } = this.views;
    const length = bytes.length;
    if (length > SLOT_BYTES) throw packetTooLong(length);
    if (length === 0) return true;
    const write = Atomics.load(control, SCHEDULED_WRITE);
    if (((write - Atomics.load(control, SCHEDULED_READ)) | 0) >= SCHEDULED_SLOTS) {
      Atomics.add(control, DROPPED, 1);
      return false;
    }
    const slot = write & SCHEDULED_MASK;
    scheduledData.set(bytes, slot * SLOT_BYTES);
    scheduledLengths[slot] = length;
    scheduledTimes[slot] = timestampMs;
    Atomics.store(control, SCHEDULED_WRITE, (write + 1) | 0);
    this.wake();
    return true;
  }

  /**
   * Withdraws every scheduled packet written so far that has not been released, and returns whether
   * there was one. The release thread applies it before releasing anything else, so a packet it
   * had already begun to release is not recalled. The immediate lane is untouched.
   */
  cancelScheduled(): boolean {
    const { control } = this.views;
    const write = Atomics.load(control, SCHEDULED_WRITE);
    if (((write - Atomics.load(control, SCHEDULED_READ)) | 0) <= 0) return false;
    Atomics.store(control, CANCEL_UP_TO, write);
    this.wake();
    return true;
  }

  /**
   * Hands each reading the release thread has recorded to `onRelease`, oldest first, and returns
   * how many. When the ring has lapped the reader, the overwritten readings are skipped.
   */
  drainReadings(onRelease: (timestampMs: number, releasedAtMs: number) => void): number {
    const { control, readings } = this.views;
    let read = Atomics.load(control, READINGS_READ);
    let count = 0;
    for (;;) {
      const write = Atomics.load(control, READINGS_WRITE);
      const behind = (write - read) | 0;
      if (behind <= 0) break;
      // The slot of the oldest reading is the one the writer fills next: treat it as lost.
      if (behind >= READINGS_CAPACITY) {
        read = (write - READINGS_CAPACITY + 1) | 0;
        continue;
      }
      const index = (read & READINGS_MASK) * 2;
      const timestampMs = readings[index];
      const releasedAtMs = readings[index + 1];
      // A reading the writer lapped while it was being read is torn: discard it and catch up.
      const after = Atomics.load(control, READINGS_WRITE);
      if (((after - read) | 0) >= READINGS_CAPACITY) {
        read = (after - READINGS_CAPACITY + 1) | 0;
        continue;
      }
      read = (read + 1) | 0;
      onRelease(timestampMs, releasedAtMs);
      count++;
    }
    Atomics.store(control, READINGS_READ, read);
    return count;
  }

  /** Tells the release thread to flush the immediate lane, release the output and exit. */
  close(): void {
    Atomics.store(this.views.control, CLOSING, 1);
    this.wake();
  }

  private wake(): void {
    const { control } = this.views;
    Atomics.add(control, NOTIFY, 1);
    Atomics.notify(control, NOTIFY);
  }
}

/**
 * The release thread's side: reads packets, applies cancels and records measurements. The `head*`
 * fields say where the packet found by the last successful `peek*` sits, so reading it allocates
 * nothing.
 */
export class LaneConsumer {
  private readonly views: LaneViews;
  /** The bytes of the head packet are `headData[headOffset .. headOffset + headLength)`. */
  headData: Uint8Array;
  headOffset = 0;
  headLength = 0;
  /** The head scheduled packet's timestamp. */
  headTimestampMs = 0;

  constructor(memory: SharedArrayBuffer) {
    this.views = viewLanes(memory);
    this.headData = this.views.immediateData;
  }

  /** The notify counter, to be read before inspecting the lanes and given to `waitForNotify`. */
  loadNotify(): number {
    return Atomics.load(this.views.control, NOTIFY);
  }

  /**
   * Blocks until the notify counter moves off `seen`, or `timeoutMs` passes. Returns true when it
   * ran out of time, false when woken (or when the counter had already moved).
   */
  waitForNotify(seen: number, timeoutMs: number): boolean {
    return Atomics.wait(this.views.control, NOTIFY, seen, timeoutMs) === 'timed-out';
  }

  isClosing(): boolean {
    return Atomics.load(this.views.control, CLOSING) !== 0;
  }

  /** Whether something other than the head scheduled packet needs attention: an immediate packet, a cancel or a close. */
  hasUrgent(): boolean {
    const { control } = this.views;
    return (
      Atomics.load(control, IMMEDIATE_WRITE) !== Atomics.load(control, IMMEDIATE_READ) ||
      ((Atomics.load(control, CANCEL_UP_TO) - Atomics.load(control, SCHEDULED_READ)) | 0) > 0 ||
      Atomics.load(control, CLOSING) !== 0
    );
  }

  /** Points the `head*` fields at the oldest immediate packet. False when there is none. */
  peekImmediate(): boolean {
    const { control, immediateLengths, immediateData } = this.views;
    const read = Atomics.load(control, IMMEDIATE_READ);
    if (read === Atomics.load(control, IMMEDIATE_WRITE)) return false;
    const slot = read & IMMEDIATE_MASK;
    this.headData = immediateData;
    this.headOffset = slot * SLOT_BYTES;
    this.headLength = immediateLengths[slot];
    return true;
  }

  /** Frees the slot `peekImmediate` found; its bytes are no longer valid. */
  popImmediate(): void {
    const { control } = this.views;
    Atomics.store(control, IMMEDIATE_READ, (Atomics.load(control, IMMEDIATE_READ) + 1) | 0);
  }

  /** Points the `head*` fields at the oldest scheduled packet. False when there is none. */
  peekScheduled(): boolean {
    const { control, scheduledLengths, scheduledTimes, scheduledData } = this.views;
    const read = Atomics.load(control, SCHEDULED_READ);
    if (read === Atomics.load(control, SCHEDULED_WRITE)) return false;
    const slot = read & SCHEDULED_MASK;
    this.headData = scheduledData;
    this.headOffset = slot * SLOT_BYTES;
    this.headLength = scheduledLengths[slot];
    this.headTimestampMs = scheduledTimes[slot];
    return true;
  }

  /** Frees the slot `peekScheduled` found; its bytes are no longer valid. */
  popScheduled(): void {
    const { control } = this.views;
    Atomics.store(control, SCHEDULED_READ, (Atomics.load(control, SCHEDULED_READ) + 1) | 0);
  }

  /** Discards every scheduled packet a `cancelScheduled` withdrew. */
  applyCancel(): void {
    const { control } = this.views;
    const upTo = Atomics.load(control, CANCEL_UP_TO);
    if (((upTo - Atomics.load(control, SCHEDULED_READ)) | 0) > 0) {
      Atomics.store(control, SCHEDULED_READ, upTo);
    }
  }

  /** Records one scheduled release. A full ring loses its oldest reading. */
  recordReading(timestampMs: number, releasedAtMs: number): void {
    const { control, readings } = this.views;
    const write = Atomics.load(control, READINGS_WRITE);
    const index = (write & READINGS_MASK) * 2;
    readings[index] = timestampMs;
    readings[index + 1] = releasedAtMs;
    Atomics.store(control, READINGS_WRITE, (write + 1) | 0);
  }
}

function packetTooLong(length: number): RangeError {
  return new RangeError(`a packet of ${length} bytes does not fit a ${SLOT_BYTES}-byte slot`);
}
