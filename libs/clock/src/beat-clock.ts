/** Beats in a bar. Beat 0 starts a bar, and every line is counted from it. */
export const BEATS_PER_BAR = 4;

/** What a change to the clock moved. */
export type BeatClockChange = 'tempo' | 'beat' | 'lead';

/**
 * What the source leading a clock drives it through. A tempo that is not finite and above 0, and a
 * beat or moment that is not finite, are ignored.
 */
export interface TempoLead {
  /** False once another source took the lead; the calls below then do nothing. */
  readonly leading: boolean;
  /**
   * Runs at `bpm` from `atMs` on; the beat carries on unbroken. Drops every change made for
   * `atMs` or later.
   */
  setTempo(bpm: number, atMs: number): void;
  /**
   * Names the beat that falls at `atMs`, at the tempo last set: the one way the beat moves. Drops
   * every change made for `atMs` or later.
   *
   * A beat numbered below the placed one is still answered from what came before it, so place the
   * beat at or before the earliest moment you will ask about: "beat -0.4 now", never "beat 0 in
   * 200 ms".
   */
  placeBeat(beat: number, atMs: number): void;
}

/**
 * A tempo, a beat and a bar. It reads no time: every moment is handed to it, in milliseconds on
 * whatever timeline the caller keeps.
 */
export interface BeatClock {
  /** The tempo last set, whether or not its moment has come. */
  readonly bpm: number;
  /** The source holding the lead, or null before any has taken it. */
  readonly leader: string | null;
  /** Gives `source` the lead, taking it from whoever held it. */
  takeLead(source: string): TempoLead;
  /** The beat at `ms`, fractional. */
  beatAt(ms: number): number;
  /** The moment `beat` falls. */
  timeOf(beat: number): number;
  /** The tempo running at `ms`. */
  bpmAt(ms: number): number;
  /** The first beat at or after `atMs` that is a whole multiple of `beats`, which is above 0. */
  nextLine(atMs: number, beats: number): number;
  /** Calls `listener` within each call that changes the clock. Returns the unsubscribe. */
  onChange(listener: (change: BeatClockChange) => void): () => void;
}

const DEFAULT_BPM = 120;
const MS_PER_MINUTE = 60_000;
/** Stretches kept. A tempo dragged 50 times a second, changes 60 ms ahead, has 4 in flight. */
const STRETCHES = 16;
/** A beat this little above a line is on it: what a double loses on the way through the map. */
const LINE_TOLERANCE_BEATS = 1e-6;

const isTempo = (bpm: number): boolean => Number.isFinite(bpm) && bpm > 0;

/** A clock at `bpm` (120 unless given a usable one), with beat 0 at 0 ms and no leader. */
export function createBeatClock(options?: { readonly bpm?: number }): BeatClock {
  // The map: stretches in order of their starting moment, each running at one tempo from a moment
  // and a beat. All of it lives in typed arrays because a fractional number held in a captured
  // variable is boxed afresh on every write, and a tempo change must not allocate.
  const startMs = new Float64Array(STRETCHES);
  const startBeat = new Float64Array(STRETCHES);
  const tempo = new Float64Array(STRETCHES);
  let count = 1;
  const initialBpm = options?.bpm;
  tempo[0] = initialBpm !== undefined && isTempo(initialBpm) ? initialBpm : DEFAULT_BPM;

  let leader: string | null = null;
  let turns = 0;
  // Replaced rather than mutated, so a listener may subscribe or unsubscribe while being called.
  let listeners: readonly ((change: BeatClockChange) => void)[] = [];

  const emit = (change: BeatClockChange): void => {
    // Indexed, so that telling the listeners allocates no iterator on a tempo change.
    const called = listeners;
    const size = called.length;
    for (let i = 0; i < size; i++) {
      called[i](change);
    }
  };

  const stretchAtMs = (ms: number): number => {
    let i = count - 1;
    while (i > 0 && startMs[i] > ms) i--;
    return i;
  };

  const beatAt = (ms: number): number => {
    const i = stretchAtMs(ms);
    return startBeat[i] + ((ms - startMs[i]) * tempo[i]) / MS_PER_MINUTE;
  };

  /** Drops every stretch starting at or after `atMs`, then starts one there. */
  const startStretch = (atMs: number, beat: number, bpm: number): void => {
    while (count > 0 && startMs[count - 1] >= atMs) count--;
    if (count === STRETCHES) {
      startMs.copyWithin(0, 1);
      startBeat.copyWithin(0, 1);
      tempo.copyWithin(0, 1);
      count--;
    }
    startMs[count] = atMs;
    startBeat[count] = beat;
    tempo[count] = bpm;
    count++;
  };

  const setTempo = (bpm: number, atMs: number): void => {
    if (!isTempo(bpm) || !Number.isFinite(atMs)) return;
    startStretch(atMs, beatAt(atMs), bpm);
    emit('tempo');
  };

  const placeBeat = (beat: number, atMs: number): void => {
    if (!Number.isFinite(beat) || !Number.isFinite(atMs)) return;
    startStretch(atMs, beat, tempo[count - 1]);
    emit('beat');
  };

  return {
    get bpm() {
      return tempo[count - 1];
    },
    get leader() {
      return leader;
    },
    takeLead(source) {
      const turn = ++turns;
      leader = source;
      const lead: TempoLead = {
        get leading() {
          return turn === turns;
        },
        setTempo(bpm, atMs) {
          if (turn === turns) setTempo(bpm, atMs);
        },
        placeBeat(beat, atMs) {
          if (turn === turns) placeBeat(beat, atMs);
        },
      };
      emit('lead');
      return lead;
    },
    beatAt,
    timeOf(beat) {
      let i = count - 1;
      while (i > 0 && startBeat[i] > beat) i--;
      return startMs[i] + ((beat - startBeat[i]) * MS_PER_MINUTE) / tempo[i];
    },
    bpmAt(ms) {
      return tempo[stretchAtMs(ms)];
    },
    nextLine(atMs, beats) {
      // Adding 0 turns the -0 that rounding up a small negative gives into 0.
      return Math.ceil((beatAt(atMs) - LINE_TOLERANCE_BEATS) / beats) * beats + 0;
    },
    onChange(listener) {
      listeners = [...listeners, listener];
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        const at = listeners.indexOf(listener);
        listeners = [...listeners.slice(0, at), ...listeners.slice(at + 1)];
      };
    },
  };
}
