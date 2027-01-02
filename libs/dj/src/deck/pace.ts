import { inGridSpan, type HeldGrid } from '@sidablist/analysis';
import type { BeatClock } from '@sidablist/clock';
import type { SidPlayer } from '@sidablist/core';
import {
  CLOCK_INTERVAL_US,
  CLOCK_TICKS,
  HAND_UP,
  JUMP,
  NUDGE,
  PACE_ALIGN_DUE,
  PACE_ANCHOR_BEAT,
  PACE_ANCHOR_TICK,
  PACE_BPM,
  PACE_CYCLES,
  PACE_FOLLOWING,
  PACE_HOLD_TEMPO,
  PACE_INTERVAL_US,
  PACE_MAP,
  PACE_RATIO,
  PACE_SHIFT,
  PACE_STEP,
  SPEED,
  type DeckState,
} from './deck-state.js';
import type { DrivenClock } from './driven-clock.js';
import { effectiveTempo } from './tempo.js';

/**
 * How the tune's beats sit on the clock's: a beat of the tune takes two of the clock's (`half`), one,
 * or half of one (`double`).
 */
export type TempoRatio = 'half' | 'normal' | 'double';

/** The clock's beats to one of the tune's, by ratio. */
export const CLOCK_BEATS: Readonly<Record<TempoRatio, number>> = {
  half: 2,
  normal: 1,
  double: 0.5,
};

/** The most cycles an align spends running forward; past it the deck waits for the next beat. */
const MAX_ALIGN_CYCLES = 150_000;
/** Float noise: in beats, and as a share of a tempo or an interval. */
const TOLERANCE = 1e-9;
const US_PER_MINUTE = 60e6;
const RELEASE = { release: true } as const;

/** What a deck's pace asks of the deck. */
export interface PaceHost {
  /** The tune frame an align may not run up to: where the tune ends, or Infinity. */
  endFrame(): number;
  warn(message: string): void;
}

/**
 * A deck's pace: whether a beat clock gives its due times, at what tempo, and how it is brought onto
 * that clock's beat. A deck never told to follow or align is left alone.
 *
 * A following deck's due times come from the clock's beats (`DrivenClock`), so a tick moves on by one
 * `step` of beats: the clock's beats to one of the tune's, over the grid's beat length. It holds the
 * beat, aligning by itself whenever something moved the playhead or the beat, or only the tempo.
 * Where the tempo asks for a speed a deck cannot play at, it runs at its own speed at that limit
 * until the tempo is back within reach. Outside the grid's span there is no beat.
 *
 * An align runs the tune forward in silence when it is behind the beat and waits when it is ahead,
 * whichever is nearer.
 *
 * Calls are made between ticks, before the restore point is saved: from a change the deck logged
 * (`Deck.repace`) or from what a tick showed. What it decides from lives in `DeckState`, but for the
 * count of the clock's changes, which a rewind must not undo.
 */
export class DeckPace {
  /** How often the clock's map has changed, and how far its beats have been moved in all. */
  private maps = 0;
  private moved = 0;
  /** The first answers of the logged change being made; null outside one. */
  private answers: { mark: number } | null = null;

  constructor(
    private readonly player: SidPlayer,
    private readonly state: DeckState,
    private readonly driven: DrivenClock,
    private readonly beats: BeatClock | null,
    private readonly host: PaceHost,
  ) {}

  /** Whether the deck is told to follow the clock, held at a limit or not. */
  get following(): boolean {
    return this.state.cells[PACE_FOLLOWING] === 1;
  }

  /** What a following deck holds: the beat, or the tempo alone. */
  get hold(): 'beat' | 'tempo' {
    return this.state.cells[PACE_HOLD_TEMPO] === 1 ? 'tempo' : 'beat';
  }
  set hold(hold: 'beat' | 'tempo') {
    this.state.cells[PACE_HOLD_TEMPO] = hold === 'tempo' ? 1 : 0;
    // An align still owed is not made by a deck that no longer holds the beat.
    if (hold === 'tempo') this.state.cells[PACE_ALIGN_DUE] = 0;
  }

