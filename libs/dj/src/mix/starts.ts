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
  /** Whether it comes in behind the beat, to be brought onto it once its first beat has sounded. */
  late = false;
  /** How its tune was counted in planning it; null for one planned with no beat. */
  ratio: TempoRatio | null = null;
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
  /**
   * The member still waiting whose tune's own speed the start brings to the mix, which the others
   * are planned round; null when it brings none.
   */
  bringer: S | null;
  /** The decks of it that have been handed to their take-overs. */
  readonly underWay: S[];
  /** The mix's tempo its plans were last made at. */
  bpm: number;
  /** `TempoDesk.revision` its plans were made at; -1 has them made again. */
  revision: number;
}

/**
 * The waiting starts of the mix. A start waits until every tune it starts is ready. Then each deck
 * has a plan, made again whenever the desk changes, and is handed to its take-over once it is within
 * its lookahead and one frame of the tune it takes over from. Nothing ever starts late: a line that
 * can no longer be made gives way to the next.
 *
 * A leader that does not follow brings its tune's tempo as its deck comes in, which may be after
 * others of its start have: those the clock paces are planned on the clock as it will be then.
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
   * Whether the lead is not to be settled yet: its deck is still to come in with the first sound of
   * the mix, or the mixer leads while a deck that is to take the lead with its tempo waits behind
   * others of its start.
   */
  get holdsLead(): boolean {
    const { leader } = this.tempo;
    for (const group of this.groups) {
      if (leader === null) {
        if (group.underWay.length > 0 && group.bringer !== null) return true;
      } else if (group.first) {
        for (const slot of group.members) if (slot.id === leader) return true;
      }
    }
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
      bringer: null,
      underWay: [],
      bpm: Number.NaN,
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
    if (group.bringer === slot) {
      group.bringer = null;
      // Those already under way were planned round the tempo it is not to bring.
      for (const other of group.underWay) this.tempo.keepToLine(other);
    }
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
    const nowMs = this.time.now();
    if (this.silent()) this.gather(nowMs);
    for (let i = 0; i < this.groups.length;) {
      const group = this.groups[i];
      this.settle(group, false, nowMs);
      if (this.groups[i] === group) i++;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // A start

  /**
   * Leaves out of `group` what failed to open and, once the rest is ready, plans it and starts what
   * is due. `judge` lets a start into silence go at once, which a command may only for its own.
   */
  private settle(group: Group<S>, judge: boolean, nowMs: number = this.time.now()): void {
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
    if (judge && !group.first && this.silent()) this.firstSound(group, nowMs);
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
    group.bringer = null;
    group.revision = -1;
    for (const slot of group.members) slot.plan.lineAtMs = null;
  }

  private fireDue(group: Group<S>, nowMs: number): void {
    const members = group.members;
    for (let i = 0; i < members.length;) {
      const slot = members[i];
      const from = slot.waiting;
      if (from === null || slot.plan.startMs - nowMs > this.withinMs(slot)) {
        i++;
        continue;
      }
      members.splice(i, 1);
      slot.waiting = null;
      group.underWay.push(slot);
      const brings = slot === group.bringer;
      if (brings) {
        group.bringer = null;
        group.revision = -1;
        // Ahead of any deck of its start already playing, which the rules would give a free lead.
        this.tempo.appoint(slot.id);
      }
      this.host.fire(slot, from, brings || (!group.first && !group.keepTempo));
      // Should it not have taken over, those planned round it are still brought back to the line.
      if (brings) for (const other of group.underWay) this.tempo.keepToLine(other);
      // A leader taking over may have moved the clock under those still to go.
      if (i < members.length) this.plan(group, nowMs);
    }
    if (members.length === 0) this.remove(group);
  }

  /** How far ahead of its moment a deck is handed to its take-over. */
  private withinMs(slot: S): number {
    return (slot.output?.lookaheadMs ?? 0) + slot.mix.soundingFrameMs;
  }

  // ---------------------------------------------------------------------------------------------
  // The first sound of the mix

  /** With everything silent, every start that is ready happens at once, as one. */
  private gather(nowMs: number): void {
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
    if (into !== undefined) this.firstSound(into, nowMs);
  }

  /**
   * Gives the mix its beat from the first deck of `group` with one, and with `auto-lead` on and no
   * `keepTempo` its tempo too. The line is beat 0, as far off as the longest lead-in needs. The beat
   * is placed at `nowMs`, with a number below 0, and not at the moment of beat 0: the clock answers
   * for a time before a placement from the old count. So `nowMs` is also what the start has to be
   * planned with. With no beat among them all start now.
   */
  private firstSound(group: Group<S>, nowMs: number): void {
    group.first = true;
    group.line = Number.NaN;
    group.bringer = null;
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
    tempo.place(-furthest - PLACING_SLACK_BEATS, nowMs);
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
    const ratio = this.ratioOf(group, slot, beat);
    const frames = this.framesToBeat(slot, beat);
    if (!this.paced(group, slot, beat, ratio)) {
      return (frames * frameMs(beat) * this.tempo.clock.bpm) / MS_PER_MINUTE;
    }
    const beats = (frames * CLOCK_BEATS[ratio]) / beat.grid.beatFrames;
    return slot.waiting === 'here' ? placeIn(beats, Math.min(CLOCK_BEATS[ratio], 1)) : beats;
  }

  // ---------------------------------------------------------------------------------------------
  // A start that brings a tempo

  /**
   * Chooses the member whose tune's own speed the start brings to the mix: a leader that does not
   * follow, or, with the mixer leading and `auto-lead` on, the deck first to come in when it does not
   * follow. That one is kept once others of the start have gone, as they were planned round it.
   */
  private chooseBringer(group: Group<S>): void {
    const kept = group.bringer;
    // The lead-ins below are read on the clock as it stands.
    group.bringer = null;
    if (group.first) return;
    const { leader, autoLead } = this.tempo;
    if (leader !== null) {
      if (group.keepTempo) return;
      const member = group.members.find((slot) => slot.id === leader);
      if (member !== undefined && this.couldBring(member)) group.bringer = member;
      return;
    }
    if (!autoLead) return;
    // Once one has gone the choice stands: the lead may be about to pass to it.
    if (group.underWay.length > 0) {
      if (kept !== null && this.couldBring(kept)) group.bringer = kept;
      return;
    }
    // With the mixer leading, a deck takes the lead and brings its speed whatever `keepTempo` says.
    let first: S | null = null;
    let mostMs = Number.NEGATIVE_INFINITY;
    for (const slot of group.members) {
      const beat = slot.apart ? null : this.beatOf(slot);
      if (beat === null) continue;
      const aheadMs = group.beats === 0 ? 0 : this.leadMs(group, slot, beat) + this.withinMs(slot);
      // Of decks that come in together, one that follows takes the lead.
      const tied = aheadMs > mostMs - TIME_TOLERANCE_MS && this.wouldFollow(slot);
      if (aheadMs > mostMs + TIME_TOLERANCE_MS || tied) {
        first = slot;
        mostMs = aheadMs;
      }
    }
    if (first !== null && this.couldBring(first)) group.bringer = first;
  }

  /** Whether the tune `slot` starts has a speed of its own to bring: not carried on, nor following. */
  private couldBring(slot: S): boolean {
    if (slot.waiting === 'here' || slot.apart) return false;
    return this.beatOf(slot) !== null && !this.wouldFollow(slot);
  }

  /** The mix's tempo as the deck of `slot` is to find it on its first beat. */
  private mixBpm(group: Group<S>, slot: S): number {
    const { bringer } = group;
    const beat = bringer === null || bringer === slot ? null : this.beatOf(bringer);
    if (bringer === null || beat === null) return this.tempo.clock.bpm;
    return beat.bpm * CLOCK_BEATS[this.ratioOf(group, bringer, beat)];
  }

  /**
   * How long before its first beat a deck comes in. One the clock paces behind a bringer keeps the
   * clock's tempo up to where the bringer comes in, and the bringer's from there. Before that it runs
   * on its own speed when it cannot follow the clock's tempo.
   */
  private leadMs(group: Group<S>, slot: S, beat: Beat): number {
    const ratio = this.ratioOf(group, slot, beat);
    const frames = this.framesToBeat(slot, beat);
    if (!this.paced(group, slot, beat, ratio)) return frames * frameMs(beat);
    const beats = (frames * CLOCK_BEATS[ratio]) / beat.grid.beatFrames;
    const { bpm } = this.tempo.clock;
    const { bringer } = group;
    const brought = bringer === null ? null : this.beatOf(bringer);
    if (bringer === null || brought === null) return (beats * MS_PER_MINUTE) / bpm;
    const broughtFrames = this.framesToBeat(bringer, brought);
    const broughtBeats =
      (broughtFrames * CLOCK_BEATS[this.ratioOf(group, bringer, brought)]) /
      brought.grid.beatFrames;
    const broughtMs = broughtFrames * frameMs(brought);
    if (beats < broughtBeats) return (beats * broughtMs) / broughtBeats;
    const before = this.tempo.followsAt(slot, beat, ratio) ? bpm : beat.bpm * CLOCK_BEATS[ratio];
    return broughtMs + ((beats - broughtBeats) * MS_PER_MINUTE) / before;
  }

  // ---------------------------------------------------------------------------------------------
  // Plans

  /** Makes the plans of `group` again, when the desk has changed or a start has been missed. */
  private plan(group: Group<S>, nowMs: number): void {
    if (group.revision === this.tempo.revision && !this.missed(group, nowMs)) return;
    this.chooseBringer(group);
    if (Number.isNaN(group.line) && group.beats > 0 && !group.first) {
      group.line = this.nextLine(group, nowMs);
    }
    this.planAll(group, nowMs);
    if (!Number.isNaN(group.line) && this.behind(group, nowMs)) {
      group.line = this.nextLine(group, nowMs);
      this.planAll(group, nowMs);
    }
    group.revision = this.tempo.revision;
    const { bpm } = this.tempo.clock;
    if (bpm !== group.bpm) this.keepUnderWay(group);
    group.bpm = bpm;
  }

  /**
   * A moved tempo moves where a bringer still waiting comes in, and with it how far the beat will
   * then move: the decks of its start already under way are aimed afresh.
   */
  private keepUnderWay(group: Group<S>): void {
    const { bringer, line, underWay } = group;
    const beat = bringer === null ? null : this.beatOf(bringer);
    if (underWay.length === 0 || bringer === null || beat === null || Number.isNaN(line)) return;
    const ratio = this.ratioOf(group, bringer, beat);
    const beats = (this.framesToBeat(bringer, beat) * CLOCK_BEATS[ratio]) / beat.grid.beatFrames;
    const shift = line - beats - this.tempo.clock.beatAt(bringer.plan.startMs);
    for (const slot of underWay) this.tempo.keepToLine(slot, shift);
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
      const ratio = this.ratioOf(group, slot, beat);
      const leadIn = leadInFrames(beat.grid);
      least = Math.max(
        least,
        group.bringer === null && this.paced(group, slot, beat, ratio)
          ? clock.beatAt(fromMs) + (leadIn * CLOCK_BEATS[ratio]) / beat.grid.beatFrames
          : clock.beatAt(fromMs + this.leadMs(group, slot, beat)),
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
      plan.late = false;
      plan.ratio = beat === null ? null : this.ratioOf(group, slot, beat);
      plan.line = Number.NaN;
      plan.onLine = false;
      // A tune carried on takes the start's line only as the first sound of the mix.
      if (!slot.apart && !Number.isNaN(group.line) && (group.first || from !== 'here')) {
        this.planOnLine(group, slot, beat);
      } else if (beat !== null && from === 'here') {
        this.planOnItsPlace(group, slot, beat, nowMs);
      } else if (beat !== null && group.beats === 0 && !group.first) {
        this.planFromBeatGone(group, slot, beat, nowMs);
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
    const ratio = this.ratioOf(group, slot, beat);
    const paced = this.paced(group, slot, beat, ratio);
    if (paced && group.bringer === null) {
      const beats = (this.framesToBeat(slot, beat) * CLOCK_BEATS[ratio]) / beat.grid.beatFrames;
      plan.beat = line - (carried ? placeIn(beats, Math.min(CLOCK_BEATS[ratio], 1)) : beats);
      plan.startMs = clock.timeOf(plan.beat);
    } else {
      plan.startMs = clock.timeOf(line) - this.leadMs(group, slot, beat);
      plan.beat = clock.beatAt(plan.startMs);
    }
    if (carried) plan.line = plan.beat;
  }

  /**
   * A tune carried on, holding the beat on a following deck: when the clock next reaches the place
   * in the beat it is held at. Otherwise now.
   */
  private planOnItsPlace(group: Group<S>, slot: S, beat: Beat, nowMs: number): void {
    const ratio = this.ratioOf(group, slot, beat);
    if (!this.holdsBeat(group, slot, beat, ratio)) {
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
   * At once, holding the beat on a following deck: its first beat goes with the nearest of the
   * clock's. Ahead of that one, it waits to fall there. Behind it, it comes in on its first beat now
   * and is then brought onto the clock's. Otherwise from its top, now.
   */
  private planFromBeatGone(group: Group<S>, slot: S, beat: Beat, nowMs: number): void {
    const ratio = this.ratioOf(group, slot, beat);
    if (!this.holdsBeat(group, slot, beat, ratio)) {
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
    const behind = at - gone;
    // Less than a frame behind, the frame still to fall due is the first beat's own. A frame short of
    // half way, as coming in on a whole frame may put it that much further behind.
    if (behind > step && behind < grain / 2 - step) {
      plan.late = true;
      plan.entry = Math.floor(leadIn);
      plan.beat = at;
      plan.startMs = soonestMs;
      return;
    }
    const from = behind > step ? gone + grain : gone;
    plan.entry = Math.max(0, Math.ceil(leadIn + (at - from) / step - TOLERANCE));
    plan.beat = from + (plan.entry - leadIn) * step;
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
    if (this.tempo.followsAt(slot, beat, ratio, this.mixBpm(group, slot))) return true;
    // A leader that does not follow runs at its own speed, which it brings, unless the clock is set.
    return slot.id === this.tempo.leader && (group.first || group.keepTempo);
  }

  private holdsBeat(group: Group<S>, slot: S, beat: Beat, ratio: TempoRatio): boolean {
    const bpm = this.mixBpm(group, slot);
    return this.tempo.hold === 'beat' && this.tempo.followsAt(slot, beat, ratio, bpm);
  }

  /**
   * How the tune `slot` starts is counted. A leader that brings its own speed and does not follow is
   * counted as for the first sound of a mix.
   */
  private ratioOf(group: Group<S>, slot: S, beat: Beat): TempoRatio {
    const tune = this.tuneOf(slot);
    const from = slot.waiting;
    if (tune === null || from === null) return 'normal';
    const bpm = this.mixBpm(group, slot);
    const counted = this.tempo.ratioFor(tune, beat, from, bpm);
    const brings =
      from !== 'here' &&
      (slot === group.bringer ||
        (slot.id === this.tempo.leader && !group.first && !group.keepTempo));
    if (!brings || this.tempo.followsAt(slot, beat, counted, bpm)) return counted;
    return this.tempo.fit(beat, tune.asked ?? 'normal');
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
