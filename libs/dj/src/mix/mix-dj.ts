import { describeError } from '@sidablist/core';
import type { Deck, DeckHost, Loadable } from '../deck/deck.js';
import { DeckWake, IDLE_LOOKAHEAD_MS } from '../deck-wake.js';
import type { DeckId, DjInbound } from '../messages/commands.js';
import { validateInbound } from '../messages/validate.js';
import type { OpenedTune } from '../open-tune.js';
import type { DeckOutput, Heard, MixDj, MixDjPlugs } from '../plugs.js';
import type { MixCommand, StartFrom } from './commands.js';
import { HeardDeck, type Decided, type NextTune } from './heard.js';
import { MixDeck } from './mix-deck.js';
import type { MixDeckPicture, MixPicture } from './reports.js';
import { TempoDesk, TuneTempo, tuneTempo } from './tempo-desk.js';
import { validateMix } from './validate.js';

/** One deck of the desk: what has been decided of it, and what is heard of it. */
interface Slot extends Decided {
  readonly mix: MixDeck;
  readonly heard: HeardDeck;
  state: MixDeckPicture['state'];
  tag: string | null;
  next: NextTune | null;
  waiting: StartFrom | null;
  group: Group | null;
  apart: boolean;
  muted: boolean;
  follows: boolean;
  /** The tempo of the tune in the deck; null with none. */
  tune: TuneTempo | null;
  /** The tempo of the readied tune, once it has opened. */
  readied: TuneTempo | null;
  /** The output the deck has. */
  output: DeckOutput | null;
  /** The output last asked for it, which it has once the turn's outputs are given. */
  asked: DeckOutput | null;
  /** Orders the asks, so that the latest for one sink has it. */
  askedAt: number;
  removed: boolean;
}

/** A start still waiting for the tunes of some of its decks. */
interface Group {
  readonly members: Slot[];
}

type Command<K extends MixCommand['kind']> = Extract<MixCommand, { kind: K }>;
type DeckMixCommand = Exclude<
  MixCommand,
  Command<'start' | 'hand-over' | 'hold' | 'lead' | 'auto-lead' | 'tempo'>
>;

/**
 * The desk that mixes. `mix` commands own every deck's transport and tempo and act at once on what
 * has been decided; `mixReport` and `heardAt` follow the sound, which trails it. Its tempo, its
 * leader and what follows are `TempoDesk`'s. A deck that fails fails alone. One wake runs while a
 * deck renders, a start waits or something is still to be heard, and a wake with nothing changed
 * allocates nothing.
 */
export function createMixDj(plugs: MixDjPlugs): MixDj {
  return new MixDesk(plugs);
}

class MixDesk implements MixDj {
  private readonly slots = new Map<DeckId, Slot>();
  /** The decks in the order they were added, which the wake and the picture follow. */
  private order: Slot[] = [];
  private readonly groups: Group[] = [];
  private readonly wake: DeckWake;
  private readonly host: DeckHost;
  private readonly tempo: TempoDesk<Slot>;
  private sent: MixPicture | null = null;
  private asks = 0;
  private outputsAsked = false;
  private turnDue = false;
  /** A call or a wake is at work, and follows the wake itself when it is done. */
  private busy = false;
  private disposed = false;

  constructor(private readonly plugs: MixDjPlugs) {
    this.wake = new DeckWake(plugs.wake, () => this.onWake());
    this.host = {
      syncWake: () => {
        if (this.busy || this.disposed) return;
        this.follow();
        if (!this.rendering()) this.changed();
      },
      deckFailed: (deck, error) => this.deckFailed(deck, error),
    };
    this.tempo = new TempoDesk<Slot>(
      plugs.time,
      () => this.order,
      (slot, work) => this.tell(slot, work),
    );
    this.publish();
  }