  /** The beat grid the deck follows on. With none it cannot follow, and a following deck stops. */
  get grid(): HeldGrid | null {
    return this.state.paceGrid;
  }
  set grid(grid: HeldGrid | null) {
    this.state.paceGrid = grid;
    if (grid === null) this.own();
    else this.stepChanged(grid);
  }

  /** How the tune's beats sit on the clock's. */
  get ratio(): TempoRatio {
    const clockBeats = this.state.cells[PACE_RATIO];
    return clockBeats === 2 ? 'half' : clockBeats === 1 ? 'normal' : 'double';
  }
  set ratio(ratio: TempoRatio) {
    this.state.cells[PACE_RATIO] = CLOCK_BEATS[ratio];
    const grid = this.state.paceGrid;
    if (grid !== null) this.stepChanged(grid);
  }

  /** Follows the clock from the next frame on, which falls due at its beat `beatAtNextFrame`. */
  follow(beatAtNextFrame: number): void {
    const grid = this.state.paceGrid;
    if (this.beats === null || grid === null || !Number.isFinite(beatAtNextFrame)) {
      this.host.warn('cannot follow without a beat clock, a grid and a beat');
      return;
    }
    // Kept as a distance from the next frame, which a re-render finds again in the clock's count,
    // however its beats were moved since.
    let beat = beatAtNextFrame;
    const answers = this.answers;
    if (answers !== null) {
      const here = this.beats.beatAt(this.driven.nextDueMs);
      if (Number.isNaN(answers.mark)) answers.mark = beat - here;
      else beat = here + answers.mark;
    }
    const cells = this.state.cells;
    cells[PACE_FOLLOWING] = 1;
    this.anchor(beat, this.stepOf(grid));
    this.driven.retime();
    cells[PACE_INTERVAL_US] = 0;
    if (this.driven.started) this.followTempo(this.beats, grid);
  }

  /**
   * Runs on the deck's own speed from the next frame on: at `speed` when one is named, and otherwise
   * the speed it has, until told another.
   */
  own(speed?: number): void {
    const cells = this.state.cells;
    cells[PACE_FOLLOWING] = 0;
    cells[PACE_STEP] = 0;
    cells[PACE_ALIGN_DUE] = 0;
    if (speed !== undefined) this.setSpeed(speed);
  }

  /**
   * Brings the next frame onto the nearest beat, once. A deck that cannot be moved yet (not playing,
   * or under the hand) does it when it can. With `line`, a tune short of its first beat is brought,
   * however far, to where that beat falls on the clock's beat `line`; one that cannot be moved yet
   * goes to the nearest beat. Without `release`, a run forward lets the voices sound on through it.
   */
  align(line = Number.NaN, release = true): void {
    this.state.cells[PACE_ALIGN_DUE] = 1;
    if (this.driven.started) this.alignNow(release, line);
  }

  /**
   * How far the next frame is from the nearest beat, in the clock's beats, above 0 when the tune is
   * ahead. Null with no beat: no clock or grid, a stopped clock, or outside the grid's span. A deck
   * held at a limit is never closer than a frame, as it drifts across beats and is on none.
   */
  offBeat(): number | null {
    const grid = this.state.paceGrid;
    if (this.beats === null || grid === null || !this.driven.started) return null;
    const position = this.player.getPosition();
    if (!inGridSpan(grid, position)) return null;
    const off = this.offset(grid, position, this.beats.beatAt(this.driven.nextDueMs));
    const frame = this.stepOf(grid);
    const limited = this.following && this.state.cells[PACE_STEP] === 0;
    if (limited && Math.abs(off) <= frame / 2) return off < 0 ? -frame : frame;
    return off;
  }

  // ---------------------------------------------------------------------------------------------
  // What the deck calls

  /**
   * Makes a logged change. `answers.mark`, NaN until the change is first made, is where it keeps
   * what a re-render has to find again.
   */
  make(change: (pace: DeckPace) => void, answers: { mark: number }): void {
    this.answers = answers;
    try {
      change(this);
    } finally {
      this.answers = null;
    }
  }

