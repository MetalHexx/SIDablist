import { IDLE_ENGINE, tuneId } from './rules.js';
import type {
  ClipId,
  ClipMove,
  EngineClient,
  EngineCommand,
  EngineDeck,
  EngineProgress,
  EngineState,
  EngineTune,
  EngineTunes,
  HeldTune,
  TempoHold,
} from './types.js';

/** The client, with the two hands `createAppCore` holds. */
export interface LinkedEngineClient extends EngineClient {
  /** Playback is linked, or linked again after a restart. */
  attach(send: (command: EngineCommand) => void): void;
  /** What playback sent. */
  receiveState(state: EngineState): void;
  receiveTunes(tunes: readonly EngineTune[], all: boolean): void;
  receiveProgress(progress: EngineProgress): void;
}

/** The app core's end of the engine link, with no playback linked until `attach`. */
export function createEngineClient(): LinkedEngineClient {
  let state = IDLE_ENGINE;
  let tunes: EngineTunes = {};
  let link: ((command: EngineCommand) => void) | null = null;

  // What an interface has declared; null is what it never did, and so is never said.
  let ownDecks: readonly EngineDeck[] | null = null;
  let borrowing: EngineDeck | null = null;
  let mixing: { readonly auto: boolean; readonly hold: TempoHold } | null = null;
  let tempo: number | null = null;
  let held: readonly HeldTune[] | null = null;

  const listeners = new Set<() => void>();
  const progressListeners = new Set<(progress: EngineProgress) => void>();

  function notify(): void {
    for (const listener of [...listeners]) listener();
  }

  function sendArrange(moves: readonly ClipMove[], gone: readonly ClipId[]): void {
    const own = ownDecks ?? [];
    const decks = borrowing ? [...own, borrowing] : own;
    link?.({ kind: 'arrange', decks, moves, gone });
  }

  function sendMix(): void {
    if (mixing) link?.({ kind: 'mix', ...mixing });
  }

  /** Gives the bytes of each file not in `given`, then names every subtune wanted. */
  function sendTunes(list: readonly HeldTune[], given: Set<string>): void {
    for (const { sidHash, bytes } of list) {
      if (given.has(sidHash)) continue;
      given.add(sidHash);
      link?.({ kind: 'give-tune', sidHash, bytes });
    }
    const wanted = list.flatMap(({ sidHash, subtunes }) =>
      subtunes.map((subtune) => ({ sidHash, subtune })),
    );
    link?.({ kind: 'ready-tunes', tunes: wanted });
  }

  return {
    get state() {
      return state;
    },
    get tunes() {
      return tunes;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onProgress(listener) {
      progressListeners.add(listener);
      return () => {
        progressListeners.delete(listener);
      };
    },
    arrange(decks, moves = [], gone = []) {
      ownDecks = decks;
      sendArrange(moves, gone);
    },
    borrow(deck) {
      borrowing = deck && {
        id: deck.id,
        device: deck.device,
        sync: false,
        muted: false,
        borrows: true,
      };
      sendArrange([], []);
    },
    mix({ auto, hold }) {
      mixing = { auto, hold };
      sendMix();
    },
    readyTunes(list) {
      const given = new Set(held?.map((tune) => tune.sidHash));
      held = list;
      sendTunes(list, given);
    },
    send(command) {
      if (command.kind === 'tempo') tempo = command.bpm;
      link?.(command);
    },
    attach(send) {
      // Unlinked while the subscribers hear of it, so what they declare then is said once, in order.
      link = null;
      state =
        tempo === null || tempo === IDLE_ENGINE.bpm ? IDLE_ENGINE : { ...IDLE_ENGINE, bpm: tempo };
      tunes = {};
      notify();

      link = send;
      if (ownDecks || borrowing) sendArrange([], []);
      sendMix();
      if (tempo !== null) send({ kind: 'tempo', bpm: tempo });
      if (held) sendTunes(held, new Set());
    },
    receiveState(received) {
      tempo = received.bpm;
      const next = keepSame(state, received);
      if (next === state) return;
      state = next;
      notify();
    },
    receiveTunes(received, all) {
      const merged: Record<string, EngineTune> = all ? {} : { ...tunes };
      for (const entry of received) merged[tuneId(entry.tune)] = entry;
      const next = keepSame(tunes, merged);
      if (next === tunes) return;
      tunes = next;
      notify();
    },
    receiveProgress(progress) {
      for (const listener of [...progressListeners]) listener(progress);
    },
  };
}

/**
 * `next`, with every part that equals its counterpart in `previous` swapped for that counterpart,
 * so it is `previous` itself when nothing differs. Takes plain data only.
 */
function keepSame<T>(previous: unknown, next: T): T {
  if (!isObject(previous) || !isObject(next)) return next;

  if (Array.isArray(next)) {
    if (!Array.isArray(previous)) return next;
    const before = new Map(previous.map((item, index) => [pairingKey(item, index), item]));
    const items = next.map((item, index) => keepSame(before.get(pairingKey(item, index)), item));
    const same =
      items.length === previous.length &&
      items.every((item, index) => Object.is(item, previous[index]));
    return (same ? previous : items) as T;
  }

  const entries = Object.entries(next).map(
    ([key, value]) => [key, keepSame(previous[key], value)] as const,
  );
  const same =
    entries.length === Object.keys(previous).length &&
    entries.every(([key, value]) => Object.is(value, previous[key]));
  return (same ? previous : Object.fromEntries(entries)) as T;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** What pairs a list entry with its earlier self when the list has changed: its id, else its place. */
function pairingKey(item: unknown, index: number): unknown {
  return isObject(item) ? (item['id'] ?? item['clip'] ?? index) : index;
}
