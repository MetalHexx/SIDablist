/**
 * The starts that wait: for their tunes to open, and then for the moment each deck's tune has to
 * come in for its first beat to fall on the start's line.
 */

import { inGridSpan, type HeldGrid } from '@sidablist/analysis';
import type { BeatClock } from '@sidablist/clock';
import type { TimeSource } from '@sidablist/core';
import { LET_GO_MS } from '../deck/deck.js';
import { CLOCK_BEATS } from '../deck/pace.js';
import type { StartFrom, TempoRatio } from './commands.js';
import type { NextTune } from './heard.js';
import type { Beat, TempoDesk, TempoSlot, TuneTempo } from './tempo-desk.js';

/** Float noise, in beats and in tune frames. */
const TOLERANCE = 1e-6;
/** Float noise in a moment: a start this little behind now is not late. */
const TIME_TOLERANCE_MS = 1e-3;
const MS_PER_MINUTE = 60_000;
/**
 * How far under the longest lead-in the first sound of a mix places its beat. The clock answers for a
 * beat below a placed one from the old count, and a pace's own arithmetic may come out a hair under.
 */
const PLACING_SLACK_BEATS = 1e-9;

/** The tune frames from a tune's top to its first beat, always under a beat. */
const leadInFrames = (grid: HeldGrid): number => grid.beatOneFrame % grid.beatFrames;

/** The tune's first beat at or after tune frame `frame`, as a tune frame, unrounded. */
export function beatFrom(grid: HeldGrid, frame: number): number {
  const leadIn = leadInFrames(grid);
  const beats = Math.ceil((frame - leadIn) / grid.beatFrames - TOLERANCE);
  return leadIn + Math.max(0, beats) * grid.beatFrames;
}

/** How long one frame of the tune lasts at its own speed, in milliseconds. */
const frameMs = (beat: Beat): number => MS_PER_MINUTE / (beat.bpm * beat.grid.beatFrames);

/** The part of `beats` past the last whole multiple of `grain`: the place in the beat. */
const placeIn = (beats: number, grain: number): number =>
  beats - grain * Math.floor(beats / grain + TOLERANCE);

/** Where a deck's waiting start stands: when its tune is due to come in, and on what. */
export class StartPlan {
  /** When its first frame is due, on the `TimeSource` timeline. */
  startMs = Number.NaN;
  /** The clock beat that frame falls on, which a following tune's pace is anchored to. */
  beat = Number.NaN;
  /** The tune frame it comes in at; 0 for its top, and for one carried on from where it is held. */
  entry = 0;
  /**
   * The clock beat it waits for: the one its first beat is to fall on, or for a tune carried on the
   * one it is due on. NaN for one that waits for none.
   */
  line = Number.NaN;
  /** Whether `line` is the one its first beat falls on, which `started` names. */
  onLine = false;
  /** When `line` falls as heard; null with none, and until every tune of the start is ready. */
  lineAtMs: number | null = null;
}

/** What the starts read and keep of one deck of the mix. */
export interface StartSlot extends TempoSlot {
  readonly next: NextTune | null;
  /** The tempo of the readied tune, once it has opened. */
  readonly readied: TuneTempo | null;
  readonly heard: TempoSlot['heard'] & { lineMoved(clock: BeatClock, nowMs: number): void };
  /** The start the deck is waiting in; null with none. */
  waiting: StartFrom | null;
  readonly plan: StartPlan;
}

/** What the starts ask of the desk that holds them. */
export interface StartHost<S> {
  /**
   * Starts `slot`, which no longer waits, as its plan says. With `brings`, a leading deck that does
   * not follow brings its tune's speed with it.
   */
  fire(slot: S, from: StartFrom, brings: boolean): void;
  warn(message: string): void;
}

/** The decks of one start that still wait. */
interface Group<S> {
  readonly members: S[];
  /** The line is the next whole multiple of this many beats; 0: at once. */
  readonly beats: number;
  readonly keepTempo: boolean;
  /** Whether it is the first sound of the mix, which the clock's beats were numbered from. */
  first: boolean;
  /** The beat its first beats line up on; NaN until chosen, and for a start at once. */
  line: number;
  /** `TempoDesk.revision` its plans were made at; -1 has them made again. */
  revision: number;
}