  send(message: DjInbound): void {
    if (this.disposed) return;
    const verdict = validateInbound(message);
    if (!verdict.ok) {
      this.refuse(verdict.reason);
      return;
    }
    const inbound = verdict.message;
    switch (inbound.kind) {
      case 'add-deck':
        this.act(() => this.addDeck(inbound.deck));
        return;
      case 'remove-deck':
      case 'describe':
      case 'registers':
      case 'keep-deliveries':
      case 'deliveries':
        break;
      default:
        this.refuse(`${inbound.kind}: the mix owns transport and tempo`);
        return;
    }
    const slot = this.slots.get(inbound.deck);
    if (slot === undefined) {
      this.refuse(`${inbound.kind}: unknown deck ${inbound.deck}`);
      return;
    }
    this.act(() => {
      if (inbound.kind === 'remove-deck') this.removeDeck(slot);
      else this.tell(slot, () => slot.mix.request(inbound));
    });
  }

  setOutput(deck: DeckId, output: DeckOutput | null): void {
    if (this.disposed) return;
    const slot = this.slots.get(deck);
    if (slot === undefined) {
      this.plugs.log?.warn(`dj: setOutput on unknown deck ${deck} ignored`);
      return;
    }
    if (output !== null && !(Number.isFinite(output.lookaheadMs) && output.lookaheadMs > 0)) {
      this.plugs.log?.warn(`dj: refused output for deck ${deck}: lookaheadMs must be above 0`);
      return;
    }
    slot.asked = output;
    slot.askedAt = ++this.asks;
    this.outputsAsked = true;
    this.changed();
  }

  mix(command: MixCommand): void {
    if (this.disposed) return;
    this.act(() => {
      this.applyOutputs();
      this.tempo.settle();
      const verdict = validateMix(command);
      if (verdict.ok) this.run(command);
      else this.refuse(verdict.reason ?? 'mix command');
    });
  }

  heardAt(deck: DeckId, atMs: number, into: Heard): boolean {
    const slot = this.slots.get(deck);
    return slot !== undefined && slot.heard.heardAt(atMs, into);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.plugs.wake.stop();
    for (const slot of this.order) this.disposeSlot(slot);
    this.slots.clear();
    this.order = [];
    this.groups.length = 0;
  }

  // ---------------------------------------------------------------------------------------------
  // Commands

  private run(command: MixCommand): void {
    switch (command.kind) {
      case 'start':
        this.start(command.starts);
        return;
      case 'hand-over':
        this.handOver(command.moves);
        return;
      case 'hold':
        this.tempo.setHold(command.what);
        return;
      case 'auto-lead':
        this.tempo.setAutoLead(command.on);
        return;
      case 'tempo':
        this.tempo.setTempo(command.bpm);
        return;
      case 'lead': {
        const reason = this.tempo.ask(command.deck);
        if (reason !== null) this.refuse(`lead: ${reason}`);
        return;
      }
    }
    const slot = this.slots.get(command.deck);
    if (slot === undefined) {
      this.refuse(`${command.kind}: unknown deck ${command.deck}`);
      return;
    }
    this.tell(slot, () => {
      const reason = this.toDeck(slot, command);
      if (reason !== null) this.refuse(`${command.kind}: ${reason}`);
    });
  }

  /** A command for one deck; why it is refused, having changed nothing, or null. */
  private toDeck(slot: Slot, command: DeckMixCommand): string | null {
    const is = `deck ${slot.id} is ${slot.state}`;
    switch (command.kind) {
      case 'ready':
        this.ready(slot, command);
        return null;
      case 'unready':
        if (slot.next === null) return `deck ${slot.id} has no tune readied`;
        slot.next = null;
        slot.readied = null;
        slot.mix.unready();
        if (slot.waiting === 'next') this.leave(slot);
        return null;
      case 'cancel':
        if (slot.group === null) return `no start is waiting on deck ${slot.id}`;
        this.leave(slot);
        return null;
      case 'pause':
        if (slot.state !== 'playing' && slot.state !== 'stopped') return is;
        this.hold(slot, 'paused');
        return null;
      case 'stop': {
        const waited = slot.group !== null;
        this.leave(slot);
        if (slot.state === 'playing' || slot.state === 'paused') this.hold(slot, 'stopped');
        else if (!waited) return is;
        return null;
      }
      case 'eject':
        if (slot.state === 'empty') return is;
        slot.mix.eject();
        this.empty(slot);
        return null;
      case 'mute':
        this.mute(slot, command.on);
        return null;
      case 'apart':
        slot.apart = command.on;
        if (command.on) this.tempo.apart(slot);
        else this.tempo.changed();
        return null;
      case 'follow':
        this.tempo.follow(slot, command.on);
        return null;
      case 'ratio':
        return this.tempo.setRatio(slot, command.ratio);
    }
  }

