import { inGridSpan, type HeldGrid } from '@sidablist/analysis';
import { createBeatClock, type BeatClock, type TempoLead } from '@sidablist/clock';
import { clamp, type TimeSource } from '@sidablist/core';
import type { Deck } from '../deck/deck.js';
import { CLOCK_BEATS } from '../deck/pace.js';
import { MAX_TEMPO, MIN_TEMPO } from '../deck/tempo.js';
import type { DeckId } from '../messages/commands.js';
import type { DeckOutput } from '../plugs.js';
import type { StartFrom, TempoRatio } from './commands.js';
import { askLead, movedLeader, settleLeader, type LeadDeck } from './lead-rules.js';
import type { MixDeck } from './mix-deck.js';
import type { MixDeckPicture } from './reports.js';

/** The slowest tempo the mix runs at. */
export const MIX_MIN_BPM = 40;
/** The fastest tempo the mix runs at. */
export const MIX_MAX_BPM = 240;

const US_PER_MINUTE = 60e6;
/** Float noise, in beats and as a share of a tempo or a speed. */
const TOLERANCE = 1e-9;
const BEAT_TOLERANCE = 1e-6;
/** Added to the cost of a ratio out of reach, so any in reach wins. */
const OUT_OF_REACH = 1e6;
/** In order of preference on a tie. */
const RATIOS: readonly TempoRatio[] = ['normal', 'half', 'double'];
const SLOWER: Readonly<Record<TempoRatio, TempoRatio | null>> = {
  half: null,
  normal: 'half',
  double: 'normal',
};
const FASTER: Readonly<Record<TempoRatio, TempoRatio | null>> = {
  half: 'normal',
  normal: 'double',
  double: null,
};
/** The clock's name for its leader while no deck leads. */
const MIXER = 'mixer';

/** A tune's beat: its grid, and its tempo at its own speed. */
export interface Beat {
  readonly grid: HeldGrid;
  readonly bpm: number;
}

/**
 * What a tune's deck was told: to keep to the mix (`follow`), to keep its tempo as a leader that
 * does not follow (`lead`), or to run on its own speed (`own`).
 */
type Pace = 'follow' | 'lead' | 'own';

/**
 * What of the pictures may have moved since `stirred` was last asked: rendered frames alone move
 * nothing but whether a deck is on the beat.
 */
export type Stirred = 'nothing' | 'on-beat' | 'all';

/** What the desk keeps of one tune's tempo. It moves with the tune from deck to deck. */
export class TuneTempo {
  ratio: TempoRatio = 'normal';
  pace: Pace = 'own';
  /** The speed it runs at on its own, as a multiple of the tune's. */
  speed = 1;
  /** Orders when it started against the other tunes. */
  since = 0;
  /** The clock beat its first beat is to fall on, for a tune started on a line; NaN otherwise. */
  line = Number.NaN;
  /** The frame a leader's beat was last looked at, and whether it was off the clock's there. */
  lookedAt = -1;
  strayed = false;

  constructor(
    readonly beat: Beat | null,
    /** The ratio the host asked for, kept while it is in reach; null has one picked. */
    public asked: TempoRatio | null,
  ) {}
}

/** The tempo of a tune opened with `playIntervalUs`, which has a beat when it has a grid. */
export function tuneTempo(
  grid: HeldGrid | null,
  playIntervalUs: number,
  ratio: TempoRatio | null,
): TuneTempo {
  const beat =
    grid === null
      ? null
      : { grid: { ...grid }, bpm: US_PER_MINUTE / (grid.beatFrames * playIntervalUs) };
  return new TuneTempo(beat, ratio);
}

/** What the tempo desk reads and keeps of one deck of the mix. */
export interface TempoSlot {
  readonly id: DeckId;
  readonly mix: MixDeck;
  readonly state: MixDeckPicture['state'];
  readonly apart: boolean;
  readonly output: DeckOutput | null;
  readonly heard: {
    readonly tune: TuneTempo | null;
    readonly playing: boolean;
    /** Moves on whenever `tune` or `playing` may have. */
    readonly turns: number;
  };
  follows: boolean;
  /** The tempo of the tune in the deck, as decided; null with none. */
  tune: TuneTempo | null;
}

