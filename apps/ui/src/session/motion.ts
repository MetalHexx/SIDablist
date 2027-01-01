import type { ClipId, ClipProgress, EngineProgress, TuneFacts } from '@live-sid/core';
import type { Live } from '@live-sid/design-system';
import { lapText, timeText } from './format.js';

export interface Place {
  readonly frames: number;
  /** What is left when the length is known, else what has gone by. */
  readonly seconds: number;
  /** From 0. */
  readonly lap: number;
}

/** Where a clip is `sinceMs` after `sample` arrived. `bpm` is its deck's tempo now. */
export function placeOf(
  sample: ClipProgress,
  sinceMs: number,
  facts: TuneFacts,
  bpm: number | null,
): Place {
  const end = facts.lengthFrames;
  const run = sample.position + sample.framesPerMs * sinceMs;
  // A lap is reported as it happens, so the end of a turn holds here and never wraps.
  const frames = end === null ? run : Math.min(run, end);
  // A paused clip reports no speed: it is timed at the speed its deck would play it.
  const tempo = bpm === null || facts.bpm === null ? 1 : bpm / facts.bpm;
  const framesPerMs = sample.framesPerMs > 0 ? sample.framesPerMs : tempo / facts.frameMs;
  const counted = end === null ? frames : end - frames;
  return { frames, seconds: counted / framesPerMs / 1000, lap: sample.lap };
}

/** The time and the animation frames the motion runs on. */
export interface MotionClock {
  now(): number;
  request(frame: () => void): number;
  cancel(handle: number): void;
}

/** What is known of a loaded clip. */
interface Loaded {
  readonly facts: TuneFacts;
  /** Its deck's tempo now. */
  readonly bpm: number | null;
}

/**
 * Where every playing or paused clip is, between the engine's reports. Each clip's `position`, `time` and `lap` are the
 * same function at every call, for as long as the clip is loaded or listened to.
 */
export interface Motion {
  report(progress: EngineProgress): void;
  /** What is loaded, all of it. */
  know(clips: ReadonlyMap<ClipId, Loaded>): void;
  /** In frames. */
  position(clip: ClipId): Live<number>;
  time(clip: ClipId): Live<string>;
  lap(clip: ClipId): Live<string>;
  /** Whether the view is on screen. No frames are asked for until it is. */
  show(on: boolean): void;
  dispose(): void;
}

const PAGE_CLOCK: MotionClock = {
  now: () => performance.now(),
  request: (frame) => requestAnimationFrame(frame),
  cancel: (handle) => cancelAnimationFrame(handle),
};

interface Listener {
  readonly clip: ClipId;
  paint(place: Place, facts: TuneFacts): void;
}

interface ClipLives {
  readonly position: Live<number>;
  readonly time: Live<string>;
  readonly lap: Live<string>;
}

/** Holds a painter back until the value differs from the one it last had. */
function onChange<T>(paint: (value: T) => void): (value: T) => void {
  let last: T | undefined;
  return (value) => {
    if (value === last) return;
    last = value;
    paint(value);
  };
}

export function createMotion(clock: MotionClock = PAGE_CLOCK): Motion {
  const listeners = new Set<Listener>();
  const lives = new Map<ClipId, ClipLives>();
  let samples: ReadonlyMap<ClipId, ClipProgress> = new Map();
  let loaded: ReadonlyMap<ClipId, Loaded> = new Map();
  let arrivedAt = 0;
  let moving = false;
  let shown = false;
  let pending: number | null = null;

  function paint(listener: Listener): void {
    const sample = samples.get(listener.clip);
    const clip = loaded.get(listener.clip);
    if (sample === undefined || clip === undefined) return;
    const place = placeOf(sample, clock.now() - arrivedAt, clip.facts, clip.bpm);
    listener.paint(place, clip.facts);
  }

  function paintAll(): void {
    for (const listener of listeners) paint(listener);
  }

  /** Starts or stops the one frame loop, as there is now something to animate or not. */
  function run(): void {
    const wanted = shown && moving && listeners.size > 0;
    if (wanted && pending === null) pending = clock.request(tick);
    else if (!wanted && pending !== null) {
      clock.cancel(pending);
      pending = null;
    }
  }

  function tick(): void {
    pending = null;
    paintAll();
    run();
  }

  function forget(clip: ClipId): void {
    if (loaded.has(clip)) return;
    for (const listener of listeners) if (listener.clip === clip) return;
    lives.delete(clip);
  }

  /** A `Live` over what `read` takes from a clip's place. `through` wraps each subscriber's painter. */
  function live<T>(
    clip: ClipId,
    read: (place: Place, facts: TuneFacts) => T,
    through: (paint: (value: T) => void) => (value: T) => void = (painter) => painter,
  ): Live<T> {
    return (painter) => {
      const next = through(painter);
      const listener: Listener = { clip, paint: (place, facts) => next(read(place, facts)) };
      listeners.add(listener);
      paint(listener);
      run();
      return () => {
        listeners.delete(listener);
        forget(clip);
        run();
      };
    };
  }

  function livesOf(clip: ClipId): ClipLives {
    let found = lives.get(clip);
    if (found === undefined) {
      found = {
        position: live(clip, (place) => place.frames),
        time: live(
          clip,
          (place, facts) => timeText(place.seconds, facts.lengthFrames !== null),
          onChange,
        ),
        lap: live(clip, (place, facts) => lapText(place.lap, facts), onChange),
      };
      lives.set(clip, found);
    }
    return found;
  }

  return {
    report(progress) {
      arrivedAt = clock.now();
      samples = new Map(progress.clips.map((sample) => [sample.clip, sample]));
      moving = progress.clips.some((sample) => sample.framesPerMs > 0);
      paintAll();
      run();
    },
    know(clips) {
      // Copied: the caller may keep filling its map.
      loaded = new Map(clips);
      for (const clip of lives.keys()) forget(clip);
      // A paused clip's time follows its deck's tempo, with no report to say so.
      paintAll();
    },
    position: (clip) => livesOf(clip).position,
    time: (clip) => livesOf(clip).time,
    lap: (clip) => livesOf(clip).lap,
    show(on) {
      shown = on;
      run();
    },
    dispose() {
      listeners.clear();
      lives.clear();
      run();
    },
  };
}