  private ready(slot: Slot, command: Command<'ready'>): void {
    const next: NextTune = { tag: command.tag, state: 'opening', error: null };
    slot.next = next;
    slot.readied = null;
    slot.mix.unready();
    const { tune, subtune, trackLoop, grid, ratio } = command;
    // A `fetchOpened` that throws is a tune that failed to open, as one that rejects is.
    new Promise<OpenedTune>((resolve) => resolve(this.plugs.fetchOpened(tune, subtune))).then(
      (opened) =>
        this.act(() => {
          const load = { opened, tune, trackLoop, grid, muted: slot.muted };
          this.take(slot, next, load, ratio);
        }),
      (error: unknown) => this.act(() => this.failToOpen(slot, next, describeError(error))),
    );
  }

  /** Puts an opened tune behind the one in the deck, unless a later `ready` or `unready` came first. */
  private take(slot: Slot, next: NextTune, load: Loadable, ratio: Command<'ready'>['ratio']): void {
    if (this.disposed || slot.removed || slot.next !== next) return;
    try {
      if (slot.mix.ready(load)) {
        next.state = 'ready';
        slot.readied = tuneTempo(load.grid, load.opened.playIntervalUs, ratio);
      } else this.failToOpen(slot, next, 'the deck could not take the tune');
    } catch (error) {
      this.failToOpen(slot, next, describeError(error));
    }
  }

  private failToOpen(slot: Slot, next: NextTune, reason: string): void {
    if (this.disposed || slot.removed || slot.next !== next) return;
    next.state = 'failed';
    next.error = reason;
    this.plugs.log?.warn(`dj: deck ${slot.id}: '${next.tag}' failed to open: ${reason}`);
  }

  /** Puts the decks named into one waiting start, which the call that follows starts when it can. */
  private start(starts: Command<'start'>['starts']): void {
    const picked: { readonly slot: Slot; readonly from: StartFrom }[] = [];
    for (const { deck, from } of starts) {
      const slot = this.slots.get(deck);
      const reason = slot === undefined ? `unknown deck ${deck}` : this.startRefusal(slot, from);
      if (slot === undefined || reason !== null) {
        this.refuse(`start: ${reason}`);
        return;
      }
      picked.push({ slot, from });
    }
    const group: Group = { members: [] };
    for (const { slot, from } of picked) {
      this.leave(slot);
      slot.group = group;
      slot.waiting = from;
      group.members.push(slot);
    }
    this.groups.push(group);
  }

  /** Why `slot` cannot be started from `from`; null when it can. */
  private startRefusal(slot: Slot, from: StartFrom): string | null {
    const deck = `deck ${slot.id}`;
    if (slot.output === null) return `${deck} has no output`;
    if (from === 'next') return slot.next === null ? `${deck} has no tune readied` : null;
    if (from === 'top') {
      return slot.state === 'empty' || slot.state === 'failed' ? `${deck} holds no tune` : null;
    }
    if (slot.state !== 'paused' && slot.state !== 'stopped') {
      return `${deck} is ${slot.state}, not held`;
    }
    // A pause that has to wait for the sink leaves the deck rendering for up to its lookahead.
    const held = slot.mix.playing;
    return held?.rendering === true && held.whenSettled() === null
      ? `${deck} has not come to a halt yet`
      : null;
  }

