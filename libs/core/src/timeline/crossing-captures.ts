import type { Saveable } from '../common/saveable.js';
import {
  copyMachineImage,
  createMachineImage,
  type WritableMachineSnapshot,
} from '../cpu/c64-machine.js';
import { SID_REGISTER_COUNT } from '../registers/sid-constants.js';
import { frames, type Frames } from '../units.js';

/** Lines the player saves the live machine at as the playhead reaches them: frame
 *  `Math.round(originFrame + k × periodFrames)` for every integer k with that frame ≥ 0. */
export interface CrossingLines {
  readonly originFrame: number;
  /** ≥ 1; may be fractional. */
  readonly periodFrames: number;
  /** How many of the most recent crossings of these lines stay held, ≥ 1. */
  readonly keep: number;
}

/**
 * A shape the pool is made at whatever lines are declared: at least `sets` sets, each holding at
 * least `keep` crossings. Lines within it change no shape, so a state made for the pool stays good
 * across them.
 */
export interface CrossingReserve {
  readonly sets: number;
  /** ≥ 1. */
  readonly keep: number;
}

/**
 * One machine image and its register values, owned by whoever allocated it and refilled in place.
 * Structurally a `PositionAnchor`, so a holder can hand it to anything that restores from one.
 *
 * `frame` is only meaningful while the holder says the buffer is filled.
 */
export interface ImageBuffer {
  frame: Frames;
  readonly machine: WritableMachineSnapshot;
  readonly registers: { readonly values: Uint8Array };
}

/** An empty buffer. Allocates 68 KB: call it off the frame path and keep what it returns. */
export function createImageBuffer(): ImageBuffer {
  return {
    frame: frames(0),
    machine: createMachineImage(),
    registers: { values: new Uint8Array(SID_REGISTER_COUNT) },
  };
}

/** Copies `from` over `to`, frame included. Not for the frame path. */
export function copyImageBuffer(from: ImageBuffer, to: ImageBuffer): void {
  copyMachineImage(from.machine, to.machine);
  to.registers.values.set(from.registers.values);
  to.frame = from.frame;
}

/**
 * Everything a `CrossingCaptures` pool takes from, sized for the shape it was created for: the same
 * number of sets with the same room (`keeps`) and the same number of buffers.
 *
 * In: the declared lines (`origins`, `periods`, and `limits`, how many crossings each set keeps, 0
 * for a set with no lines), which sets hold which buffers (`counts`,
 * `helds`), how many sets hold each buffer (`refs`), and the images themselves (`images`), because
 * a crossing recycles a slot and an image a restore points at must be the one that was saved.
 * `imageStamps` says which fill each image holds: the pool numbers every fill with a stamp nothing
 * else has had, so equal stamps mean equal content. A save copies a held buffer only when its stamp
 * differs from the one its image carries, and a restore copies one back only when the slot has been
 * refilled since — a state saved into every frame copies an image once, when a crossing fills it,
 * and not once a frame. A free buffer's content is dead until `take` hands it out to be refilled,
 * so it is never copied. `keeps` only records the shape the state was made for, which a save and a
 * restore check; it is never copied. A restore puts the lines back with the images, so a state saved
 * before a re-declaration restores the lines it was saved under.
 *
 * Out: the stamp counter, which a restore never puts back (a number handed out after the save
 * would be handed out again to different content, and a stale image would pass for current), and
 * the stamps of free buffers.
 */
export interface CrossingCapturesState {
  readonly origins: Float64Array;
  readonly periods: Float64Array;
  readonly limits: Int32Array;
  readonly keeps: Int32Array;
  readonly counts: Int32Array;
  readonly helds: readonly Int32Array[];
  readonly images: readonly ImageBuffer[];
  readonly imageStamps: Float64Array;
  readonly refs: Int32Array;
}

/**
 * The pool of images the player saves as the playhead crosses declared lines, and the check that
 * says when to save one.
 *
 * Every buffer is allocated by `declare`, so nothing here allocates once a tick is running.
 *
 * A state (`CrossingCapturesState`) is made for the shape the pool had when `createState` ran:
 * `saveInto` and `restoreFrom` throw a `RangeError` once `declare` has changed it (the sets, the room
 * in each, or the buffers) — `fits` says whether it has, without throwing — and a restore puts the
 * saved lines back along with the images. Lines declared within a `reserve` change no shape and
 * allocate no buffer, so a state made earlier stays good.
 */