/**
 * The waiting starts of the mix. A start waits until every tune it starts is ready. Then each deck
 * has a plan, made again whenever the desk changes, and is handed to its take-over once it is within
 * its lookahead and one frame of the tune it takes over from. Nothing ever starts late: a line that
 * can no longer be made gives way to the next.
 *
 * With no deck playing that does not stand apart, a start does not wait: it is the first sound of
 * the mix, and the clock's beats are numbered so that its line is beat 0. Whether a start already
 * waiting has become that is judged by `run` alone, never inside the command that made the silence.
 */
export class StartDesk<S extends StartSlot> {
  private readonly groups: Group<S>[] = [];
  /** `TempoDesk.revision` the lines of the starts already made were last moved at. */
  private movedAt = -1;

  constructor(
    private readonly time: TimeSource,
    private readonly tempo: TempoDesk<S>,
    private readonly decks: () => readonly S[],
    private readonly host: StartHost<S>,
  ) {}

  /** Whether any start still waits. */
  get waiting(): boolean {
    return this.groups.length > 0;
  }

  /**
   * Whether the first sound of the mix is still coming in. The lead is not settled until it has: the
   * deck appointed to it may be one still to start.
   */
  get gathering(): boolean {
    for (const group of this.groups) if (group.first) return true;
    return false;
  }

  /** The shortest lookahead among the waiting decks, which the wake has to keep to; else Infinity. */
  shortestLookaheadMs(): number {
    let shortest = Number.POSITIVE_INFINITY;
    for (const group of this.groups) {
      for (const slot of group.members) {
        shortest = Math.min(shortest, slot.output?.lookaheadMs ?? shortest);
      }
    }
    return shortest;
  }

  /** Puts the decks named into one waiting start, and starts at once what can be. */
  add(
    picked: readonly { readonly slot: S; readonly from: StartFrom }[],
    beats: number,
    keepTempo: boolean,
  ): void {
    const group: Group<S> = {
      members: [],
      beats,
      keepTempo,
      first: false,
      line: Number.NaN,
      revision: -1,
    };
    for (const { slot, from } of picked) {
      this.leave(slot);
      slot.waiting = from;
      slot.plan.lineAtMs = null;
      group.members.push(slot);
    }
    this.groups.push(group);
    this.settle(group, true);
  }

  /** Takes a deck out of the start it waits in. */
  leave(slot: S): void {
    const group = this.groupOf(slot);
    if (group === undefined) return;
    slot.waiting = null;
    group.members.splice(group.members.indexOf(slot), 1);
    if (group.members.length === 0) this.remove(group);
    else group.revision = -1;
  }

  /** The tune readied on `slot` has opened or failed, which a start may have waited for. */
  opened(slot: S): void {
    const group = this.groupOf(slot);
    if (group === undefined || slot.waiting !== 'next') return;
    this.reopen(group);
    this.settle(group, true);
  }

  /** Has every plan made again, after a change the tempo desk does not count. */
  invalidate(): void {
    for (const group of this.groups) group.revision = -1;
  }

  clear(): void {
    this.groups.length = 0;
  }