  /** Takes a deck out of the start it waits in. */
  private leave(slot: Slot): void {
    const group = slot.group;
    if (group === null) return;
    slot.group = null;
    slot.waiting = null;
    group.members.splice(group.members.indexOf(slot), 1);
    if (group.members.length === 0) this.groups.splice(this.groups.indexOf(group), 1);
  }

  /** Starts every waiting start whose tunes are all ready. Allocates nothing while none is. */
  private settleGroups(): void {
    let i = 0;
    while (i < this.groups.length) {
      if (this.fireIfReady(this.groups[i])) i = 0;
      else i++;
    }
  }

  /** Leaves out of `group` what failed to open and starts the rest once ready; false while it waits. */
  private fireIfReady(group: Group): boolean {
    const members = group.members;
    for (let i = members.length - 1; i >= 0; i--) {
      const slot = members[i];
      if (slot.waiting === 'next' && slot.next?.state === 'failed') {
        this.plugs.log?.warn(`dj: left deck ${slot.id} out of a start: its tune failed to open`);
        this.leave(slot);
      }
    }
    if (members.length === 0) return true;
    for (const slot of members) {
      if (slot.waiting === 'next' && slot.next?.state !== 'ready') return false;
    }
    this.groups.splice(this.groups.indexOf(group), 1);
    const now = this.plugs.time.now();
    for (const slot of members) {
      const from = slot.waiting;
      slot.group = null;
      slot.waiting = null;
      if (from !== null) this.fire(slot, from, now);
    }
    return true;
  }

  /** Starts one deck of a start, now: from here it is decided, and it is shown once it is heard. */
  private fire(slot: Slot, from: StartFrom, now: number): void {
    const reason = this.startRefusal(slot, from);
    if (reason !== null) {
      this.plugs.log?.warn(`dj: left out of a start: ${reason}`);
      return;
    }
    this.tell(slot, () => {
      const used = from === 'next' ? slot.next : null;
      const tag = used === null ? slot.tag : used.tag;
      const tune = (from === 'next' ? slot.readied : slot.tune) ?? new TuneTempo(null, null);
      const previous = slot.mix.playing;
      const started = slot.mix.startAt(from, now, undefined, (incoming) =>
        this.tempo.starting(slot, tune, incoming, from),
      );
      const deck = slot.mix.playing;
      // With nothing taken over and nothing held, the mix deck has said why.
      if (deck === null || tag === null || (from !== 'here' && deck === previous)) return;
      started.catch((error: unknown) => this.deckFailed(deck, error));
      if (used !== null) {
        slot.next = null;
        slot.readied = null;
      }
      slot.tag = tag;
      slot.state = 'playing';
      const carried = from === 'here';
      slot.heard.started(
        { from, tag, next: used, tune },
        deck,
        carried ? now : deck.startsAtMs,
        carried ? null : slot.mix.gaveWayAtMs,
      );
      this.tempo.started(slot);
    });
  }

  private handOver(moves: Command<'hand-over'>['moves']): void {
    const pairs: { readonly from: Slot; readonly to: Slot }[] = [];
    for (const move of moves) {
      const from = this.slots.get(move.from);
      const to = this.slots.get(move.to);
      let reason: string | null = null;
      if (from === undefined) reason = `unknown deck ${move.from}`;
      else if (to === undefined) reason = `unknown deck ${move.to}`;
      else if (from.state !== 'playing') reason = `deck ${from.id} is not playing`;
      else if (to.output === null) reason = `deck ${to.id} has no output`;
      if (from === undefined || to === undefined || reason !== null) {
        this.refuse(`hand-over: ${reason}`);
        return;
      }
      pairs.push({ from, to });
    }
    // Every tune comes off its output before any is set down on another.
    const lifted: {
      readonly from: Slot;
      readonly to: Slot;
      readonly tune: Deck;
      readonly tag: string;
      readonly tempo: TuneTempo | null;
    }[] = [];
    for (const { from, to } of pairs) {
      this.tell(from, () => {
        const tune = from.mix.lift();
        if (tune === null || from.tag === null) return;
        lifted.push({ from, to, tune, tag: from.tag, tempo: from.tune });
      });
    }
    // One deck that cannot give up its tune calls the whole move off: the others take theirs back.
    if (lifted.length < pairs.length) {
      this.plugs.log?.warn('dj: called off a hand-over: not every deck could give up its tune');
      for (const { from, tune } of lifted) this.tell(from, () => this.setDown(from, tune));
      return;
    }
    for (const { from } of pairs) {
      if (!pairs.some((pair) => pair.to === from)) this.empty(from);
    }
    for (const { to } of pairs) {
      if (!pairs.some((pair) => pair.from === to)) this.tell(to, () => to.mix.eject());
    }
    const now = this.plugs.time.now();
    this.tempo.handedOver(moves);
    for (const { to, tune, tag, tempo } of lifted) {
      if (to.waiting !== 'next') this.leave(to);
      to.tag = tag;
      to.tune = tempo;
      to.state = 'playing';
      this.tell(to, () => {
        // Read first: setting the tune down renders past the first frame it has not sounded.
        const { frontier, nextDueMs } = tune;
        to.mix.setDown(tune);
        to.heard.movedIn(tune, tag, tempo, frontier, nextDueMs, now);
        this.tempo.moved(to);
      });
    }
  }

