import { frames, milliseconds } from '@sidablist/core';
import { Deck, type DeckHost, type Loadable } from '../deck/deck.js';
import type { DeckId } from '../messages/commands.js';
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
  private readonly gateOff = createGateOff();

  constructor(
    readonly id: DeckId,
    private readonly plugs: DjPlugs,
    private readonly host: DeckHost,
  ) {
    this.playingDeck = new Deck(id, plugs, host);
    this.spare();
  }

  /** The deck whose tune is played or held; null after `lift`, until a tune is set down or started. */
  get playing(): Deck | null {
    return this.playingDeck;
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

  /** Puts `load` in the ready deck, for `startAt('next', …)`. */
  ready(load: Loadable): void {
    this.readied = this.putInSpare(load) === null ? null : load;
  }

  /** Forgets the readied tune. */
  unready(): void {
    this.readied = null;
  }

  /**
   * Starts a tune with its first frame due at `dueMs`: `next` is the readied one, `top` the one in
   * the deck again, `here` the one in the deck, held, from where it is. `next` and `top` take over
   * from a sounding tune, and enter at `frame` when one is given. A take-over named for before the
   * moment of the one still to sound happens at that moment. Resolves once the deck has started.
   */
  startAt(from: 'next' | 'top' | 'here', dueMs: number, frame?: number): Promise<void> {
    if (from === 'here') return this.carryOn(dueMs);
    const load = from === 'next' ? this.readied : (this.playingDeck?.reload ?? null);
    if (load === null) {
      this.warn(`nothing to start from '${from}'`);
      return Promise.resolve();
    }
    const incoming = from === 'next' ? this.readyDeck : this.putInSpare(load);
    if (incoming === null) return Promise.resolve();
    if (from === 'next') this.readied = null;
    if (frame !== undefined) incoming.placeAt(frame);
    const started = this.takeOver(incoming, dueMs);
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
    if (this.output !== null) tune.setDown(this.output);
  }

  /** Takes the sound off the output at once; the tune is held where it was last heard. */
  silence(): void {
    const deck = this.playingDeck;
    if (deck === null || !deck.rendering) return;
    deck.lift(this.gateOff());
    deck.hold('paused');
  }

  /** The package's wake, for the deck in play. */
  wake(nowMs: number): void {
    this.playingDeck?.wake(nowMs);
  }

  /** Disposes both decks. A lifted tune that was not set down is the caller's. */
  dispose(): void {
    this.playingDeck?.dispose();
    this.readyDeck?.dispose();
  }

  private warn(message: string): void {
    this.plugs.log?.warn(`dj: deck ${this.id}: ${message}`);
  }

  /** The ready deck, made when a move has left the pair one short. */
  private spare(): Deck {
    if (this.readyDeck === null) {
      this.readyDeck = new Deck(this.id, this.plugs, this.host);
      this.readyDeck.setReporting(false);
    }
    return this.readyDeck;
  }

  /** Puts `load` in the ready deck, sized for the output; null when it could not take it. */
  private putInSpare(load: Loadable): Deck | null {
    const spare = this.spare();
    if (this.output !== null) spare.fit(this.output);
    return spare.putOpened(load.opened, load) ? spare : null;
  }

  /** Puts `incoming` in play from `dueMs`, and makes the deck that was playing the ready one. */
  private takeOver(incoming: Deck, dueMs: number): Promise<void> {
    const outgoing = this.playingDeck;
    const output = this.output;
    const sounding = outgoing?.rendering === true;
    // What gave way to a tune still to sound plays up to that moment, so nothing can come in sooner.
    const atMs = sounding ? Math.max(dueMs, outgoing.startsAtMs) : dueMs;
    if (sounding) {
      const slotMs = outgoing.finishBefore(atMs);
      if (output !== null) this.letVoicesGo(output, slotMs, outgoing.position);
    }
    outgoing?.release();
    outgoing?.setReporting(false);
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

  private carryOn(dueMs: number): Promise<void> {
    const deck = this.playingDeck;
    if (deck === null) {
      this.warn("nothing to start from 'here'");
      return Promise.resolve();
    }
    if (this.output !== null) deck.attach(this.output);
    return this.start(deck, dueMs);
  }

  private start(deck: Deck, dueMs: number): Promise<void> {
    return deck.startAt(dueMs).then(() => deck.wake(this.plugs.time.now()));
  }
}
