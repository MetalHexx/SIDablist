import { describeError, frames, milliseconds } from '@sidablist/core';
import { Deck, LET_GO_MS, type DeckHost, type DeckOptions, type Loadable } from '../deck/deck.js';
import type { DeckId, DjRequest } from '../messages/commands.js';
import type { DeckOutput, DjPlugs } from '../plugs.js';
import { createGateOff } from './gate-off.js';

/**
 * The two decks behind one deck id: one playing, one ready with the next tune. It is the only thing
 * that moves a sink between them, so a tune is taken over at an exact moment with no gap: the far
 * end is not stopped and started again, which would reset the chip.
 *
 * Commands for the tune in the deck go to `playing`; the ready deck reports nothing to the host.
 */
export class MixDeck {
  private playingDeck: Deck | null;
  private readyDeck: Deck | null = null;
  private output: DeckOutput | null = null;
  /** The tune `ready` put in the ready deck; null once it has been started or dropped. */
  private readied: Loadable | null = null;
  private muted = false;
  private keptDeliveries = 0;
  private gaveWayMs: number | null = null;
  private readonly gateOff = createGateOff();

  constructor(
    readonly id: DeckId,
    private readonly plugs: DjPlugs,
    private readonly host: DeckHost,
    private readonly options: DeckOptions = {},
  ) {
    this.playingDeck = this.make();
    this.spare();
  }

  /**
   * The deck whose tune is played or held; null after `lift` or `fail`, until a tune is set down or
   * started, or a request asks.
   */
  get playing(): Deck | null {
    return this.playingDeck;
  }

  /**
   * The due time from which the tune the last start took over from is never heard; null when none
   * was sounding.
   */
  get gaveWayAtMs(): number | null {
    return this.gaveWayMs;
  }

  /** How long one frame of the sounding tune lasts, in milliseconds; 0 with none sounding. */
  get soundingFrameMs(): number {
    const deck = this.playingDeck;
    return deck?.rendering === true ? deck.frameMs : 0;
  }

  /**
   * The soonest a tune can come in, asked at `nowMs`, without `startAt` putting it back: now, but
   * over a sounding tune not before a take-over still to sound, nor before its voices can be let go.
   */
  soonestStartMs(nowMs: number): number {
    const deck = this.playingDeck;
    if (deck?.rendering !== true) return nowMs;
    const aheadMs = this.output?.sink.capabilities.scheduleAheadMs ?? 0;
    return Math.max(nowMs, deck.startsAtMs, nowMs - aheadMs + LET_GO_MS);
  }

  /**
   * Points the deck at an output, or takes it off with null. A tune in the deck moves to it. To
   * exchange the outputs of two decks, lift both first.
   */
  setOutput(output: DeckOutput | null): void {
    if (output === this.output) return;
    if (output !== null && !(Number.isFinite(output.lookaheadMs) && output.lookaheadMs > 0)) {
      this.warn('refused an output: lookaheadMs must be above 0');
      return;
    }
    if (output !== null && output.sink === this.output?.sink) {
      this.output = output;
      // The same sink is retuned where it is, with no stop and start.
      this.playingDeck?.setOutput(output);
      return;
    }
    const tune = this.lift();
    this.output = output;
    if (tune !== null) this.setDown(tune);
  }

  /**
   * Puts `load` in the ready deck, for `startAt('next', …)`; false when the deck could not take it.
   * A deck that throws on the way is let go of, and the throw passed on.
   */
  ready(load: Loadable): boolean {
    try {
      this.readied = this.putInSpare(load) === null ? null : load;
    } catch (error) {
      this.discardSpare();
      throw error;
    }
    return this.readied !== null;
  }

  /** Forgets the readied tune. */
  unready(): void {
    this.readied = null;
  }