  /**
   * What a tick showed. `before` is where the playhead stood as the tick began and `last` where the
   * tick before left it. A lap or a jump is judged once its gate-off has gone: a tick that moved
   * nothing was that gate-off.
   */
  afterTick(before: number, last: number): void {
    const beats = this.beats;
    if (beats === null) return;
    const state = this.state;
    const cells = state.cells;
    const position = this.player.getPosition();
    const ran = position !== before;
    // Not in varispeed, which makes no play call: a rewind could not give the same cost again.
    if (ran && !this.player.getSnapshot().tempo.varispeed) {
      cells[PACE_CYCLES] = this.player.lastCallCycles;
    }
    // A lap or a hand-off inside this tick: its gate-off has still to go.
    const lapped = ran && position !== before + 1;
    const grid = state.paceGrid;
    if (cells[PACE_FOLLOWING] === 1 && grid !== null) {
      this.followTempo(beats, grid);
      const moved = lapped || before !== last || state.handState !== HAND_UP;
      const entered = !moved && ran && !inGridSpan(grid, before) && inGridSpan(grid, position);
      // Held at a limit, the deck is on its own speed and is left where it is.
      const holdsBeat = cells[PACE_STEP] > 0 && cells[PACE_HOLD_TEMPO] === 0;
      if (holdsBeat && (moved || entered)) cells[PACE_ALIGN_DUE] = 1;
    }
    if (cells[PACE_ALIGN_DUE] === 1 && !lapped) this.alignNow(ran);
  }

  /**
   * The deck's clock has started. The beats that passed while it stood are not made up: a following
   * deck is anchored at the first due time and, holding the beat, aligned.
   */
  started(): void {
    const beats = this.beats;
    if (beats === null) return;
    const cells = this.state.cells;
    const grid = this.state.paceGrid;
    if (cells[PACE_FOLLOWING] === 1 && grid !== null) {
      // The step carries over, and with the rate last seen: a tune begun again may play at another.
      const step = cells[PACE_STEP] > 0 ? cells[PACE_STEP] : this.stepOf(grid);
      this.anchor(beats.beatAt(this.driven.nextDueMs), step);
      this.followTempo(beats, grid);
      if (cells[PACE_STEP] > 0 && cells[PACE_HOLD_TEMPO] === 0) cells[PACE_ALIGN_DUE] = 1;
    }
    // Nothing sounds at a start, so a run forward needs no gate-off ahead of it.
    if (cells[PACE_ALIGN_DUE] === 1) this.alignNow(false);
  }

  /**
   * The deck skipped to its next due time after a stall: a paced deck is anchored there and, holding
   * the beat, aligned. False for a deck no clock paces, which nothing here changed.
   */
  stalled(): boolean {
    const cells = this.state.cells;
    if (this.beats === null || !(cells[PACE_STEP] > 0)) return false;
    this.anchor(this.beats.beatAt(this.driven.nextDueMs), cells[PACE_STEP]);
    if (cells[PACE_HOLD_TEMPO] === 0) this.align();
    return true;
  }

  /** The clock's beat was moved: a following deck that holds the beat goes after it. */
  beatMoved(): void {
    const cells = this.state.cells;
    if (cells[PACE_STEP] > 0 && cells[PACE_HOLD_TEMPO] === 0) this.align();
  }

  /**
   * The clock's map changed. A new tempo has the next due time worked out again; a moved beat leaves
   * it where it is and gives the anchor the new count there.
   */
  mapChanged(change: 'tempo' | 'beat'): void {
    const beats = this.beats;
    if (beats === null) return;
    const cells = this.state.cells;
    this.maps++;
    // A stopped deck has no next frame to keep, and is anchored again as it starts.
    if (cells[PACE_STEP] > 0 && this.driven.started) {
      if (change === 'beat') {
        const by = beats.beatAt(this.driven.nextDueMs) - this.driven.nextBeat;
        this.moved += by;
        cells[PACE_ANCHOR_BEAT] += by;
      } else {
        this.driven.retime();
      }
    }
    this.stamp();
  }