export interface CrossingCaptures extends Saveable<CrossingCapturesState> {
  /**
   * Replaces the lines. The pool is sized to the sum of every set's room, plus one so a free
   * buffer always exists for the next crossing; buffers already allocated are reused, and an image
   * already held stays held by each new set it lies on. A set's room is its line's `keep`, or the
   * `reserve`'s when that is more, and a reserved set with no line is idle. `[]` frees every image,
   * and keeps the buffers a `reserve` holds. Declaring what is already declared changes nothing.
   */
  declare(lines: readonly CrossingLines[], reserve?: CrossingReserve): void;
  /**
   * Files a crossing at `position` and returns the buffer to fill with the machine as it stands —
   * the one already holding that frame, else a free one — or null when `position` lies on none of
   * the declared lines. A frame on several sets of lines is one buffer, held by each. A set keeps its
   * `keep` most recent crossings and lets go of the oldest.
   *
   * The check is arithmetic over the declared sets and allocates nothing.
   */
  take(position: number): ImageBuffer | null;
  /** The buffer holding an image saved for `frame`, or null. */
  imageAt(frame: number): ImageBuffer | null;
  /** Lets go of every image. The lines stay declared and the buffers stay allocated. */
  clearImages(): void;
  /** Whether `state` was made for the shape the pool has now, so that `saveInto` and `restoreFrom`
   *  accept it instead of throwing. */
  fits(state: CrossingCapturesState): boolean;
}

/** Whether `Math.round(origin + k × period)` is `position` for some integer k. The unrounded index
 *  is within one of an integer that does, so its rounding and both neighbours are checked. */
function isOnLine(origin: number, period: number, position: number): boolean {
  const nearest = Math.round((position - origin) / period);
  for (let k = nearest - 1; k <= nearest + 1; k++) {
    if (Math.round(origin + k * period) === position) return true;
  }
  return false;
}