/** What of a deck's picture the tempo desk says. */
export type DeckTempoPicture = Pick<
  MixDeckPicture,
  'follows' | 'bpm' | 'ratio' | 'onBeat' | 'canFollow' | 'canLead' | 'canHalve' | 'canDouble'
>;

/**
 * The mix's tempo: its clock, who leads it and what each deck's tune is told. The clock keeps the
 * beat and the leader gives it its tempo. A leader that follows keeps to the beat as any deck does;
 * the clock is held to one that does not.
 *
 * A tempo set lands a lookahead ahead, on every deck at once, so no deck renders anything again.
 * The clock's beat moves from before any deck's next frame, as a beat numbered below a placed one
 * is answered from what came before it. The first sound of a mix has no frame to keep: its tempo and
 * beat are set from now.
 */
export class TempoDesk<S extends TempoSlot> {
  readonly clock: BeatClock = createBeatClock();
  private lead: TempoLead = this.clock.takeLead(MIXER);
  private leading: DeckId | null = null;
  /** The leader as heard. */
  private shown: DeckId | null = null;
  private auto = false;
  private holding: 'beat' | 'tempo' = 'beat';
  /** When the tempo last set lands. */
  private landsAtMs = 0;
  /** Whether `hear` has still to hear that tempo, and so to read the clock. */
  private unheard = true;
  private starts = 0;
  /** The lead rules are to be looked at again. */
  private unsettled = false;
  /** The tempo `hear` read, kept where a wake that reads it boxes no number. */
  private readonly heard = new Float64Array(1);
  /** Counts what the desk has changed, for `stirred`: whatever can change a picture counts. */
  private changes = 0;
  /** What `stirred` last saw: the changes, the turns heard, the frames rendered and the tempo. */
  private seenChanges = -1;
  private seenTurns = -1;
  private seenFrames = -1;
  private readonly seenBpm = new Float64Array(1);

  constructor(
    private readonly time: TimeSource,
    private readonly decks: () => readonly S[],
    /** Tells a deck something; what it throws fails that deck alone. */
    private readonly tell: (slot: S, work: () => void) => void,
  ) {}

  get leader(): DeckId | null {
    return this.leading;
  }

  /**
   * The leader as `hear` last heard it: a deck given the lead is named once it is heard playing, and
   * until then the one before it is while that still plays.
   */
  get heardLeader(): DeckId | null {
    return this.shown;
  }

  get autoLead(): boolean {
    return this.auto;
  }

  get hold(): 'beat' | 'tempo' {
    return this.holding;
  }

  /** Moves on with everything the desk changes, the clock and what its decks are told included. */
  get revision(): number {
    return this.changes;
  }

  // ---------------------------------------------------------------------------------------------
  // Commands

  setAutoLead(on: boolean): void {
    this.auto = on;
    this.changed();
  }

  setHold(what: 'beat' | 'tempo'): void {
    if (what === this.holding) return;
    this.holding = what;
    this.changes++;
    for (const slot of this.decks()) {
      if (slot.tune?.pace === 'follow') this.put(slot, what === 'beat');
    }
  }

  /** Sets the mix's tempo, held to the reach, a lookahead ahead. */
  setTempo(bpm: number): void {
    const held = clamp(bpm, this.reachMin(), this.reachMax());
    if (held === this.clock.bpm) return;
    let lookaheadMs = 0;
    for (const slot of this.decks()) {
      const deck = slot.mix.playing;
      if (deck?.rendering === true) lookaheadMs = Math.max(lookaheadMs, deck.lookaheadMs);
    }
    this.land(held, this.time.now() + lookaheadMs);
  }

  /** A host's `lead`; why it is refused, having changed nothing, or null. */
  ask(deck: DeckId | null): string | null {
    const answer = askLead(deck, this.auto, this.leadDecks());
    if (answer.refused === null) this.pass(answer.leader);
    return answer.refused;
  }

