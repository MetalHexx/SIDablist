import type { DeckId, DeviceId, EngineDeck, EngineDeckState } from '@live-sid/core';
import { NTSC_PHI2_HZ, PAL_PHI2_HZ, frames, type EngineLog, type SidSink } from '@sidablist/core';
import type { DeckOutput, MixDj } from '@sidablist/dj';
import type { OpenDevice } from '../devices/device-manager.js';
import { LOOKAHEAD_MS } from '../timing/ahead.js';

/** Who has a device it does not own: a deck that borrows, or whatever `lend` gave it to. */
export interface Borrower {
  readonly device: DeviceId;
  /** The deck that borrows; null for what is no deck of the engine's. */
  readonly deck: DeckId | null;
  /** Makes it silent on the device. */
  readonly giveUp: () => void;
}

/**
 * Who has which device. A device is with the deck that owns it, or lent to one borrower. Changes
 * here reach the mix only with `apply` and `drop`, so that what is given up is silent first.
 */
export interface Outputs {
  /** The decks there are now. One no longer listed has no device, and is kept until `forget`. */
  list(decks: readonly EngineDeck[]): void;
  forget(deck: DeckId): void;
  /** The device the deck has as its own, or borrows on; null with none. */
  deviceOf(deck: DeckId): DeviceId | null;
  /** The deck of the mix that owns the device. */
  ownerOf(device: DeviceId): DeckId | null;
  stateOf(deck: DeckId): EngineDeckState['output'];
  /** The open handles of the deck's device, whether or not the deck has it at the moment. */
  openFor(deck: DeckId): OpenDevice | null;
  /** Whether the deck is to have an output: its device is ready and is not with another. */
  holds(deck: DeckId): boolean;
  readonly borrower: Borrower | null;
  /** Lends a device. Whoever borrowed before gives up. */
  lend(borrower: Borrower): void;
  /** The borrower of this device gives up. */
  takeBack(device: DeviceId): void;
  /** Ends the loan without asking anything of the borrower. */
  release(): void;
  /** The borrowing deck carries on with its loan on another device. */
  follow(device: DeviceId): void;
  /**
   * Gives every deck the output it should have. A deck in `carrying` keeps the tune it is about to
   * hand over: its output is left, or, when another deck is given it, swapped for one to nowhere.
   */
  apply(carrying?: ReadonlySet<DeckId>): void;
  /** Takes the output off every deck on this device. */
  drop(device: DeviceId): void;
}

/** A sink with no device behind it. It holds nothing, so every frame it is handed has passed. */
function createNowhereSink(): SidSink {
  let delivered = 0;
  const ignore = (): void => undefined;
  return {
    capabilities: {
      perWriteOffsets: false,
      cancellation: false,
      scheduleAheadMs: null,
      preservesWriteOrder: false,
    },
    begin() {
      delivered = 0;
    },
    end: ignore,
    deliver() {
      delivered++;
    },
    deliverNow: ignore,
    retime: ignore,
    reset() {
      delivered = 0;
    },
    readAt: () => ({ kind: 'unknown', inFlight: 0 }),
    passedCount: () => frames(delivered),
    replaceFrom: () => frames(delivered),
  };
}

export function createOutputs(options: {
  readonly devices: { available(id: DeviceId): OpenDevice | null };
  readonly dj: Pick<MixDj, 'setOutput'>;
  /** Has the mix give the outputs asked for, so that what it stands says them. */
  readonly commit: () => void;
  readonly log?: EngineLog;
}): Outputs {
  const { devices, dj, commit, log } = options;
  const owned = new Map<DeckId, { readonly device: DeviceId | null; readonly borrows: boolean }>();
  /** What each deck was last given. */
  const given = new Map<DeckId, DeckOutput | null>();
  let borrower: Borrower | null = null;

  const deviceOf = (deck: DeckId): DeviceId | null => owned.get(deck)?.device ?? null;

  function openFor(deck: DeckId): OpenDevice | null {
    const device = deviceOf(deck);
    return device === null ? null : devices.available(device);
  }

  function outputFor(deck: DeckId): DeckOutput | null {
    const open = openFor(deck);
    if (open === null) return null;
    const lent = owned.get(deck)?.borrows
      ? borrower?.deck !== deck
      : borrower?.device === deviceOf(deck);
    if (lent) return null;
    return {
      sink: open.sink,
      targetClockHz: open.device.clock === 'pal' ? PAL_PHI2_HZ : NTSC_PHI2_HZ,
      lookaheadMs: LOOKAHEAD_MS,
    };
  }

  function give(deck: DeckId, output: DeckOutput | null): boolean {
    const held = given.get(deck) ?? null;
    if (held?.sink === output?.sink && held?.targetClockHz === output?.targetClockHz) return false;
    given.set(deck, output);
    dj.setOutput(deck, output);
    return true;
  }

  function giveUp(last: Borrower): void {
    try {
      last.giveUp();
    } catch (error) {
      log?.error(`a borrower of ${last.device} did not give it up: ${String(error)}`);
    }
  }

  function takeBack(device: DeviceId): void {
    const last = borrower;
    if (last?.device !== device) return;
    borrower = null;
    giveUp(last);
  }

  return {
    list(decks) {
      for (const deck of owned.keys()) owned.set(deck, { device: null, borrows: false });
      const taken = new Set<DeviceId>();
      for (const deck of decks) {
        const borrows = deck.borrows === true;
        let device = deck.device;
        if (!borrows && device !== null) {
          if (taken.has(device)) device = null;
          else taken.add(device);
        }
        owned.set(deck.id, { device, borrows });
      }
    },

    forget(deck) {
      owned.delete(deck);
      given.delete(deck);
    },

    deviceOf,

    ownerOf(device) {
      for (const [deck, own] of owned) if (!own.borrows && own.device === device) return deck;
      return null;
    },

    stateOf(deck) {
      if (deviceOf(deck) === null) return 'none';
      return openFor(deck) === null ? 'missing' : 'ready';
    },

    openFor,

    holds: (deck) => outputFor(deck) !== null,

    get borrower() {
      return borrower;
    },

    lend(next) {
      const last = borrower;
      const same =
        last !== null &&
        last.device === next.device &&
        last.deck === next.deck &&
        (next.deck !== null || last.giveUp === next.giveUp);
      borrower = next;
      if (last !== null && !same) giveUp(last);
    },

    takeBack,

    release() {
      borrower = null;
    },

    follow(device) {
      if (borrower !== null) borrower = { ...borrower, device };
    },

    apply(carrying) {
      const wanted = [...owned.keys()].map((deck) => [deck, outputFor(deck)] as const);
      const claimed = new Set(wanted.map(([, output]) => output?.sink));
      let changed = false;
      for (const [deck, output] of wanted) {
        const held = given.get(deck) ?? null;
        let next = output;
        if (next === null && held !== null && carrying?.has(deck)) {
          if (!claimed.has(held.sink)) continue;
          next = { ...held, sink: createNowhereSink() };
        }
        changed = give(deck, next) || changed;
      }
      if (changed) commit();
    },

    drop(device) {
      let changed = false;
      for (const deck of owned.keys()) {
        if (deviceOf(deck) === device) changed = give(deck, null) || changed;
      }
      if (changed) commit();
    },
  };
}