function sameValues(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

export function createCrossingCaptures(): CrossingCaptures {
  // Typed arrays and indices rather than objects: `take` runs on every tick, and a check that reads
  // numbers out of preallocated arrays cannot allocate. Sets are parallel to each other, buffers
  // parallel to each other.
  let origins = new Float64Array(0);
  let periods = new Float64Array(0);
  /** How many crossings a set keeps; 0 for a set with no lines. */
  let limits = new Int32Array(0);
  /** The room a set has in `helds`, at least its limit: the shape. */
  let keeps = new Int32Array(0);
  /** How many of a set's `helds` entries are live. */
  let counts = new Int32Array(0);
  /** Per set, the buffers it holds as indices into `buffers`, oldest first. */
  let helds: Int32Array[] = [];

  let buffers: ImageBuffer[] = [];
  /** How many sets hold a buffer's image; 0 is free. */
  let refs = new Int32Array(0);
  /** When a buffer was last filled, so a re-declare can tell which images are the newest — and,
   *  since the counter only rises and is never put back, which fill its content is. 0 for a
   *  buffer not filled since it was allocated or re-declared. */
  let stamps = new Float64Array(0);
  let stamp = 0;

  /** Puts buffer `slot` in `set` as its newest crossing, letting go of the oldest when it is full. */
  function file(set: number, slot: number): void {
    const held = helds[set];
    let count = counts[set];
    let at = -1;
    for (let index = 0; index < count; index++) {
      if (held[index] === slot) {
        at = index;
        break;
      }
    }
    if (at >= 0) {
      for (let index = at; index < count - 1; index++) held[index] = held[index + 1];
      held[count - 1] = slot;
      return;
    }
    if (count === limits[set]) {
      refs[held[0]]--;
      for (let index = 0; index < count - 1; index++) held[index] = held[index + 1];
      count--;
    }
    refs[slot]++;
    held[count] = slot;
    counts[set] = count + 1;
  }

  /** Whether `state` was made for the lines declared now: it can only hold what this pool holds. */
  function fits(state: CrossingCapturesState): boolean {
    let same = state.keeps.length === keeps.length && state.images.length === buffers.length;
    for (let set = 0; same && set < keeps.length; set++) same = state.keeps[set] === keeps[set];
    return same;
  }

  function assertShape(state: CrossingCapturesState): void {
    if (!fits(state)) {
      throw new RangeError('The crossing pool was re-declared since this state was made');
    }
  }

  return {
    declare(lines: readonly CrossingLines[], reserve?: CrossingReserve): void {
      const reserved = reserve === undefined ? 0 : reserve.sets;
      const reservedKeep = reserve === undefined ? 0 : reserve.keep;
      const sets = Math.max(lines.length, reserved);
      const nextOrigins = new Float64Array(sets);
      const nextPeriods = new Float64Array(sets);
      const nextLimits = new Int32Array(sets);
      const nextKeeps = new Int32Array(sets);
      for (let set = 0; set < sets; set++) {
        if (set < lines.length) {
          nextOrigins[set] = lines[set].originFrame;
          nextPeriods[set] = lines[set].periodFrames;
          nextLimits[set] = lines[set].keep;
        }
        nextKeeps[set] = Math.max(nextLimits[set], set < reserved ? reservedKeep : 0);
      }
      if (
        sameValues(nextOrigins, origins) &&
        sameValues(nextPeriods, periods) &&
        sameValues(nextLimits, limits) &&
        sameValues(nextKeeps, keeps)
      ) {
        return;
      }
      const nextCounts = new Int32Array(sets);
      const nextHelds = Array.from(nextKeeps, (keep) => new Int32Array(keep));
      const size = sets === 0 ? 0 : nextKeeps.reduce((total, keep) => total + keep, 0) + 1;

      // Images already saved stay held by every new set whose lines they lie on, newest first up to
      // that set's limit, so re-declaring the same lines costs nothing already captured. `kept[set]`
      // lists old buffer indices newest first.
      const saved = Array.from(refs.keys())
        .filter((old) => refs[old] > 0)
        .sort((a, b) => stamps[b] - stamps[a]);
      const kept = Array.from(nextLimits, (limit, set) =>
        limit === 0
          ? []
          : saved
              .filter((old) => isOnLine(nextOrigins[set], nextPeriods[set], buffers[old].frame))
              .slice(0, limit),
      );
      const retained = saved.filter((old) => kept.some((forSet) => forSet.includes(old)));

      // The retained buffers lead, then the spare ones already allocated, then new ones.
      const nextBuffers = retained.map((old) => buffers[old]);
      for (let old = 0; old < buffers.length && nextBuffers.length < size; old++) {
        if (!retained.includes(old)) nextBuffers.push(buffers[old]);
      }
      while (nextBuffers.length < size) nextBuffers.push(createImageBuffer());

      const nextRefs = new Int32Array(size);
      const nextStamps = new Float64Array(size);
      retained.forEach((old, index) => {
        nextStamps[index] = stamps[old];
      });
      kept.forEach((forSet, set) => {
        for (let index = forSet.length - 1; index >= 0; index--) {
          const slot = retained.indexOf(forSet[index]);
          nextHelds[set][nextCounts[set]++] = slot;
          nextRefs[slot]++;
        }
      });

      origins = nextOrigins;
      periods = nextPeriods;
      limits = nextLimits;
      keeps = nextKeeps;
      counts = nextCounts;
      helds = nextHelds;
      buffers = nextBuffers;
      refs = nextRefs;
      stamps = nextStamps;
    },

    take(position: number): ImageBuffer | null {
      let onLine = false;
      for (let set = 0; set < origins.length; set++) {
        if (limits[set] > 0 && isOnLine(origins[set], periods[set], position)) {
          onLine = true;
          break;
        }
      }
      if (!onLine) return null;

      let slot = -1;
      let free = -1;
      for (let index = 0; index < refs.length; index++) {
        if (refs[index] > 0) {
          if (buffers[index].frame === position) slot = index;
        } else if (free < 0) {
          free = index;
        }
      }
      if (slot < 0) slot = free;
      if (slot < 0) return null;

      for (let set = 0; set < origins.length; set++) {
        if (limits[set] > 0 && isOnLine(origins[set], periods[set], position)) file(set, slot);
      }
      buffers[slot].frame = frames(position);
      stamps[slot] = ++stamp;
      return buffers[slot];
    },

    imageAt(frame: number): ImageBuffer | null {
      for (let index = 0; index < refs.length; index++) {
        if (refs[index] > 0 && buffers[index].frame === frame) return buffers[index];
      }
      return null;
    },

    clearImages(): void {
      refs.fill(0);
      counts.fill(0);
    },

    fits,

    createState(): CrossingCapturesState {
      return {
        origins: new Float64Array(origins.length),
        periods: new Float64Array(periods.length),
        limits: new Int32Array(limits.length),
        keeps: keeps.slice(),
        counts: new Int32Array(counts.length),
        helds: helds.map((held) => new Int32Array(held.length)),
        images: buffers.map(() => createImageBuffer()),
        imageStamps: new Float64Array(buffers.length),
        refs: new Int32Array(refs.length),
      };
    },

    saveInto(target: CrossingCapturesState): void {
      assertShape(target);
      target.origins.set(origins);
      target.periods.set(periods);
      target.limits.set(limits);
      target.counts.set(counts);
      for (let set = 0; set < helds.length; set++) target.helds[set].set(helds[set]);
      target.refs.set(refs);
      for (let index = 0; index < buffers.length; index++) {
        if (refs[index] > 0 && target.imageStamps[index] !== stamps[index]) {
          copyImageBuffer(buffers[index], target.images[index]);
          target.imageStamps[index] = stamps[index];
        }
      }
    },

    restoreFrom(source: CrossingCapturesState): void {
      assertShape(source);
      origins.set(source.origins);
      periods.set(source.periods);
      limits.set(source.limits);
      counts.set(source.counts);
      for (let set = 0; set < helds.length; set++) helds[set].set(source.helds[set]);
      refs.set(source.refs);
      for (let index = 0; index < buffers.length; index++) {
        if (refs[index] > 0 && stamps[index] !== source.imageStamps[index]) {
          copyImageBuffer(source.images[index], buffers[index]);
          stamps[index] = source.imageStamps[index];
        }
      }
    },
  };
}