  /** A host's `follow`, which a deck that stands apart ignores. */
  follow(slot: S, on: boolean): void {
    if (slot.apart) return;
    const turnedOn = on && !slot.follows;
    slot.follows = on;
    this.changes++;
    const tune = slot.tune;
    if (tune?.beat == null) return;
    const leads = slot.id === this.leading;
    // A leader's speed is the mix's tempo, which counting it afresh would change.
    if (turnedOn && (!leads || !this.reaches(tune.beat, tune.ratio))) this.count(tune, tune.beat);
    // A leader keeps that speed, and the clock is held to it from here.
    if (!on && leads) this.takeUp(slot);
    if (!leads && (turnedOn || !on)) {
      tune.pace = 'own';
      tune.speed = 1;
    }
    this.put(slot, true);
  }

  /** A host's `ratio`; why it is refused, having changed nothing, or null. */
  setRatio(slot: S, ratio: TempoRatio | null): string | null {
    const tune = slot.tune;
    if (tune?.beat == null) return `deck ${slot.id} holds no tune with a beat`;
    if (ratio !== null && !this.reaches(tune.beat, ratio)) {
      return `${ratio} is out of reach of deck ${slot.id}`;
    }
    tune.asked = ratio;
    const counted = ratio ?? this.pick(tune.beat);
    if (counted === tune.ratio) return null;
    tune.ratio = counted;
    this.changes++;
    if (slot.follows || slot.id === this.leading) this.put(slot, this.holding === 'beat');
    return null;
  }

  // ---------------------------------------------------------------------------------------------
  // Ahead of a start

  /**
   * The ratio a tune started now would be counted as, against a mix at `bpm`; one carried on keeps
   * its own in reach.
   */
  ratioFor(tune: TuneTempo, beat: Beat, from: StartFrom, bpm = this.clock.bpm): TempoRatio {
    if (from === 'here' && this.reaches(beat, tune.ratio, bpm)) return tune.ratio;
    if (tune.asked !== null && this.reaches(beat, tune.asked, bpm)) return tune.asked;
    return this.pick(beat, bpm);
  }

  /** Whether a tune with `beat`, counted as `ratio`, would keep to a mix at `bpm` on `slot`. */
  followsAt(slot: S, beat: Beat, ratio: TempoRatio, bpm = this.clock.bpm): boolean {
    return slot.follows && !slot.apart && this.reaches(beat, ratio, bpm);
  }

  /** `preferred`, or else the first ratio that puts the tune's tempo inside the mix's limits. */
  fit(beat: Beat, preferred: TempoRatio): TempoRatio {
    const fits = (ratio: TempoRatio): boolean => {
      const bpm = beat.bpm * CLOCK_BEATS[ratio];
      return bpm >= MIX_MIN_BPM * (1 - TOLERANCE) && bpm <= MIX_MAX_BPM * (1 + TOLERANCE);
    };
    return fits(preferred) ? preferred : (RATIOS.find(fits) ?? preferred);
  }

  /**
   * Makes the tempo of `tune`, counted as `ratio`, the mix's from now on, for the first sound of a
   * mix: nothing plays that it could turn back.
   */
  bring(tune: TuneTempo, beat: Beat, ratio: TempoRatio): void {
    this.countAs(tune, ratio);
    const bpm = clamp(beat.bpm * CLOCK_BEATS[ratio], MIX_MIN_BPM, MIX_MAX_BPM);
    if (Math.abs(bpm - this.clock.bpm) > bpm * TOLERANCE) this.land(bpm, this.time.now());
  }

  /**
   * Names the beat that falls at `atMs`, the present, numbering the beats afresh for the first sound
   * of a mix. Placed there and not at a beat still to come: the clock answers for a time before a
   * placement from the old count.
   */
  place(beat: number, atMs: number): void {
    this.lead.placeBeat(beat, atMs);
    this.changes++;
  }

  /**
   * Gives the lead to a deck about to start, ahead of the rules: as the first sound of a mix, when
   * the clock has its tempo and beat already or keeps its own, or to bring the mix its speed.
   */
  appoint(deck: DeckId): void {
    if (deck === this.leading) return;
    this.retake(deck);
    this.unsettled = true;
  }

  // ---------------------------------------------------------------------------------------------
  // What the decks do

  /** `slot` has been marked apart: it follows no longer, and keeps the speed it has. */
  apart(slot: S): void {
    slot.follows = false;
    // A leader is seen to when the lead passes from it.
    if (slot.id !== this.leading) this.repaceIfChanged(slot);
    this.changed();
  }