  private hold(slot: Slot, as: 'paused' | 'stopped'): void {
    slot.mix.hold(as);
    slot.state = as;
    slot.heard.silent(as, slot.tag, slot.mix.playing, null, this.plugs.time.now(), slot.tune);
    this.tempo.changed();
  }

  /** The deck's tune has gone, and with it any start of it that still waits. */
  private empty(slot: Slot): void {
    slot.state = 'empty';
    slot.tag = null;
    slot.tune = null;
    if (slot.waiting !== 'next') this.leave(slot);
    slot.heard.silent('empty', null, null, null, this.plugs.time.now(), null);
    this.tempo.changed();
  }

  private mute(slot: Slot, on: boolean): void {
    if (slot.muted === on) return;
    slot.muted = on;
    slot.mix.setMuted(on);
    const deck = slot.mix.playing;
    // A sounding deck is muted from the next frame it renders, a silent one at once.
    const sounding = slot.state === 'playing' && deck?.rendering === true;
    slot.heard.mute(on, sounding ? deck.nextDueMs : null);
  }

  private addDeck(id: DeckId): void {
    if (this.slots.has(id)) {
      this.refuse(`add-deck: deck ${id} already exists`);
      return;
    }
    const slot: Slot = {
      id,
      mix: new MixDeck(id, this.plugs, this.host, {
        loops: this.plugs.loops ?? true,
        beatClock: this.tempo.clock,
      }),
      heard: new HeardDeck(),
      state: 'empty',
      tag: null,
      next: null,
      waiting: null,
      group: null,
      apart: false,
      muted: false,
      follows: false,
      tune: null,
      readied: null,
      output: null,
      asked: null,
      askedAt: 0,
      removed: false,
    };
    this.slots.set(id, slot);
    this.order = [...this.order, slot];
  }

  private removeDeck(slot: Slot): void {
    this.leave(slot);
    this.tell(slot, () => slot.mix.eject());
    slot.removed = true;
    this.slots.delete(slot.id);
    this.order = this.order.filter((other) => other !== slot);
    this.disposeSlot(slot);
    this.tempo.changed();
  }

  private disposeSlot(slot: Slot): void {
    try {
      slot.mix.dispose();
    } catch (error) {
      this.plugs.log?.warn(`dj: deck ${slot.id} failed as it went: ${describeError(error)}`);
    }
  }

  private refuse(reason: string): void {
    this.plugs.log?.warn(`dj: refused ${reason}`);
  }

  // ---------------------------------------------------------------------------------------------
  // Outputs

  private applyOutputs(): void {
    if (this.outputsAsked) this.giveOutputs();
  }