  /**
   * Each wake, before the decks render: moves what a tempo change moved, sets off what silence has
   * freed and hands every deck that is due to its take-over. Allocates nothing while nothing changed.
   */
  run(): void {
    this.moveLines();
    if (this.groups.length === 0) return;
    if (this.silent()) this.gather();
    for (let i = 0; i < this.groups.length;) {
      const group = this.groups[i];
      this.settle(group, false);
      if (this.groups[i] === group) i++;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // A start

  /**
   * Leaves out of `group` what failed to open and, once the rest is ready, plans it and starts what
   * is due. `judge` lets a start into silence go at once, which a command may only for its own.
   */
  private settle(group: Group<S>, judge: boolean): void {
    const members = group.members;
    for (let i = members.length - 1; i >= 0; i--) {
      const slot = members[i];
      if (slot.waiting === 'next' && slot.next?.state === 'failed') {
        this.host.warn(`dj: left deck ${slot.id} out of a start: its tune failed to open`);
        this.leave(slot);
      }
    }
    if (members.length === 0) return;
    if (!this.ready(group)) {
      this.reopen(group);
      return;
    }
    const nowMs = this.time.now();
    if (judge && !group.first && this.silent()) this.firstSound(group);
    this.plan(group, nowMs);
    this.fireDue(group, nowMs);
  }

  private ready(group: Group<S>): boolean {
    for (const slot of group.members) {
      if (slot.waiting === 'next' && slot.next?.state !== 'ready') return false;
    }
    return true;
  }

  /** A tune of `group` is not the one it was planned with: its line is chosen again once ready. */
  private reopen(group: Group<S>): void {
    group.first = false;
    group.line = Number.NaN;
    group.revision = -1;
    for (const slot of group.members) slot.plan.lineAtMs = null;
  }

  private fireDue(group: Group<S>, nowMs: number): void {
    const members = group.members;
    for (let i = 0; i < members.length;) {
      const slot = members[i];
      const within = (slot.output?.lookaheadMs ?? 0) + slot.mix.soundingFrameMs;
      const from = slot.waiting;
      if (from === null || slot.plan.startMs - nowMs > within) {
        i++;
        continue;
      }
      members.splice(i, 1);
      slot.waiting = null;
      this.host.fire(slot, from, !group.first && !group.keepTempo);
      // A leader taking over may have moved the clock under those still to go.
      if (i < members.length) this.plan(group, nowMs);
    }
    if (members.length === 0) this.remove(group);
  }

  // ---------------------------------------------------------------------------------------------
  // The first sound of the mix

  /** With everything silent, every start that is ready happens at once, as one. */
  private gather(): void {
    let into: Group<S> | undefined;
    for (let i = 0; i < this.groups.length; i++) {
      const group = this.groups[i];
      if (group.first || !this.ready(group)) continue;
      if (into === undefined) {
        into = group;
        continue;
      }
      into.members.push(...group.members);
      this.groups.splice(i--, 1);
    }
    if (into !== undefined) this.firstSound(into);
  }

  /**
   * Gives the mix its beat from the first deck of `group` with one, and with `auto-lead` on and no
   * `keepTempo` its tempo too. The line is beat 0, as far off as the longest lead-in needs. The beat
   * is placed at now, with a number below 0, and not at the moment of beat 0: the clock answers for
   * a time before a placement from the old count. With no beat among them all start now.
   */
  private firstSound(group: Group<S>): void {
    group.first = true;
    group.line = Number.NaN;
    group.revision = -1;
    const giver = group.members.find((slot) => !slot.apart && this.beatOf(slot) !== null);
    if (giver === undefined) return;
    const { tempo } = this;
    const tune = this.tuneOf(giver);
    const beat = this.beatOf(giver);
    if (tune === null || beat === null) return;
    if (tempo.autoLead && !group.keepTempo) {
      const preferred = giver.waiting === 'here' ? tune.ratio : (tune.asked ?? 'normal');
      tempo.bring(tune, beat, tempo.fit(beat, preferred));
    }
    if (tempo.autoLead) {
      const follower = group.members.find((slot) => this.wouldFollow(slot));
      tempo.appoint((follower ?? giver).id);
    }
    group.line = 0;
    let furthest = 0;
    for (const slot of group.members) {
      if (!slot.apart) furthest = Math.max(furthest, this.leadBeats(group, slot));
    }
    tempo.place(-furthest - PLACING_SLACK_BEATS);
    // Every other line was counted in the old numbering.
    for (const other of this.groups) if (other !== group) this.reopen(other);
  }

  private wouldFollow(slot: S): boolean {
    const tune = this.tuneOf(slot);
    const beat = this.beatOf(slot);
    const from = slot.waiting;
    if (tune === null || beat === null || from === null) return false;
    return this.tempo.followsAt(slot, beat, this.tempo.ratioFor(tune, beat, from));
  }

  /** How many of the mix's beats before its first beat the tune of `slot` comes in. */
  private leadBeats(group: Group<S>, slot: S): number {
    const beat = this.beatOf(slot);
    if (beat === null) return 0;
    const ratio = this.ratioOf(slot, beat);
    const frames = this.framesToBeat(slot, beat);
    if (!this.paced(group, slot, beat, ratio)) {
      return (frames * frameMs(beat) * this.tempo.clock.bpm) / MS_PER_MINUTE;
    }
    const beats = (frames * CLOCK_BEATS[ratio]) / beat.grid.beatFrames;
    return slot.waiting === 'here' ? placeIn(beats, Math.min(CLOCK_BEATS[ratio], 1)) : beats;
  }

  // ---------------------------------------------------------------------------------------------
  // Plans

  /** Makes the plans of `group` again, when the desk has changed or a start has been missed. */
  private plan(group: Group<S>, nowMs: number): void {
    if (group.revision === this.tempo.revision && !this.missed(group, nowMs)) return;
    if (Number.isNaN(group.line) && group.beats > 0 && !group.first) {
      group.line = this.nextLine(group, nowMs);
    }
    this.planAll(group, nowMs);
    if (!Number.isNaN(group.line) && this.behind(group, nowMs)) {
      group.line = this.nextLine(group, nowMs);
      this.planAll(group, nowMs);
    }
    group.revision = this.tempo.revision;
  }

  private missed(group: Group<S>, nowMs: number): boolean {
    for (const slot of group.members) {
      if (slot.plan.startMs < nowMs - TIME_TOLERANCE_MS) return true;
    }
    return false;
  }

  /**
   * As `missed`, judged in beats too: a placed beat can leave a plan on a beat already gone, whose
   * moment the clock answers from the count before.
   */
  private behind(group: Group<S>, nowMs: number): boolean {
    const beatNow = this.tempo.clock.beatAt(nowMs);
    return (
      this.missed(group, nowMs) ||
      group.members.some((slot) => slot.plan.beat < beatNow - TOLERANCE)
    );
  }

  /**
   * The first whole multiple of the start's beats that every deck waiting on the line can still
   * make, with room to let the voices of what it takes over from go.
   */
  private nextLine(group: Group<S>, nowMs: number): number {
    const { clock } = this.tempo;
    const soonestMs = nowMs + LET_GO_MS;
    let least = clock.beatAt(soonestMs);
    for (const slot of group.members) {
      // A tune carried on waits for its own place in the beat, and one apart for nothing.
      if (slot.apart || slot.waiting === 'here') continue;
      const fromMs = Math.max(soonestMs, slot.mix.soonestStartMs(nowMs));
      const beat = this.beatOf(slot);
      if (beat === null) {
        least = Math.max(least, clock.beatAt(fromMs));
        continue;
      }
      const ratio = this.ratioOf(slot, beat);
      const leadIn = leadInFrames(beat.grid);
      least = Math.max(
        least,
        this.paced(group, slot, beat, ratio)
          ? clock.beatAt(fromMs) + (leadIn * CLOCK_BEATS[ratio]) / beat.grid.beatFrames
          : clock.beatAt(fromMs + leadIn * frameMs(beat)),
      );
    }
    const beats = Math.max(group.beats, 1);
    // Adding 0 turns the -0 that rounding up a small negative gives into 0.
    return Math.ceil((least - TOLERANCE) / beats) * beats + 0;
  }

  private planAll(group: Group<S>, nowMs: number): void {
    const { clock } = this.tempo;
    for (const slot of group.members) {
      const { plan } = slot;
      const from = slot.waiting;
      const beat = slot.apart ? null : this.beatOf(slot);
      plan.entry = 0;
      plan.line = Number.NaN;
      plan.onLine = false;
      // A tune carried on takes the start's line only as the first sound of the mix.
      if (!slot.apart && !Number.isNaN(group.line) && (group.first || from !== 'here')) {
        this.planOnLine(group, slot, beat);
      } else if (beat !== null && from === 'here') {
        this.planOnItsPlace(slot, beat, nowMs);
      } else if (beat !== null && group.beats === 0 && !group.first) {
        this.planFromBeatGone(slot, beat, nowMs);
      } else {
        this.planNow(slot, nowMs);
      }
      const aheadMs = slot.output?.sink.capabilities.scheduleAheadMs ?? 0;
      plan.lineAtMs = Number.isNaN(plan.line) ? null : clock.timeOf(plan.line) + aheadMs;
    }
  }

  /** The tune's first beat on the group's line. */
  private planOnLine(group: Group<S>, slot: S, beat: Beat | null): void {
    const { clock } = this.tempo;
    const { plan } = slot;
    const carried = slot.waiting === 'here';
    const { line } = group;
    plan.line = line;
    plan.onLine = !carried;
    if (beat === null) {
      plan.beat = line;
      plan.startMs = clock.timeOf(line);
      return;
    }
    const ratio = this.ratioOf(slot, beat);
    const frames = this.framesToBeat(slot, beat);
    if (this.paced(group, slot, beat, ratio)) {
      const beats = (frames * CLOCK_BEATS[ratio]) / beat.grid.beatFrames;
      plan.beat = line - (carried ? placeIn(beats, Math.min(CLOCK_BEATS[ratio], 1)) : beats);
      plan.startMs = clock.timeOf(plan.beat);
    } else {
      plan.startMs = clock.timeOf(line) - frames * frameMs(beat);
      plan.beat = clock.beatAt(plan.startMs);
    }
    if (carried) plan.line = plan.beat;
  }

  /**
   * A tune carried on, holding the beat on a following deck: when the clock next reaches the place
   * in the beat it is held at. Otherwise now.
   */
  private planOnItsPlace(slot: S, beat: Beat, nowMs: number): void {
    const ratio = this.ratioOf(slot, beat);
    if (!this.holdsBeat(slot, beat, ratio)) {
      this.planNow(slot, nowMs);
      return;
    }
    const { clock } = this.tempo;
    const { plan } = slot;
    const grain = Math.min(CLOCK_BEATS[ratio], 1);
    const held = slot.mix.playing?.position ?? 0;
    const place = ((held - beat.grid.beatOneFrame) * CLOCK_BEATS[ratio]) / beat.grid.beatFrames;
    plan.beat = place + grain * Math.ceil((clock.beatAt(nowMs) - place) / grain - TOLERANCE);
    plan.line = plan.beat;
    plan.startMs = clock.timeOf(plan.beat);
  }

  /**
   * At once, holding the beat on a following deck: as if the tune had started on the beat just gone,
   * so it comes in part way, on the first frame still to fall due. Otherwise from its top, now.
   */
  private planFromBeatGone(slot: S, beat: Beat, nowMs: number): void {
    const ratio = this.ratioOf(slot, beat);
    if (!this.holdsBeat(slot, beat, ratio)) {
      this.planNow(slot, nowMs);
      return;
    }
    const { clock } = this.tempo;
    const { plan } = slot;
    const soonestMs = slot.mix.soonestStartMs(nowMs);
    const step = CLOCK_BEATS[ratio] / beat.grid.beatFrames;
    const grain = Math.min(CLOCK_BEATS[ratio], 1);
    const at = clock.beatAt(soonestMs);
    const gone = grain * Math.floor(at / grain + TOLERANCE);
    const leadIn = leadInFrames(beat.grid);
    plan.entry = Math.max(0, Math.ceil(leadIn + (at - gone) / step - TOLERANCE));
    plan.beat = gone + (plan.entry - leadIn) * step;
    plan.startMs = Math.max(soonestMs, clock.timeOf(plan.beat));
  }

  private planNow(slot: S, nowMs: number): void {
    slot.plan.startMs = nowMs;
    slot.plan.beat = this.tempo.clock.beatAt(nowMs);
  }

  // ---------------------------------------------------------------------------------------------
  // The decks

  /** Whether a clock will give the tune its due times from its first frame. */
  private paced(group: Group<S>, slot: S, beat: Beat, ratio: TempoRatio): boolean {
    if (this.tempo.followsAt(slot, beat, ratio)) return true;
    // A leader that does not follow runs at its own speed, which it brings, unless the clock is set.
    return slot.id === this.tempo.leader && (group.first || group.keepTempo);
  }

  private holdsBeat(slot: S, beat: Beat, ratio: TempoRatio): boolean {
    return this.tempo.hold === 'beat' && this.tempo.followsAt(slot, beat, ratio);
  }

  private ratioOf(slot: S, beat: Beat): TempoRatio {
    const tune = this.tuneOf(slot);
    return tune === null || slot.waiting === null
      ? 'normal'
      : this.tempo.ratioFor(tune, beat, slot.waiting);
  }

  /** The tune frames from where the tune comes in to the first beat it is heard on. */
  private framesToBeat(slot: S, beat: Beat): number {
    if (slot.waiting !== 'here') return leadInFrames(beat.grid);
    const held = slot.mix.playing?.position ?? 0;
    return beatFrom(beat.grid, held) - held;
  }

  private tuneOf(slot: S): TuneTempo | null {
    return slot.waiting === 'next' ? slot.readied : slot.tune;
  }

  /** The beat of the tune `slot` starts; null with none, and for one held outside its grid's span. */
  private beatOf(slot: S): Beat | null {
    const beat = this.tuneOf(slot)?.beat ?? null;
    if (beat === null || slot.waiting !== 'here') return beat;
    return inGridSpan(beat.grid, slot.mix.playing?.position ?? 0) ? beat : null;
  }

  private silent(): boolean {
    for (const slot of this.decks()) {
      if (!slot.apart && slot.state === 'playing') return false;
    }
    return true;
  }

  private moveLines(): void {
    if (this.tempo.revision === this.movedAt) return;
    this.movedAt = this.tempo.revision;
    const nowMs = this.time.now();
    for (const slot of this.decks()) slot.heard.lineMoved(this.tempo.clock, nowMs);
  }

  private groupOf(slot: S): Group<S> | undefined {
    if (slot.waiting === null) return undefined;
    return this.groups.find((group) => group.members.includes(slot));
  }

  private remove(group: Group<S>): void {
    const at = this.groups.indexOf(group);
    if (at >= 0) this.groups.splice(at, 1);
  }
}