  /**
   * Starts a tune with its first frame due at `dueMs`: `next` is the readied one, `top` the one in
   * the deck again, `here` the one in the deck, held, from where it is. `next` and `top` take over
   * from a sounding tune, and enter at `frame` when one is given. A take-over named for before the
   * moment of the one still to sound happens at that moment, and one named too soon for the voices
   * to be let go first happens as soon as they can have been. `prepare` is handed the deck that is
   * about to start, while it is still held. Resolves once the deck has started.
   */
  startAt(
    from: 'next' | 'top' | 'here',
    dueMs: number,
    frame?: number,
    prepare?: (deck: Deck) => void,
  ): Promise<void> {
    if (from === 'here') return this.carryOn(dueMs, prepare);
    const load = from === 'next' ? this.readied : (this.playingDeck?.reload ?? null);
    if (load === null) {
      this.warn(`nothing to start from '${from}'`);
      return Promise.resolve();
    }
    const incoming = from === 'next' ? this.readyDeck : this.putInSpare(load);
    if (incoming === null) return Promise.resolve();
    // A take-over that threw may have left the readied tune placed further on.
    if (frame !== undefined || incoming.position !== 0) incoming.placeAt(frame ?? 0);
    const started = this.takeOver(incoming, dueMs, prepare);
    // Only now: a take-over that threw leaves the readied tune where it was.
    if (from === 'next') this.readied = null;
    // `top` used the ready deck: the tune readied before goes into the one that has just given way.
    if (from === 'top' && this.readied !== null) this.ready(this.readied);
    return started;
  }

  /** Pauses or stops where the deck is. */
  hold(as: 'paused' | 'stopped'): void {
    this.playingDeck?.hold(as);
  }

  /** Silences the deck and takes its tune out. */
  eject(): void {
    const deck = this.playingDeck;
    if (deck === null) return;
    deck.lift(this.gateOff());
    deck.eject();
  }

  /**
   * Takes the tune off the deck with its place kept, and silences the output. Every deck in a move
   * is lifted before any tune is set down. Null when the deck holds no tune.
   */
  lift(): Deck | null {
    const deck = this.playingDeck;
    if (deck === null || !deck.holdsTune) return null;
    deck.lift(this.gateOff());
    this.playingDeck = null;
    return deck;
  }

  /** Puts a lifted tune in this deck and on its output, playing on if it was. */
  setDown(tune: Deck): void {
    const displaced = this.playingDeck;
    if (displaced !== null && displaced !== tune) {
      displaced.lift(this.gateOff());
      displaced.release();
      displaced.setReporting(false);
      if (this.readyDeck === null) this.readyDeck = displaced;
      else displaced.dispose();
    }
    tune.id = this.id;
    this.playingDeck = tune;
    this.dress(tune);
    if (this.output !== null) tune.setDown(this.output);
  }

  /** Takes the sound off the output at once; the tune is held where it was last heard. */
  silence(): void {
    const deck = this.playingDeck;
    if (deck === null || !deck.rendering) return;
    deck.lift(this.gateOff());
    deck.hold('paused');
  }

  /** Mutes every tune this deck plays, or lets them sound again. */
  setMuted(muted: boolean): void {
    if (muted === this.muted) return;
    this.muted = muted;
    this.playingDeck?.setMuted(muted);
  }

  /** Answers a request about the tune in the deck, or about an empty deck when it holds none. */
  request(request: DjRequest): void {
    if (request.kind === 'keep-deliveries') this.keptDeliveries = request.capacity;
    this.playingDeck ??= this.make();
    this.playingDeck.request(request);
  }

  /**
   * Silences the output and lets go of the tune in play, which has failed; the deck is left with no
   * tune in it. Whatever the failed deck or its sink throws on the way is logged.
   */
  fail(): void {
    const deck = this.playingDeck;
    this.playingDeck = null;
    const sink = this.output?.sink;
    this.attempt(() => deck?.release());
    if (sink !== undefined) {
      this.attempt(() => sink.reset());
      this.attempt(() => sink.deliverNow(this.gateOff()));
      this.attempt(() => sink.end());
    }
    this.attempt(() => deck?.dispose());
  }

  /** The package's wake, for the deck in play. */
  wake(nowMs: number): void {
    this.playingDeck?.wake(nowMs);
  }

  /** Disposes both decks, silencing a sounding one. A lifted tune that was not set down is the caller's. */
  dispose(): void {
    const sink = this.output?.sink;
    // A disposed deck ends its sink without taking back what it holds, which would sound after.
    if (sink !== undefined && this.playingDeck?.rendering === true) {
      this.attempt(() => sink.reset());
      this.attempt(() => sink.deliverNow(this.gateOff()));
    }
    this.playingDeck?.dispose();
    this.readyDeck?.dispose();
  }