  /**
   * Gives the decks the outputs asked since the last time: every tune comes off before any goes on.
   * Apart from `applyOutputs` because its closures would be allocated for on every call.
   */
  private giveOutputs(): void {
    this.outputsAsked = false;
    const order = this.order;
    for (const slot of order) {
      const sink = slot.asked?.sink;
      if (sink === undefined) continue;
      if (order.some((other) => other.asked?.sink === sink && other.askedAt > slot.askedAt)) {
        this.plugs.log?.warn(`dj: deck ${slot.id} lost its output to a deck given it later`);
        slot.asked = null;
      }
    }
    const lifted = new Map<Slot, Deck>();
    for (const slot of order) {
      if ((slot.asked?.sink ?? null) === (slot.output?.sink ?? null)) continue;
      this.tell(slot, () => {
        const tune = slot.mix.lift();
        if (tune !== null) lifted.set(slot, tune);
      });
    }
    for (const slot of order) {
      const output = slot.asked;
      if (output === slot.output) continue;
      slot.output = output;
      if (output !== null) slot.heard.sink = output.sink;
      this.tell(slot, () => this.setDown(slot, lifted.get(slot)));
    }
  }

  /** Puts `slot` on the output it now has, and sets down there the tune that was lifted off it. */
  private setDown(slot: Slot, tune: Deck | undefined): void {
    slot.mix.setOutput(slot.output);
    if (tune === undefined) return;
    slot.mix.setDown(tune);
    if (slot.output !== null) this.tempo.moved(slot);
    if (slot.state !== 'playing') return;
    if (slot.output === null) this.hold(slot, 'stopped');
    else slot.heard.movedWire(tune, this.plugs.time.now());
  }

  // ---------------------------------------------------------------------------------------------
  // Failure

  /** Tells a deck something; what it throws fails that deck alone. */
  private tell(slot: Slot, work: () => void): void {
    try {
      work();
    } catch (error) {
      this.fail(slot, error);
    }
  }

  /** Marks one deck failed and silences its output; the others carry on. */
  private fail(slot: Slot, error: unknown): void {
    if (this.disposed || slot.removed) return;
    const reason = describeError(error);
    this.plugs.log?.warn(`dj: deck ${slot.id} failed: ${reason}`);
    slot.mix.fail();
    slot.state = 'failed';
    slot.tune = null;
    if (slot.waiting !== 'next') this.leave(slot);
    slot.heard.silent('failed', slot.tag, null, reason, this.plugs.time.now(), null);
    this.tempo.changed();
  }

  /** A deck failed in work nothing waited on: the deck it is in play on is the one that failed. */
  private deckFailed(deck: Deck, error: unknown): void {
    const slot = this.order.find((candidate) => candidate.mix.playing === deck);
    if (slot === undefined) {
      this.plugs.log?.warn(`dj: a deck no longer in play failed: ${describeError(error)}`);
      return;
    }
    this.act(() => this.fail(slot, error));
  }

  // ---------------------------------------------------------------------------------------------
  // The wake and the picture

  /** Runs a call that changes the desk, then follows the wake and sees that the change is shown. */
  private act(work: () => void): void {
    const nested = this.busy;
    this.busy = true;
    try {
      work();
      if (!nested) {
        this.settleGroups();
        this.tempo.settle();
      }
    } finally {
      this.busy = nested;
    }
    if (nested) return;
    this.follow();
    this.changed();
  }

  /** Looks at the desk again after this turn: for outputs asked and, on a silent desk, a picture. */
  private changed(): void {
    if (this.turnDue || this.disposed) return;
    this.turnDue = true;
    void Promise.resolve().then(() => this.turn());
  }

  private turn(): void {
    this.turnDue = false;
    if (this.disposed) return;
    this.busy = true;
    try {
      this.applyOutputs();
      if (!this.rendering()) this.observe(this.plugs.time.now());
      this.settleGroups();
      this.tempo.settle();
    } finally {
      this.busy = false;
    }
    this.follow();
    // A deck that renders has a wake coming, which sends the picture.
    if (!this.rendering()) this.publish();
  }

