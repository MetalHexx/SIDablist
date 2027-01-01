import type { SidSink } from '@sidablist/core';
import type { Deck } from '../deck/deck.js';
import type { DeckId } from '../messages/commands.js';
import type { Heard } from '../plugs.js';
import type { StartFrom } from './commands.js';
import type { MixDeckPicture } from './reports.js';
import type { DeckTempoPicture, TuneTempo } from './tempo-desk.js';

type State = MixDeckPicture['state'];
type ReportedNext = NonNullable<MixDeckPicture['next']>;

/** A tune readied behind the one in the deck, as the desk holds it while it opens. */
export type NextTune = { -readonly [K in keyof ReportedNext]: ReportedNext[K] };

/** What of a deck is told as the desk has decided it, with no wait for the sound. */
export interface Decided {
  readonly id: DeckId;
  readonly tag: string | null;
  readonly next: NextTune | null;
  /** The start the deck is waiting in; null with none. */
  readonly waiting: StartFrom | null;
  readonly apart: boolean;
}

/** A start the desk has fixed, shown as waiting until its tune is heard. */
export interface Fired {
  readonly from: StartFrom;
  readonly tag: string;
  /** The readied tune it used up, shown as readied until then. */
  readonly next: NextTune | null;
  readonly tune: TuneTempo;
}

/** A change that is heard only once the frame due at `dueMs` is. */
interface Coming {
  readonly dueMs: number;
  readonly state: 'playing' | 'ended';
  readonly tag: string;
  readonly tune: TuneTempo | null;
  readonly fired: Fired | null;
  /** The deck whose `firstFrame` starts the change, which may wait for the beat; null with none. */
  readonly startedBy: Deck | null;
  readonly firstFrame: number;
  readonly heldFrame: number;
  readonly heldLap: number;
}

/** One tune's turn on the output, in the due times of its frames. */
interface Stretch {
  readonly deck: Deck;
  readonly tag: string;
  readonly fromFrame: number;
  readonly fromMs: number;
  untilMs: number;
  /** Frames due at or after this were taken back from the tune, and are never heard. */
  beforeMs: number;
}

/** A turn that has ended is kept while a host may still ask about it: this many turns back. */
const STRETCHES_KEPT = 4;

/**
 * One deck of the desk as it is heard, which trails what has been decided: a frame is heard at its
 * due time plus the sink's schedule-ahead, while whatever halts the deck silences it at once.
 * Reading it allocates nothing.
 */
export class HeardDeck {
  /** The sink of the output the deck plays on, or last did. */
  sink: SidSink | null = null;

  private state: State = 'empty';
  private tag: string | null = null;
  private heardTune: TuneTempo | null = null;
  private error: string | null = null;
  private heldFrame = Number.NaN;
  private heldLap = 0;
  private muted = false;
  private muteTo = false;
  private muteDueMs = Number.NaN;
  private fired: Fired | null = null;
  /** Ascending by `dueMs`. */
  private readonly coming: Coming[] = [];
  /** Oldest first. */
  private readonly stretches: Stretch[] = [];

  private get aheadMs(): number {
    return this.sink?.capabilities.scheduleAheadMs ?? 0;
  }

  /** The tempo of the tune the deck's picture names. */
  get tune(): TuneTempo | null {
    return this.heardTune;
  }

  /** Whether the deck is heard to be playing. */
  get playing(): boolean {
    return this.state === 'playing';
  }

  /** Whether a change is still to be heard. */
  get pending(): boolean {
    return this.coming.length > 0 || !Number.isNaN(this.muteDueMs);
  }

  /** Whether the tune's end has been rendered and not yet heard. */
  get ending(): boolean {
    for (const change of this.coming) if (change.state === 'ended') return true;
    return false;
  }

  /**
   * The tune in `deck` has been started, its first frame due at `fromMs`. `gaveWayMs` is the due
   * time from which the tune it takes over from is never heard, and null when none was sounding.
   */
  started(fired: Fired, deck: Deck, fromMs: number, gaveWayMs: number | null): void {
    if (gaveWayMs !== null) this.overtake(gaveWayMs);
    const last = this.stretches[this.stretches.length - 1];
    if (last !== undefined && last.untilMs > fromMs) {
      last.untilMs = fromMs;
      if (gaveWayMs !== null) last.beforeMs = Math.min(last.beforeMs, gaveWayMs);
    }
    this.add(deck, fired.tag, deck.frontier, fromMs);
    this.coming.push({
      dueMs: fromMs,
      state: 'playing',
      tag: fired.tag,
      tune: fired.tune,
      fired,
      startedBy: deck,
      firstFrame: deck.frontier,
      heldFrame: Number.NaN,
      heldLap: 0,
    });
    this.fired = fired;
  }