  /**
   * `deck` is about to start `tune` for `slot`, and is still held. Its first frame is due on the
   * clock's beat `atBeat`, which a following tune's pace is anchored to. `planned` is the ratio the
   * start was planned with; null for one planned with none. One that comes in `late` is left off the
   * beat until `catchUp`.
   */
  starting(
    slot: S,
    tune: TuneTempo,
    deck: Deck,
    from: StartFrom,
    atBeat: number,
    planned: TempoRatio | null,
    late = false,
  ): void {
    slot.tune = tune;
    const beat = tune.beat;
    if (beat === null) return;
    const ratio = planned ?? this.ratioFor(tune, beat, from);
    // A tune carried on keeps its ratio, and what was asked of it.
    if (from !== 'here' || ratio !== tune.ratio) this.countAs(tune, ratio);
    tune.pace = 'own';
    tune.speed = 1;
    this.put(slot, this.holding === 'beat', deck, atBeat);
    if (late) this.tell(slot, () => deck.repace((deckPace) => (deckPace.hold = 'tempo')));
  }

  /** Brings a tune that came in late onto the beat, letting what it has struck ring on. */
  catchUp(slot: S, deck: Deck): void {
    if (slot.mix.playing !== deck || slot.tune?.pace !== 'follow') return;
    const hold = this.holding;
    this.changes++;
    this.tell(slot, () =>
      deck.repace((deckPace) => {
        deckPace.hold = hold;
        if (hold === 'beat') deckPace.align(Number.NaN, false);
      }),
    );
  }

  /**
   * The start `starting` prepared is under way, with the tune's first beat to fall on the clock's
   * beat `line`, or NaN off a line. With `brings`, a leader that does not follow brings the new
   * tune's speed with it; without, the clock is already as the start is to leave it.
   */
  started(slot: S, brings: boolean, line: number): void {
    if (slot.tune !== null) {
      slot.tune.since = ++this.starts;
      slot.tune.line = line;
    }
    if (brings && slot.id === this.leading) this.takeUp(slot);
    this.changed();
  }

  /** `keepToLine`, for every deck. */
  keepToLines(): void {
    for (const slot of this.decks()) this.keepToLine(slot);
  }

  /**
   * Brings the deck of `slot`, following a tune still short of its first beat, back to the line that
   * was started on. A start planned round a tempo leaves a deck needing it when that does not come
   * as planned, and a moved beat sends one only to the nearest. A tune counted for a tempo that has
   * not come is counted for the one there is. `shift` is how far the beat has still to be moved on,
   * which the deck is aimed short by.
   */
  keepToLine(slot: S, shift = 0): void {
    const tune = slot.tune;
    const deck = slot.mix.playing;
    if (slot.state !== 'playing' || !slot.follows || tune?.beat == null || deck === null) return;
    if (!this.comingIn(tune, tune.beat, deck)) return;
    if (tune.pace !== 'follow' && !this.reaches(tune.beat, tune.ratio)) {
      this.count(tune, tune.beat);
      this.put(slot, false);
    }
    if (tune.pace !== 'follow') return;
    const aim = tune.line - shift;
    this.tell(slot, () => deck.repace((deckPace) => deckPace.align(aim)));
  }

  /** The tune in `slot` has been set down: a move can go back past what it was last told. */
  moved(slot: S): void {
    this.put(slot, this.holding === 'beat');
  }

  /** Tunes have moved from deck to deck, and the lead with its tune. */
  handedOver(moves: readonly { readonly from: DeckId; readonly to: DeckId }[]): void {
    const leader = movedLeader(this.leading, moves);
    if (leader !== this.leading) this.retake(leader);
    this.changed();
  }

  /** A deck has changed in a way the lead rules may turn on. */
  changed(): void {
    this.unsettled = true;
    this.changes++;
  }

  /** Passes the lead where the rules say, when something has changed. */
  settle(): void {
    if (!this.unsettled) return;
    this.unsettled = false;
    this.pass(settleLeader(this.leading, this.auto, this.leadDecks()));
  }

