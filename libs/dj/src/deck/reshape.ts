import { SID_REGISTER_COUNT, createRegisterFrame, frames, milliseconds } from '@sidablist/core';
import type {
  Frames,
  Milliseconds,
  RegisterFrame,
  RegisterFrameState,
  SidFrame,
} from '@sidablist/core';
import { SETTING_SLOTS } from '../messages/setting-table.js';
import { LOG_CAPACITY } from './command-log.js';
import { VOICE_COUNT, applySetting } from './settings.js';
import type { FrameKeeper, SinkTap } from './sink-tap.js';

/** The most writes one frame carries: every register once, and each voice's control register twice. */
const MAX_WRITES = SID_REGISTER_COUNT + VOICE_COUNT;

/** `Held.frame` of a record that holds no delivered frame. */
const NOT_HELD = -1;

/**
 * One frame as the deck kept it: what the engine delivered, and the state the engine's register
 * frame was in just before it shaped that frame (the tune's writes in order, the shadow, and the
 * output stage), which is everything shaping it again under another stage takes. It is a `SidFrame`
 * itself, so a frame the stage does not shape (a gate-off) is delivered again straight from it.
 */
export class Held implements SidFrame {
  /** The stream frame this record holds, or `NOT_HELD`. */
  frame = NOT_HELD;
  /** The stream frame the delivery now under way fills. */
  opened = NOT_HELD;
  /** The hand-offs the deck had counted before the frame was rendered: the list in play at its start. */
  handOffs = 0;
  /** Whether the engine's output stage shaped it, so `inputs` holds what it was shaped from. */
  shaped = false;
  frameNumber = 0;
  dueAtMs = 0;
  catchUpClamped = false;
  count = 0;
  readonly registers = new Uint8Array(MAX_WRITES);
  readonly values = new Uint8Array(MAX_WRITES);
  readonly offsetsUs = new Int32Array(MAX_WRITES);

  constructor(readonly inputs: RegisterFrameState) {}
}

/**
 * The frames the deck rendered most recently, kept beside its restore ring and sized with it (one
 * record per slot), so the frames the sink still holds can be shaped again when a setting that only
 * shapes the output changes. A record is valid while its `frame` is the one asked for. Made off the
 * frame path; `open` and `keep` write into preallocated records and allocate nothing.
 */
export class HeldFrames implements FrameKeeper {
  private readonly records: Held[];
  private current: Held | null = null;

  constructor(readonly capacity: number) {
    const frame = createRegisterFrame();
    this.records = Array.from({ length: capacity }, () => new Held(frame.createState()));
  }

  /**
   * Opens the record the next delivery fills, for stream frame `frame`, rendered with `handOffs`
   * counted so far. Returns it for the caller to pass its `inputs` to the engine and, once the tick
   * has run, to say whether they were taken.
   */
  open(frame: number, handOffs: number): Held {
    const record = this.records[frame % this.capacity];
    record.frame = NOT_HELD;
    record.opened = frame;
    record.handOffs = handOffs;
    record.shaped = false;
    this.current = record;
    return record;
  }

  /** The tick is over: a delivery now is no frame of the deck's. */
  close(): void {
    this.current = null;
  }

  keep(frame: SidFrame, frameNumber: Frames, dueAtMs: Milliseconds, catchUpClamped: boolean): void {
    const record = this.current;
    if (record === null) return;
    const count = Math.min(frame.count, MAX_WRITES);
    // Loops, not `set(subarray(…))`: a view is an allocation per frame.
    for (let i = 0; i < count; i++) {
      record.registers[i] = frame.registers[i];
      record.values[i] = frame.values[i];
      record.offsetsUs[i] = frame.offsetsUs[i];
    }
    record.count = count;
    record.frameNumber = frameNumber;
    record.dueAtMs = dueAtMs;
    record.catchUpClamped = catchUpClamped;
    record.frame = record.opened;
  }

  /** The record holding `frame`, or null when it was never kept, or a later frame has taken its place. */
  at(frame: number): Held | null {
    if (frame < 0) return null;
    const record = this.records[frame % this.capacity];
    return record.frame === frame ? record : null;
  }
}

/**
 * The settings one flush changes, in the order it changed them, and each setting's last value:
 * what a reshape applies to the frames the sink holds, and what a restore from an older slot must
 * put back.
 */
export class Changes {
  /** The changes in the order made, `count` of them. */
  count = 0;
  readonly settings = new Int32Array(LOG_CAPACITY);
  readonly values = new Float64Array(LOG_CAPACITY);
  /** Each setting changed, once, in the order it first was, and its last value in `last`. */
  distinctCount = 0;
  readonly distinct = new Int32Array(SETTING_SLOTS);
  readonly last = new Float64Array(SETTING_SLOTS);
  private readonly seen = new Uint8Array(SETTING_SLOTS);

  clear(): void {
    for (let i = 0; i < this.distinctCount; i++) this.seen[this.distinct[i]] = 0;
    this.count = 0;
    this.distinctCount = 0;
  }

  add(setting: number, value: number): void {
    if (this.count < LOG_CAPACITY) {
      this.settings[this.count] = setting;
      this.values[this.count] = value;
      this.count++;
    }
    if (this.seen[setting] === 0) {
      this.seen[setting] = 1;
      this.distinct[this.distinctCount++] = setting;
    }
    this.last[setting] = value;
  }
}