  /**
   * A tune that was playing on another deck has been set down on this one's output. `fromFrame` and
   * `dueMs` are those of the first frame it had not sounded when it came off the other.
   */
  movedIn(
    deck: Deck,
    tag: string,
    tune: TuneTempo | null,
    fromFrame: number,
    dueMs: number,
    nowMs: number,
  ): void {
    this.coming.length = 0;
    this.fired = null;
    const atMs = nowMs - this.aheadMs;
    this.quiet(atMs);
    const fromMs = Math.max(dueMs, atMs);
    this.add(deck, tag, fromFrame, fromMs);
    this.coming.push({
      dueMs: fromMs,
      state: 'playing',
      tag,
      tune,
      fired: null,
      startedBy: null,
      firstFrame: fromFrame,
      heldFrame: Number.NaN,
      heldLap: 0,
    });
  }

  /** The deck's tune has gone to another output with it: what else was on the old one is silenced. */
  movedWire(deck: Deck, nowMs: number): void {
    const atMs = nowMs - this.aheadMs;
    for (let i = this.stretches.length - 1; i >= 0; i--) {
      const stretch = this.stretches[i];
      if (stretch.deck === deck) continue;
      if (stretch.fromMs >= atMs) this.stretches.splice(i, 1);
      else stretch.untilMs = Math.min(stretch.untilMs, atMs);
    }
  }

  /** The tune in `deck` has rendered its last frame. */
  ends(deck: Deck, tag: string, tune: TuneTempo | null): void {
    const dueMs = deck.nextDueMs;
    const last = this.stretches[this.stretches.length - 1];
    if (last !== undefined) last.untilMs = Math.min(last.untilMs, dueMs);
    this.coming.push({
      dueMs,
      state: 'ended',
      tag,
      tune,
      fired: null,
      startedBy: null,
      firstFrame: 0,
      heldFrame: deck.position,
      heldLap: deck.lap,
    });
  }

  /**
   * The output has been silenced and the deck left as `state`. `deck` holds the tune, when it is
   * held. Nothing still to come is ever heard.
   */
  silent(
    state: State,
    tag: string | null,
    deck: Deck | null,
    error: string | null,
    nowMs: number,
    tune: TuneTempo | null,
  ): void {
    this.coming.length = 0;
    this.fired = null;
    this.state = state;
    this.tag = tag;
    this.heardTune = tune;
    this.error = error;
    this.heldFrame = deck === null ? Number.NaN : deck.position;
    this.heldLap = deck === null ? 0 : deck.lap;
    this.muted = this.muteTo;
    this.muteDueMs = Number.NaN;
    this.quiet(nowMs - this.aheadMs);
  }

  /** The mute switch, heard from the frame due at `dueMs`, or at once with null. */
  mute(on: boolean, dueMs: number | null): void {
    this.muteTo = on;
    if (dueMs === null) {
      this.muted = on;
      this.muteDueMs = Number.NaN;
    } else {
      this.muteDueMs = dueMs;
    }
  }

  /** Takes in what has been heard by `nowMs`; true when the last of it was the tune's end. */
  advance(nowMs: number): boolean {
    const ahead = this.aheadMs;
    let ended = false;
    while (this.coming.length > 0 && this.dueOf(this.coming[0]) + ahead <= nowMs) {
      const change = this.coming[0];
      this.coming.shift();
      this.state = change.state;
      this.tag = change.tag;
      this.heardTune = change.tune;
      this.error = null;
      this.heldFrame = change.heldFrame;
      this.heldLap = change.heldLap;
      if (change.fired === this.fired) this.fired = null;
      ended = change.state === 'ended';
    }
    if (this.muteDueMs + ahead <= nowMs) {
      this.muted = this.muteTo;
      this.muteDueMs = Number.NaN;
    }
    return ended;
  }