  private onWake(): void {
    if (this.disposed) return;
    this.busy = true;
    try {
      this.applyOutputs();
      const now = this.plugs.time.now();
      for (const slot of this.order) {
        try {
          slot.mix.wake(now);
        } catch (error) {
          this.fail(slot, error);
        }
      }
      this.observe(now);
      this.settleGroups();
      this.tempo.settle();
      this.tempo.holdClock();
    } finally {
      this.busy = false;
    }
    this.follow();
    this.publish();
  }

  /** Takes in, for every deck, a failed engine, a tune at its end and what has been heard. */
  private observe(now: number): void {
    for (const slot of this.order) {
      try {
        this.observeDeck(slot, now);
      } catch (error) {
        this.fail(slot, error);
      }
    }
  }

  private observeDeck(slot: Slot, now: number): void {
    const deck = slot.mix.playing;
    if (deck !== null && slot.state !== 'failed') {
      const failure = deck.engineError;
      if (failure !== null) {
        this.fail(slot, failure);
        return;
      }
      if (slot.state === 'playing' && deck.rendering && deck.atEnd && !slot.heard.ending) {
        slot.heard.ends(deck, slot.tag ?? '', slot.tune);
      }
    }
    if (slot.heard.advance(now) && slot.state === 'playing' && deck?.atEnd === true) {
      slot.state = 'ended';
      slot.mix.silence();
      this.tempo.changed();
    }
  }

  private rendering(): boolean {
    for (const slot of this.order) if (slot.mix.playing?.rendering === true) return true;
    return false;
  }

  /** Keeps the wake running while a deck renders, a start waits or something is still to be heard. */
  private follow(): void {
    if (this.disposed) return;
    let shortest = Number.POSITIVE_INFINITY;
    let owed = this.groups.length > 0;
    for (const slot of this.order) {
      const deck = slot.mix.playing;
      if (deck !== null) {
        if (deck.rendering && deck.lookaheadMs < shortest) shortest = deck.lookaheadMs;
        if (slot.state !== 'failed' && deck.engineError !== null) owed = true;
      }
      if (slot.heard.pending) owed = true;
    }
    const idle = shortest === Number.POSITIVE_INFINITY && owed;
    this.wake.follow(idle ? IDLE_LOOKAHEAD_MS : shortest);
  }

  /** Sends a picture when anything in it differs from the last one's. */
  private publish(): void {
    const order = this.order;
    const tempo = this.tempo;
    const last = this.sent;
    tempo.hear();
    const stirred = tempo.stirred();
    let playing = false;
    let same = last !== null && last.decks.length === order.length;
    for (let i = 0; i < order.length; i++) {
      const slot = order[i];
      if (slot.heard.playing && !slot.apart) playing = true;
      if (!same || last === null) continue;
      const deck = last.decks[i];
      same = slot.heard.matches(deck, slot) && (!stirred || tempo.matches(deck, slot));
    }
    if (same && last !== null && last.playing === playing && (!stirred || this.mixStands(last))) {
      return;
    }
    this.sent = this.picture(playing);
    this.plugs.mixReport(this.sent);
  }

  /** Apart from `publish` because its closure would be allocated for on every call. */
  private picture(playing: boolean): MixPicture {
    const tempo = this.tempo;
    return {
      kind: 'mix',
      atMs: this.plugs.time.now(),
      playing,
      bpm: tempo.heardBpm,
      reach: { min: tempo.reachMin(), max: tempo.reachMax() },
      leader: tempo.leader,
      autoLead: tempo.autoLead,
      hold: tempo.hold,
      decks: this.order.map((slot) => ({
        ...slot.heard.picture(slot),
        ...tempo.deckPicture(slot),
      })),
    };
  }

  /** Whether `picture` still says what the tempo desk would of the mix as a whole. */
  private mixStands(picture: MixPicture): boolean {
    const tempo = this.tempo;
    return (
      picture.bpm === tempo.heardBpm &&
      picture.leader === tempo.leader &&
      picture.autoLead === tempo.autoLead &&
      picture.hold === tempo.hold &&
      picture.reach.min === tempo.reachMin() &&
      picture.reach.max === tempo.reachMax()
    );
  }
}