  /** A restore point was put back: its anchor is brought to the clock's map as it is now. */
  restored(): void {
    const cells = this.state.cells;
    if (cells[PACE_MAP] === this.maps) return;
    if (cells[PACE_STEP] > 0) {
      cells[PACE_ANCHOR_BEAT] += this.moved - cells[PACE_SHIFT];
      this.driven.retime();
    }
    this.stamp();
  }

  /** The tune that was paced is gone, and with it the grid and what the deck was told. */
  reset(): void {
    const cells = this.state.cells;
    this.own();
    cells[PACE_HOLD_TEMPO] = 0;
    cells[PACE_RATIO] = 1;
    cells[PACE_CYCLES] = 0;
    this.state.paceGrid = null;
  }

  // ---------------------------------------------------------------------------------------------

  /** The clock beats one play call takes inside the grid's span. */
  private stepOf(grid: HeldGrid): number {
    return this.state.cells[PACE_RATIO] / grid.beatFrames;
  }

  /** The clock beat the next frame falls on. */
  private nextBeat(beats: BeatClock): number {
    return this.state.cells[PACE_STEP] > 0
      ? this.driven.nextBeat
      : beats.beatAt(this.driven.nextDueMs);
  }

  /** Counts the due times from the next frame on: it falls on `beat`, each tick `step` further. */
  private anchor(beat: number, step: number): void {
    const cells = this.state.cells;
    cells[PACE_ANCHOR_BEAT] = beat;
    cells[PACE_ANCHOR_TICK] = cells[CLOCK_TICKS];
    cells[PACE_STEP] = step;
    this.stamp();
  }

  /** Marks the anchor as made in the clock's map as it is now. */
  private stamp(): void {
    this.state.cells[PACE_MAP] = this.maps;
    this.state.cells[PACE_SHIFT] = this.moved;
  }

  /** Puts the next frame due on the clock's `beat`. */
  private dueAt(beats: BeatClock, beat: number): void {
    const step = this.state.cells[PACE_STEP];
    if (step > 0) {
      this.anchor(beat, step);
      this.driven.retime();
    } else {
      this.driven.skipTo(beats.timeOf(beat));
    }
  }

  /** The grid or the ratio changed: a following deck takes the new step from the next frame on. */
  private stepChanged(grid: HeldGrid): void {
    const beats = this.beats;
    const cells = this.state.cells;
    if (beats === null || cells[PACE_FOLLOWING] !== 1) return;
    if (cells[PACE_STEP] > 0) this.anchor(this.nextBeat(beats), this.stepOf(grid));
    cells[PACE_INTERVAL_US] = 0;
    if (this.driven.started) this.followTempo(beats, grid);
  }

  /**
   * Keeps a following deck at the speed the clock's tempo asks for at its next frame, or at the limit
   * it is past. Does nothing while neither the tempo, the tune's rate nor the step has changed.
   */
  private followTempo(beats: BeatClock, grid: HeldGrid): void {
    const state = this.state;
    const cells = state.cells;
    /** The tune's own µs between play calls, whatever the deck's speed. */
    const interval =
      cells[CLOCK_INTERVAL_US] * effectiveTempo(state.speed, state.nudge, state.jump);
    const bpm = beats.bpmAt(this.driven.nextDueMs);
    const perCall = this.stepOf(grid);
    const paced = cells[PACE_STEP];
    const inSpan = inGridSpan(grid, this.player.getPosition());
    const seen = cells[PACE_INTERVAL_US];
    const rateMoved = seen > 0 && Math.abs(interval - seen) > interval * TOLERANCE;
    const stepStands = !inSpan || paced === 0 || paced === perCall;
    if (seen > 0 && !rateMoved && stepStands && bpm === cells[PACE_BPM]) return;

    // Outside the span the step scales with the tune's rate, so the speed heard stays.
    let step = perCall;
    if (!inSpan && paced > 0) step = rateMoved ? (paced * interval) / seen : paced;
    const speed = (interval * bpm) / (step * US_PER_MINUTE);
    const held = effectiveTempo(speed, 0, 0);
    if (Math.abs(held - speed) <= speed * TOLERANCE) {
      if (step !== paced) this.anchor(this.nextBeat(beats), step);
      // Back within reach after running at a limit.
      if (paced === 0 && cells[PACE_HOLD_TEMPO] === 0) cells[PACE_ALIGN_DUE] = 1;
      this.setSpeed(speed);
    } else {
      cells[PACE_STEP] = 0;
      cells[PACE_ALIGN_DUE] = 0;
      this.setSpeed(held);
    }
    cells[PACE_BPM] = bpm;
    cells[PACE_INTERVAL_US] = interval;
  }