  /** `MixDj.heardAt`, for this deck. */
  heardAt(atMs: number, into: Heard): boolean {
    const ahead = this.aheadMs;
    for (let i = this.stretches.length - 1; i >= 0; i--) {
      const stretch = this.stretches[i];
      if (atMs < stretch.fromMs + ahead || atMs >= stretch.untilMs + ahead) continue;
      if (!stretch.deck.heardFrame(stretch.fromFrame, atMs - ahead, stretch.beforeMs, into)) {
        return false;
      }
      into.tag = stretch.tag;
      return true;
    }
    return false;
  }

  /** Whether `picture` still says what the deck's picture would. */
  matches(picture: MixDeckPicture, decided: Decided): boolean {
    if (
      picture.deck !== decided.id ||
      picture.state !== this.state ||
      picture.tag !== this.tag ||
      picture.error !== this.error ||
      picture.muted !== this.muted ||
      picture.apart !== decided.apart
    ) {
      return false;
    }
    const held = picture.held;
    if (held === null) {
      if (!Number.isNaN(this.heldFrame)) return false;
    } else if (held.frame !== this.heldFrame || held.lap !== this.heldLap) {
      return false;
    }
    const next = decided.next ?? this.fired?.next ?? null;
    if (picture.next === null || next === null) {
      if (picture.next !== next) return false;
    } else if (
      picture.next.tag !== next.tag ||
      picture.next.state !== next.state ||
      picture.next.error !== next.error
    ) {
      return false;
    }
    const from = decided.waiting ?? this.fired?.from ?? null;
    if (picture.waiting === null) return from === null;
    return picture.waiting.from === from && picture.waiting.tag === this.waitingTag(decided);
  }

  /** The deck's picture but for what the tempo desk says of it. */
  picture(decided: Decided): Omit<MixDeckPicture, keyof DeckTempoPicture> {
    const next = decided.next ?? this.fired?.next ?? null;
    const from = decided.waiting ?? this.fired?.from ?? null;
    return {
      deck: decided.id,
      state: this.state,
      tag: this.tag,
      error: this.error,
      held: Number.isNaN(this.heldFrame) ? null : { frame: this.heldFrame, lap: this.heldLap },
      next: next === null ? null : { ...next },
      waiting: from === null ? null : { from, tag: this.waitingTag(decided), lineAtMs: null },
      muted: this.muted,
      apart: decided.apart,
    };
  }

  /** The tag of the tune the deck's waiting start, or else its fired one, starts. */
  private waitingTag(decided: Decided): string {
    if (decided.waiting === null) return this.fired?.tag ?? '';
    return (decided.waiting === 'next' ? decided.next?.tag : decided.tag) ?? '';
  }

  private add(deck: Deck, tag: string, fromFrame: number, fromMs: number): void {
    this.stretches.push({
      deck,
      tag,
      fromFrame,
      fromMs,
      untilMs: Number.POSITIVE_INFINITY,
      beforeMs: Number.POSITIVE_INFINITY,
    });
    if (this.stretches.length > STRETCHES_KEPT) this.stretches.shift();
  }

  /** Forgets what was to be heard from the frames due at or after `dueMs`, which never will be. */
  private overtake(dueMs: number): void {
    for (let i = this.coming.length - 1; i >= 0; i--) {
      if (this.dueOf(this.coming[i]) >= dueMs) this.coming.splice(i, 1);
    }
    for (let i = this.stretches.length - 1; i >= 0; i--) {
      const stretch = this.stretches[i];
      if (stretch.fromMs < dueMs) continue;
      const before = this.stretches[i - 1];
      if (before !== undefined && before.untilMs === stretch.fromMs) {
        before.untilMs = stretch.untilMs;
      }
      this.stretches.splice(i, 1);
    }
  }

  /** When `change` is due: a start that waits for the beat has its first frame later than named. */
  private dueOf(change: Coming): number {
    const deck = change.startedBy;
    return deck === null ? change.dueMs : Math.max(change.dueMs, deck.dueOf(change.firstFrame));
  }

  /** Ends every turn at `atMs`: nothing due from then on sounds. */
  private quiet(atMs: number): void {
    for (let i = this.stretches.length - 1; i >= 0; i--) {
      const stretch = this.stretches[i];
      if (stretch.fromMs >= atMs) this.stretches.splice(i, 1);
      else stretch.untilMs = Math.min(stretch.untilMs, atMs);
    }
  }
}