  private warn(message: string): void {
    this.plugs.log?.warn(`dj: deck ${this.id}: ${message}`);
  }

  private attempt(work: () => void): void {
    try {
      work();
    } catch (error) {
      this.warn(`while letting go of a deck: ${describeError(error)}`);
    }
  }

  private make(): Deck {
    return new Deck(this.id, this.plugs, this.host, this.options);
  }

  /**
   * The ready deck, made when a move has left the pair one short, or in place of one still waiting
   * on its engine, which can take no tune.
   */
  private spare(): Deck {
    if (this.readyDeck !== null && this.readyDeck.whenSettled() !== null) this.discardSpare();
    if (this.readyDeck === null) {
      this.readyDeck = this.make();
      this.readyDeck.setReporting(false);
    }
    return this.readyDeck;
  }

  private discardSpare(): void {
    const spare = this.readyDeck;
    this.readyDeck = null;
    this.attempt(() => spare?.dispose());
  }

  /** Gives a deck coming into play what belongs to this deck and not to its tune. */
  private dress(deck: Deck): void {
    if (deck.isMuted !== this.muted) deck.setMuted(this.muted);
    if (deck.keptDeliveries !== this.keptDeliveries) {
      deck.request({ kind: 'keep-deliveries', deck: this.id, capacity: this.keptDeliveries });
    }
  }

  /** Puts `load` in the ready deck, sized for the output; null when it could not take it. */
  private putInSpare(load: Loadable): Deck | null {
    const spare = this.spare();
    if (this.output !== null) spare.fit(this.output);
    return spare.putOpened(load.opened, load) ? spare : null;
  }

  /** Puts `incoming` in play from `dueMs`, and makes the deck that was playing the ready one. */
  private takeOver(
    incoming: Deck,
    dueMs: number,
    prepare: ((deck: Deck) => void) | undefined,
  ): Promise<void> {
    const outgoing = this.playingDeck;
    const output = this.output;
    const sounding = outgoing?.rendering === true;
    // What gave way to a tune still to sound plays up to that moment, so nothing can come in sooner.
    let atMs = sounding ? Math.max(dueMs, outgoing.startsAtMs) : dueMs;
    this.gaveWayMs = null;
    if (sounding) {
      const slotMs = outgoing.finishBefore(atMs);
      if (output !== null) this.letVoicesGo(output, slotMs, outgoing.position);
      const aheadMs = output?.sink.capabilities.scheduleAheadMs ?? 0;
      const nowMs = this.plugs.time.now();
      this.gaveWayMs = slotMs ?? nowMs - aheadMs;
      // A gate-off goes out no sooner than now, and a voice needs it `LET_GO_MS` before it is struck
      // again: a sink that schedules less far ahead than that puts the new tune back by the rest.
      if (output !== null) atMs = Math.max(atMs, nowMs - aheadMs + LET_GO_MS);
    }
    outgoing?.release();
    outgoing?.setReporting(false);
    // Before joining: a joined tap counts a change logged before its `begin` as far off.
    this.dress(incoming);
    prepare?.(incoming);
    if (output !== null) {
      if (sounding) incoming.join(output);
      else incoming.attach(output);
    }
    incoming.setReporting(true);
    this.playingDeck = incoming;
    this.readyDeck = outgoing;
    return this.start(incoming, atMs);
  }

  /** The gate-off in the slot the outgoing tune gave up, or at once when that slot has sounded. */
  private letVoicesGo(output: DeckOutput, slotMs: number | null, position: number): void {
    if (slotMs === null) output.sink.deliverNow(this.gateOff());
    else output.sink.deliver(this.gateOff(), frames(position), milliseconds(slotMs), false);
  }

  private carryOn(dueMs: number, prepare: ((deck: Deck) => void) | undefined): Promise<void> {
    const deck = this.playingDeck;
    if (deck === null) {
      this.warn("nothing to start from 'here'");
      return Promise.resolve();
    }
    prepare?.(deck);
    if (this.output !== null) deck.attach(this.output);
    return this.start(deck, dueMs);
  }

  private start(deck: Deck, dueMs: number): Promise<void> {
    return deck.startAt(dueMs).then(() => deck.wake(this.plugs.time.now()));
  }
}