  /** Makes `speed` the deck's tempo, with no nudge or jump on it. */
  private setSpeed(speed: number): void {
    const state = this.state;
    const before = effectiveTempo(state.speed, state.nudge, state.jump);
    state.cells[SPEED] = speed;
    state.cells[NUDGE] = 0;
    state.cells[JUMP] = 0;
    if (speed !== before) this.player.setTempo(speed);
  }

  /**
   * How far the tune's beat at frame `position` is ahead of the clock's `beat`, to the nearest beat,
   * which at `double` is every half of one.
   */
  private offset(grid: HeldGrid, position: number, beat: number): number {
    const grain = Math.min(this.state.cells[PACE_RATIO], 1);
    const apart = (position - grid.beatOneFrame) * this.stepOf(grid) - beat;
    return apart - grain * Math.round(apart / grain);
  }

  /**
   * Makes the align that is owed, unless the deck cannot be moved now. `release` gates the voices off
   * ahead of a run forward, for an align no lap or jump has just done that for.
   */
  private alignNow(release: boolean, line = Number.NaN): void {
    const state = this.state;
    const cells = state.cells;
    const player = this.player;
    if (state.handState !== HAND_UP || player.getSnapshot().transport !== 'playing') return;
    cells[PACE_ALIGN_DUE] = 0;
    const beats = this.beats;
    const grid = state.paceGrid;
    const position = player.getPosition();
    if (beats === null || grid === null || !inGridSpan(grid, position)) return;

    const frame = this.stepOf(grid);
    const grain = Math.min(cells[PACE_RATIO], 1);
    const beat = this.nextBeat(beats);
    const toLine = !Number.isNaN(line);
    let off = toLine
      ? this.offsetToLine(grid, position, beat, line)
      : this.offset(grid, position, beat);
    // Exactly half way waits.
    if (!toLine && off <= TOLERANCE - grain / 2) off += grain;
    if (off >= -frame / 2) {
      this.dueAt(beats, beat + off);
      return;
    }
    // The gate-off ahead of the frames run to takes a tick, so they play one step later.
    const lead = release ? frame : 0;
    const count = Math.round((lead - off) / frame);
    // Before a run's first tick none is saved, and the engine's own is the latest.
    const cycles = cells[PACE_CYCLES] || player.lastCallCycles;
    if (count * cycles > MAX_ALIGN_CYCLES || position + count >= this.host.endFrame()) {
      // Waits instead, for the first beat of the grid still to come.
      this.dueAt(beats, beat + off + grain * Math.ceil(-off / grain));
      return;
    }
    player.runSilently(count, release ? RELEASE : undefined);
    // From where the run ended: a lap inside it moves the tune other than by the count.
    const ended = player.getPosition();
    const left = toLine
      ? this.offsetToLine(grid, ended, beat + lead, line)
      : this.offset(grid, ended, beat + lead);
    this.dueAt(beats, beat + left);
  }

  /** As `offset`, but all the way to the beat `line` for the tune's first. */
  private offsetToLine(grid: HeldGrid, position: number, beat: number, line: number): number {
    const firstBeat = grid.beatOneFrame % grid.beatFrames;
    return line + (position - firstBeat) * this.stepOf(grid) - beat;
  }
}