/**
 * Every reshape the deck made that a slot older than it does not hold, which a restore from such a
 * slot puts back: the settings it changed, from the frame it landed on. Oldest first, in storage
 * made once. A record is dropped once the sink has passed every frame a slot older than it could
 * still be restored to.
 */
export class ReshapeLog {
  /** How many reshapes have been made: what a slot saved now is stamped with. */
  count = 0;
  private head = 0;
  private size = 0;
  private readonly seqs: Int32Array;
  private readonly froms: Int32Array;
  private readonly untils: Int32Array;
  private readonly lengths: Int32Array;
  private readonly settings: Int32Array;
  private readonly values: Float64Array;

  constructor(readonly capacity: number) {
    this.seqs = new Int32Array(capacity);
    this.froms = new Int32Array(capacity);
    this.untils = new Int32Array(capacity);
    this.lengths = new Int32Array(capacity);
    this.settings = new Int32Array(capacity * SETTING_SLOTS);
    this.values = new Float64Array(capacity * SETTING_SLOTS);
  }

  /** How many reshapes are kept. */
  get length(): number {
    return this.size;
  }

  hasRoom(): boolean {
    return this.size < this.capacity;
  }

  /**
   * Keeps a reshape of the frames from `from` up to, not including, `until`, which put `changes` in.
   * Counted first, so a slot saved after it carries the new count.
   */
  add(from: number, until: number, changes: Changes): void {
    const slot = (this.head + this.size) % this.capacity;
    this.size++;
    this.seqs[slot] = ++this.count;
    this.froms[slot] = from;
    this.untils[slot] = until;
    this.lengths[slot] = changes.distinctCount;
    for (let i = 0; i < changes.distinctCount; i++) {
      const setting = changes.distinct[i];
      this.settings[slot * SETTING_SLOTS + i] = setting;
      this.values[slot * SETTING_SLOTS + i] = changes.last[setting];
    }
  }

  /** Drops the reshapes no restore can need once the sink has passed `unsent - 1`: every frame they reshaped. */
  expire(unsent: number): void {
    while (this.size > 0 && this.untils[this.head] < unsent) {
      this.head = (this.head + 1) % this.capacity;
      this.size--;
    }
  }

  /** The reshape `index` places from the oldest: the count it brought the log to. */
  seqAt(index: number): number {
    return this.seqs[(this.head + index) % this.capacity];
  }

  /** The first frame it reshaped. */
  fromAt(index: number): number {
    return this.froms[(this.head + index) % this.capacity];
  }

  /** How many settings it changed. */
  settingsAt(index: number): number {
    return this.lengths[(this.head + index) % this.capacity];
  }

  settingAt(index: number, which: number): number {
    return this.settings[((this.head + index) % this.capacity) * SETTING_SLOTS + which];
  }

  valueAt(index: number, which: number): number {
    return this.values[((this.head + index) % this.capacity) * SETTING_SLOTS + which];
  }
}

/**
 * Shapes the frames the sink holds again, under the settings a flush changed, and hands them to the
 * sink in place of the ones it dropped. It works on a register frame of its own, put in the state
 * each frame was shaped from, so no engine runs and nothing is re-rendered.
 *
 * The first frame the output stage shaped takes the changes as the engine took them, one by one in
 * the order they landed, so a field coming home or a hold released owes its one restoring write there
 * and nowhere else. Each later frame takes them with restoring writes off, as the engine's own stage
 * holds them once that write has gone out. Every frame it shapes is put back in the record, so the
 * next reshape starts from the stage the frame now has.
 */
export class Reshaper {
  private readonly stage: RegisterFrame = createRegisterFrame();
  /** The settings list as it stood before the flush's changes, which they are applied to in order. */
  readonly work = new Float64Array(SETTING_SLOTS);

  /**
   * Re-delivers frames `from` up to, not including, `to`, from `held`, to `tap`. `list` holds the
   * changes made; `work` holds the list before them. Every frame in the range must be held, and one
   * of them shaped.
   */
  run(
    held: HeldFrames,
    tap: SinkTap,
    from: number,
    to: number,
    changes: Changes,
    list: Float64Array,
  ): void {
    const stage = this.stage;
    let armed = true;
    for (let frame = from; frame < to; frame++) {
      const record = held.at(frame);
      if (record === null) continue;
      if (!record.shaped) {
        tap.redeliver(
          record,
          frames(record.frameNumber),
          milliseconds(record.dueAtMs),
          record.catchUpClamped,
        );
        continue;
      }
      stage.restoreFrom(record.inputs);
      if (armed) {
        for (let i = 0; i < changes.count; i++) {
          const setting = changes.settings[i];
          this.work[setting] = changes.values[i];
          applySetting(stage, this.work, setting);
        }
        armed = false;
      } else {
        stage.setRestoringWrites(false);
        for (let i = 0; i < changes.distinctCount; i++) {
          applySetting(stage, list, changes.distinct[i]);
        }
        stage.setRestoringWrites(true);
      }
      stage.saveInto(record.inputs);
      tap.redeliver(
        stage.takeSnapshot(),
        frames(record.frameNumber),
        milliseconds(record.dueAtMs),
        record.catchUpClamped,
      );
    }
  }
}