  /**
   * Keeps the clock's beat on a leader that does not follow, which laps and jumps may take off it.
   * Called at each wake: it holds no closure and allocates nothing when no frame has been rendered.
   */
  holdClock(): void {
    const slot = this.leading === null ? undefined : this.find(this.leading);
    const tune = slot?.tune;
    if (tune?.pace !== 'lead' || tune.beat === null) return;
    const deck = slot?.mix.playing;
    if (deck?.rendering !== true || deck.frontier === tune.lookedAt) return;
    tune.lookedAt = deck.frontier;
    const off = deck.pace.offBeat();
    // A leader whose tempo is past its reach drifts across beats, and is on none.
    const strayed =
      off !== null && Math.abs(off) > BEAT_TOLERANCE && this.reaches(tune.beat, tune.ratio);
    // A lap's gate-off takes the tick after it, so what it cost is known a frame on.
    if (strayed && tune.strayed) {
      tune.strayed = false;
      this.shiftBeat(off);
    } else {
      tune.strayed = strayed;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // The picture

  /** The clock's tempo as `hear` last read it. */
  get heardBpm(): number {
    return this.heard[0];
  }

  /**
   * Reads the leader and the clock's tempo as heard, the tempo on a silent desk being the one last
   * set. Once that has been heard there is no tempo to read until another is set. Allocates nothing.
   */
  hear(): void {
    this.hearLead();
    if (!this.unheard) return;
    for (const slot of this.decks()) {
      if (slot.mix.playing?.rendering === true) {
        const atMs = this.time.now() - this.aheadMs();
        this.heard[0] = this.clock.bpmAt(atMs);
        this.unheard = atMs < this.landsAtMs;
        return;
      }
    }
    this.heard[0] = this.clock.bpm;
  }

  /** Moves `shown` on, as `heardLeader` describes it. */
  private hearLead(): void {
    const leader = this.leading;
    if (leader === null || this.find(leader)?.heard.playing === true) this.shown = leader;
    else if (this.shown !== null && this.find(this.shown)?.heard.playing !== true)
      this.shown = null;
  }

  /**
   * What of the pictures may have changed since this was last asked: anything, when the desk changed
   * something, a deck's tune was heard to change or the tempo heard moved. Allocates nothing.
   */
  stirred(): Stirred {
    let rendered = 0;
    let turns = 0;
    for (const slot of this.decks()) {
      rendered += slot.mix.playing?.frontier ?? 0;
      turns += slot.heard.turns;
    }
    const moved =
      this.changes !== this.seenChanges ||
      turns !== this.seenTurns ||
      this.heard[0] !== this.seenBpm[0];
    if (!moved && rendered === this.seenFrames) return 'nothing';
    this.seenFrames = rendered;
    if (!moved) return 'on-beat';
    this.seenChanges = this.changes;
    this.seenTurns = turns;
    this.seenBpm[0] = this.heard[0];
    return 'all';
  }

  /** The slowest tempo the mix can be set to, which a leader narrows. */
  reachMin(): number {
    return this.reachAt(MIN_TEMPO, MIX_MIN_BPM);
  }

  /** As `reachMin`, the fastest. */
  reachMax(): number {
    return this.reachAt(MAX_TEMPO, MIX_MAX_BPM);
  }

  /** What the desk says of a deck as heard, or with `decided` as it has been decided. */
  deckPicture(slot: S, decided = false): DeckTempoPicture {
    const tune = decided ? slot.tune : slot.heard.tune;
    const playing = decided ? slot.state === 'playing' : slot.heard.playing;
    return {
      follows: slot.follows,
      bpm: this.bpmOf(tune, decided ? this.clock.bpm : this.heard[0]),
      ratio: this.ratioOf(tune),
      onBeat: this.onBeat(slot, tune, playing),
      canFollow: this.canFollow(tune),
      canLead: tune?.beat != null,
      canHalve: this.canStep(slot, tune, SLOWER),
      canDouble: this.canStep(slot, tune, FASTER),
    };
  }

  /** Whether `picture` still says what `deckPicture` would, looking only at what has `stirred`. */
  matches(picture: MixDeckPicture, slot: S, stirred: Stirred): boolean {
    if (stirred === 'nothing') return true;
    const tune = slot.heard.tune;
    if (picture.onBeat !== this.onBeat(slot, tune, slot.heard.playing)) return false;
    // The rest is worked out from numbers that would be boxed for every frame.
    if (stirred === 'on-beat') return true;
    return (
      picture.follows === slot.follows &&
      picture.bpm === this.bpmOf(tune, this.heard[0]) &&
      picture.ratio === this.ratioOf(tune) &&
      picture.canFollow === this.canFollow(tune) &&
      picture.canLead === (tune?.beat != null) &&
      picture.canHalve === this.canStep(slot, tune, SLOWER) &&
      picture.canDouble === this.canStep(slot, tune, FASTER)
    );
  }

  private bpmOf(tune: TuneTempo | null, mixBpm: number): number | null {
    if (tune === null || tune.beat === null) return null;
    const own = tune.beat.bpm;
    if (tune.pace === 'own') return own * tune.speed;
    // Past its reach a deck plays at the limit of its speed.
    return clamp(mixBpm / CLOCK_BEATS[tune.ratio], MIN_TEMPO * own, MAX_TEMPO * own);
  }

  private ratioOf(tune: TuneTempo | null): TempoRatio | null {
    return tune === null || tune.beat === null ? null : tune.ratio;
  }

  private onBeat(slot: S, tune: TuneTempo | null, playing: boolean): boolean {
    if (!playing || tune === null || tune !== slot.tune) return false;
    if (tune.beat === null || tune.pace === 'own') return false;
    const off = slot.mix.playing?.pace.offBeat() ?? null;
    // Within half a play call of it, in the clock's beats.
    return off !== null && Math.abs(off) <= CLOCK_BEATS[tune.ratio] / tune.beat.grid.beatFrames / 2;
  }

  private canFollow(tune: TuneTempo | null): boolean {
    const beat = tune?.beat;
    if (beat == null) return false;
    return (
      this.reaches(beat, 'half') || this.reaches(beat, 'normal') || this.reaches(beat, 'double')
    );
  }

  private canStep(
    slot: S,
    tune: TuneTempo | null,
    step: Readonly<Record<TempoRatio, TempoRatio | null>>,
  ): boolean {
    if (tune === null || tune.beat === null) return false;
    if (!slot.follows && slot.id !== this.leading) return false;
    const next = step[tune.ratio];
    return next !== null && this.reaches(tune.beat, next);
  }

  private reachAt(speed: number, unled: number): number {
    const tune = this.leading === null ? null : this.find(this.leading)?.tune;
    if (tune?.beat == null) return unled;
    return clamp(speed * tune.beat.bpm * CLOCK_BEATS[tune.ratio], MIX_MIN_BPM, MIX_MAX_BPM);
  }

  // ---------------------------------------------------------------------------------------------
  // Ratios

  /** Whether the tune can play at a mix's tempo of `bpm` counted as `ratio`. */
  private reaches(beat: Beat, ratio: TempoRatio, bpm = this.clock.bpm): boolean {
    const speed = bpm / (CLOCK_BEATS[ratio] * beat.bpm);
    return speed >= MIN_TEMPO - TOLERANCE && speed <= MAX_TEMPO + TOLERANCE;
  }

  /**
   * The ratio that takes the smallest change from the tune's own speed, by the logarithm, of those
   * in reach, or of all of them when none is. A tie is normal.
   */
  private pick(beat: Beat, bpm = this.clock.bpm): TempoRatio {
    let picked: TempoRatio = 'normal';
    let least = Number.POSITIVE_INFINITY;
    for (const ratio of RATIOS) {
      const needed = bpm / (CLOCK_BEATS[ratio] * beat.bpm);
      const cost = Math.abs(Math.log(needed)) + (this.reaches(beat, ratio, bpm) ? 0 : OUT_OF_REACH);
      if (cost < least - TOLERANCE) {
        picked = ratio;
        least = cost;
      }
    }
    return picked;
  }

  /** Counts the tune as `ratio`, forgetting another asked for it. */
  private countAs(tune: TuneTempo, ratio: TempoRatio): void {
    if (tune.asked !== ratio) tune.asked = null;
    tune.ratio = ratio;
  }

  /** Gives the tune the ratio asked for it while that is in reach, and one picked otherwise. */
  private count(tune: TuneTempo, beat: Beat): void {
    if (tune.asked !== null && this.reaches(beat, tune.asked)) {
      tune.ratio = tune.asked;
      return;
    }
    tune.asked = null;
    tune.ratio = this.pick(beat);
  }

  // ---------------------------------------------------------------------------------------------
  // The lead

  private leadDecks(): LeadDeck[] {
    return this.decks().map((slot) => {
      const tune = slot.tune;
      const beat = tune?.beat ?? null;
      return {
        deck: slot.id,
        playing: slot.state === 'playing',
        beat: beat !== null,
        follows: tune !== null && beat !== null && this.paceOf(slot, tune, beat) === 'follow',
        apart: slot.apart,
        since: tune?.since ?? 0,
      };
    });
  }

  private pass(leader: DeckId | null): void {
    if (leader === this.leading) return;
    const from = this.leading === null ? undefined : this.find(this.leading);
    this.retake(leader);
    const to = leader === null ? undefined : this.find(leader);
    if (to !== undefined) this.takeUp(to);
    if (from !== undefined) this.repaceIfChanged(from);
    if (to !== undefined) this.repaceIfChanged(to);
  }

  private retake(leader: DeckId | null): void {
    this.leading = leader;
    this.changes++;
    this.lead = this.clock.takeLead(leader ?? MIXER);
  }

  /**
   * A leader that does not follow brings its own speed: its tempo becomes the mix's, and its beat
   * the clock's. One that follows changes neither.
   */
  private takeUp(slot: S): void {
    const tune = slot.tune;
    const deck = slot.mix.playing;
    if (tune?.beat == null || deck === null) return;
    if (this.paceOf(slot, tune, tune.beat) === 'follow') return;
    const own = tune.beat.bpm * CLOCK_BEATS[tune.ratio];
    const bpm = clamp(own * this.speedOf(tune, deck), MIX_MIN_BPM, MIX_MAX_BPM);
    const dueMs = deck.rendering ? deck.nextDueMs : deck.startsAtMs;
    const comingIn = this.comingIn(tune, tune.beat, deck);
    this.shiftBeat(this.offsetOf(tune, tune.beat, deck, dueMs));
    if (Math.abs(bpm - this.clock.bpm) > bpm * TOLERANCE) this.landFrom(bpm, dueMs);
    // Others started on its line stay on it, wherever the beat went.
    if (comingIn) this.keepToLines();
  }

  /** Lands `bpm` no sooner than `dueMs`. */
  private landFrom(bpm: number, dueMs: number): void {
    // No sooner than any deck's next frame, so that no deck's due times turn back.
    let atMs = Math.max(this.time.now(), dueMs);
    for (const other of this.decks()) {
      const playing = other.mix.playing;
      if (playing?.rendering === true) atMs = Math.max(atMs, playing.nextDueMs);
    }
    this.land(bpm, atMs);
  }

  /**
   * How far the tune's beat is ahead of the clock's at `dueMs`; 0 with none. For a tune still coming
   * in on a line it is all of it, so that its first beat falls on the line; for any other, to the
   * nearest beat.
   */
  private offsetOf(tune: TuneTempo, beat: Beat, deck: Deck, dueMs: number): number {
    const { position } = deck;
    if (!inGridSpan(beat.grid, position) || !Number.isFinite(dueMs)) return 0;
    const clockBeats = CLOCK_BEATS[tune.ratio];
    if (this.comingIn(tune, beat, deck) && this.clock.beatAt(dueMs) <= tune.line) {
      const firstBeat = beat.grid.beatOneFrame % beat.grid.beatFrames;
      const toLine = ((firstBeat - position) * clockBeats) / beat.grid.beatFrames;
      return tune.line - toLine - this.clock.beatAt(dueMs);
    }
    const grain = Math.min(clockBeats, 1);
    const apart =
      ((position - beat.grid.beatOneFrame) * clockBeats) / beat.grid.beatFrames -
      this.clock.beatAt(dueMs);
    return apart - grain * Math.round(apart / grain);
  }

  /** Whether a tune started on a line is still short of its first beat. */
  private comingIn(tune: TuneTempo, beat: Beat, deck: Deck): boolean {
    const firstBeat = beat.grid.beatOneFrame % beat.grid.beatFrames;
    return !Number.isNaN(tune.line) && deck.lap === 0 && deck.position <= firstBeat;
  }

  // ---------------------------------------------------------------------------------------------
  // The clock

  /** Sets the tempo from `atMs` on. A tune that could not follow does once its ratio is in reach. */
  private land(bpm: number, atMs: number): void {
    this.lead.setTempo(bpm, atMs);
    this.landsAtMs = atMs;
    this.unheard = true;
    this.changes++;
    for (const slot of this.decks()) {
      const tune = slot.tune;
      if (!slot.follows || tune?.beat == null || tune.pace === 'follow') continue;
      if (this.reaches(tune.beat, tune.ratio)) this.put(slot, this.holding === 'beat');
    }
  }

  /** Moves the clock's beat on by `by`, from before any deck's next frame. */
  private shiftBeat(by: number): void {
    if (Math.abs(by) <= BEAT_TOLERANCE) return;
    const clock = this.clock;
    // Behind every frame not yet sent too, which a rewind renders again.
    let atMs = this.time.now() - this.aheadMs();
    for (const slot of this.decks()) {
      const deck = slot.mix.playing;
      if (deck?.rendering === true) atMs = Math.min(atMs, deck.nextDueMs);
    }
    const latest = clock.bpm;
    const standing = clock.bpmAt(atMs);
    // Placing a beat drops the changes after it, so a tempo still to land is set again.
    if (standing !== latest) this.lead.setTempo(standing, atMs);
    this.lead.placeBeat(clock.beatAt(atMs) + by, atMs);
    if (standing !== latest) this.lead.setTempo(latest, this.landsAtMs);
    this.changes++;
  }

  /** The furthest any output schedules ahead. */
  private aheadMs(): number {
    let aheadMs = 0;
    for (const slot of this.decks()) {
      aheadMs = Math.max(aheadMs, slot.output?.sink.capabilities.scheduleAheadMs ?? 0);
    }
    return aheadMs;
  }

  // ---------------------------------------------------------------------------------------------
  // The decks

  private find(id: DeckId): S | undefined {
    for (const slot of this.decks()) if (slot.id === id) return slot;
    return undefined;
  }

  private paceOf(slot: S, tune: TuneTempo, beat: Beat): Pace {
    // Once following, a tempo past its reach holds it at the limit of its speed.
    if (slot.follows && (tune.pace === 'follow' || this.reaches(beat, tune.ratio))) return 'follow';
    return slot.id === this.leading ? 'lead' : 'own';
  }

  private speedOf(tune: TuneTempo, deck: Deck): number {
    return tune.pace === 'own' ? tune.speed : deck.player.getSnapshot().tempo.multiplier;
  }

  private repaceIfChanged(slot: S): void {
    const tune = slot.tune;
    if (tune?.beat == null || this.paceOf(slot, tune, tune.beat) === tune.pace) return;
    this.put(slot, this.holding === 'beat');
  }

  /**
   * Puts on the tune's deck what the desk says of it: follow, ratio and hold, or its own speed.
   * `align` brings a following tune onto the beat. A paced deck's next frame falls on `atBeat`, or
   * with none on the clock's beat at the moment it is due.
   */
  private put(
    slot: S,
    align: boolean,
    deck: Deck | null = slot.mix.playing,
    atBeat = Number.NaN,
  ): void {
    const tune = slot.tune;
    if (tune?.beat == null || deck === null) return;
    this.changes++;
    const pace = this.paceOf(slot, tune, tune.beat);
    if (pace === 'own') {
      const speed = this.speedOf(tune, deck);
      tune.speed = speed;
      tune.pace = pace;
      this.tell(slot, () => deck.repace((deckPace) => deckPace.own(speed)));
      return;
    }
    tune.pace = pace;
    tune.strayed = false;
    const clock = this.clock;
    const { grid } = tune.beat;
    const ratio = tune.ratio;
    // A leader that does not follow keeps the tempo only: the clock is held to its beat.
    const hold = pace === 'lead' ? 'tempo' : this.holding;
    const aligns = align && pace === 'follow';
    this.tell(slot, () =>
      deck.repace((deckPace) => {
        deckPace.grid = grid;
        deckPace.ratio = ratio;
        // Setting the hold again would drop an align still owed.
        if (deckPace.hold !== hold) deckPace.hold = hold;
        deckPace.follow(Number.isNaN(atBeat) ? clock.beatAt(deck.nextDueMs) : atBeat);
        if (aligns) deckPace.align();
      }),
    );
  }
}
