/**
 * Where the keyboard is on the grid, and what is selected. The selection is of slots, filled or
 * not, and of one thing at a time everywhere else.
 */
import { allTracks, findDeck, findTrack, openTracks, placedClips } from './find.js';
import type { Arrangement, DeckId, PlacedClip, SlotRef, TrackId } from './types.js';

export type DeckControl =
  'restart' | 'play' | 'stop' | 'mute' | 'sync' | 'master' | 'half' | 'double' | 'device';

/** A deck's controls as they sit at its foot, top row first: what the arrows move between. */
export const DECK_CONTROL_ROWS: readonly (readonly DeckControl[])[] = [
  ['restart', 'play', 'stop'],
  ['mute', 'sync', 'master'],
  ['half', 'double'],
  ['device'],
];

export type Cursor =
  | ({ readonly at: 'slot' } & SlotRef)
  | { readonly at: 'track'; readonly track: TrackId }
  | { readonly at: 'deck'; readonly deck: DeckId }
  | { readonly at: 'deck-control'; readonly deck: DeckId; readonly control: DeckControl }
  /** A row's launch. */
  | { readonly at: 'row'; readonly row: number }
  /** The control after the last deck. */
  | { readonly at: 'add-deck' };

export interface GridSelection {
  /** One thing at a time. */
  readonly cursor: Cursor;
  /** Empty ones too, leftmost then topmost; empty unless the cursor is in a slot. */
  readonly slots: readonly SlotRef[];
  /** The corner a range is measured from. */
  readonly anchor: SlotRef | null;
}

export type SelectHow = 'only' | 'range' | 'toggle';

type Arrow = 'up' | 'down' | 'left' | 'right';

export type CursorStep = Arrow | `extend-${Arrow}` | 'first' | 'last' | 'leave';

function cursorOn({ track, row }: SlotRef): Cursor {
  return { at: 'slot', track, row };
}

function sameSlot(x: SlotRef, y: SlotRef): boolean {
  return x.track === y.track && x.row === y.row;
}

function slotKey({ track, row }: SlotRef): string {
  return `${row}/${track}`;
}

function isOpen(a: Arrangement, track: TrackId): boolean {
  return findTrack(a, track)?.track.folded === false;
}

/** The slots that are on open tracks, once each, leftmost then topmost. */
function inOrder(a: Arrangement, slots: readonly SlotRef[]): readonly SlotRef[] {
  const columns = new Map(openTracks(a).map((track, column) => [track.id, column]));
  const kept = new Map<string, SlotRef>();
  for (const { track, row } of slots) {
    if (columns.has(track)) kept.set(slotKey({ track, row }), { track, row });
  }
  const columnOf = (slot: SlotRef): number => columns.get(slot.track) ?? 0;
  return [...kept.values()].sort((x, y) => columnOf(x) - columnOf(y) || x.row - y.row);
}

/** That thing alone. */
export function goTo(cursor: Cursor): GridSelection {
  if (cursor.at !== 'slot') return { cursor, slots: [], anchor: null };
  const slot = { track: cursor.track, row: cursor.row };
  return { cursor, slots: [slot], anchor: slot };
}

/**
 * A press on a slot. `range` takes the rectangle from the anchor, stepping over folded tracks.
 * `toggle` adds or removes the one slot, moves the anchor there, and never leaves nothing selected.
 * A slot of a folded track is ignored.
 */
export function selectSlot(
  a: Arrangement,
  selection: GridSelection,
  at: SlotRef,
  how: SelectHow,
): GridSelection {
  if (!isOpen(a, at.track)) return selection;
  const slot = { track: at.track, row: at.row };
  const { anchor, slots: before } = selection;
  if (how === 'only' || before.length === 0) return goTo(cursorOn(slot));
  if (how === 'toggle') {
    const others = before.filter((other) => !sameSlot(other, slot));
    let slots = others.length > 0 ? others : before;
    if (others.length === before.length) slots = inOrder(a, [...before, slot]);
    return { cursor: cursorOn(slot), slots, anchor: slot };
  }
  const columns = openTracks(a);
  const start = columns.findIndex((track) => track.id === anchor?.track);
  if (anchor === null || start === -1) return goTo(cursorOn(slot));
  const end = columns.findIndex((track) => track.id === slot.track);
  const slots: SlotRef[] = [];
  for (const track of columns.slice(Math.min(start, end), Math.max(start, end) + 1)) {
    const bottom = Math.max(anchor.row, slot.row);
    for (let row = Math.min(anchor.row, slot.row); row <= bottom; row += 1) {
      slots.push({ track: track.id, row });
    }
  }
  return { cursor: cursorOn(slot), slots, anchor };
}

/** A group that has just landed: the cursor goes to the first of it. */
export function selectSlots(
  a: Arrangement,
  selection: GridSelection,
  slots: readonly SlotRef[],
): GridSelection {
  const kept = inOrder(a, slots);
  if (kept.length === 0) return selection;
  return { cursor: cursorOn(kept[0]), slots: kept, anchor: kept[0] };
}

/** Every clip on an open track. */
export function selectEveryClip(a: Arrangement, selection: GridSelection): GridSelection {
  return selectSlots(a, selection, [...placedClips(a).values()]);
}

const selected = new WeakMap<GridSelection, ReadonlySet<string>>();

/** Asked for every cell on screen, so it costs the same however many are selected. */
export function isSelected(selection: GridSelection, slot: SlotRef): boolean {
  let keys = selected.get(selection);
  if (keys === undefined) {
    keys = new Set(selection.slots.map(slotKey));
    selected.set(selection, keys);
  }
  return keys.has(slotKey(slot));
}

function sameCursor(x: Cursor, y: Cursor): boolean {
  switch (x.at) {
    case 'slot':
      return y.at === 'slot' && sameSlot(x, y);
    case 'track':
      return y.at === 'track' && x.track === y.track;
    case 'deck':
      return y.at === 'deck' && x.deck === y.deck;
    case 'deck-control':
      return y.at === 'deck-control' && x.deck === y.deck && x.control === y.control;
    case 'row':
      return y.at === 'row' && x.row === y.row;
    case 'add-deck':
      return y.at === 'add-deck';
  }
}

/** A right-click: inside the selection it keeps it, elsewhere it selects that alone. */
export function aimAt(selection: GridSelection, target: Cursor): GridSelection {
  const inside =
    target.at === 'slot' ? isSelected(selection, target) : sameCursor(selection.cursor, target);
  return inside ? selection : goTo(target);
}

/** The clips in the selected slots, leftmost then topmost. */
export function pickedClips(a: Arrangement, selection: GridSelection): readonly PlacedClip[] {
  return [...placedClips(a).values()].filter((placed) => isSelected(selection, placed));
}

/** The selected track: the one that holds whatever is selected. */
export function trackAt(cursor: Cursor): TrackId | null {
  return cursor.at === 'slot' || cursor.at === 'track' ? cursor.track : null;
}

/** The selected deck: the one that holds whatever is selected. */
export function deckAt(a: Arrangement, cursor: Cursor): DeckId | null {
  if (cursor.at === 'deck' || cursor.at === 'deck-control') return cursor.deck;
  const track = trackAt(cursor);
  return track === null ? null : (findTrack(a, track)?.deck.id ?? null);
}

/** Where a cursor goes when its deck is gone: to the deck that took its place. */
function placeOfDeck(before: Arrangement, after: Arrangement, deck: DeckId): Cursor {
  const next = after.decks[before.decks.findIndex((d) => d.id === deck)];
  return next ? { at: 'deck', deck: next.id } : { at: 'add-deck' };
}

/** Where a cursor goes when its track is gone. */
function placeOfTrack(before: Arrangement, after: Arrangement, track: TrackId): Cursor {
  const was = findTrack(before, track);
  if (was === null) return { at: 'add-deck' };
  const deck = findDeck(after, was.deck.id);
  if (deck === null) return placeOfDeck(before, after, was.deck.id);
  const next = deck.tracks[was.deck.tracks.indexOf(was.track)];
  return next ? { at: 'track', track: next.id } : { at: 'deck', deck: deck.id };
}

function settleSlots(
  before: Arrangement,
  after: Arrangement,
  selection: GridSelection,
  cursor: SlotRef,
): GridSelection {
  const held = findTrack(after, cursor.track);
  if (held?.track.folded) return goTo({ at: 'track', track: cursor.track });
  let slots = inOrder(after, selection.slots);
  if (held === null && slots.length === 0) {
    return goTo(placeOfTrack(before, after, cursor.track));
  }
  const at = held === null ? slots[0] : { track: cursor.track, row: cursor.row };
  if (slots.length === 0) slots = [at];
  const { anchor } = selection;
  const anchored = anchor !== null && isOpen(after, anchor.track) ? anchor : at;
  const unchanged =
    held !== null &&
    anchored === anchor &&
    slots.length === selection.slots.length &&
    slots.every((slot, i) => sameSlot(slot, selection.slots[i]));
  return unchanged ? selection : { cursor: cursorOn(at), slots, anchor: anchored };
}

/**
 * After an edit, drops what is gone or folded away. A cursor left with nothing goes to the track
 * that took its place in the deck, else to the deck, else to the deck that took its place, else to
 * `add-deck`. A cursor in a slot whose track has folded goes to that track.
 */
export function settleSelection(
  before: Arrangement,
  after: Arrangement,
  selection: GridSelection,
): GridSelection {
  const { cursor } = selection;
  switch (cursor.at) {
    case 'slot':
      return settleSlots(before, after, selection, cursor);
    case 'track':
      return findTrack(after, cursor.track)
        ? selection
        : goTo(placeOfTrack(before, after, cursor.track));
    case 'deck':
    case 'deck-control':
      return findDeck(after, cursor.deck)
        ? selection
        : goTo(placeOfDeck(before, after, cursor.deck));
    case 'row':
    case 'add-deck':
      return selection;
  }
}

function fromSlot(a: Arrangement, { track, row }: SlotRef, arrow: Arrow): Cursor | null {
  if (arrow === 'up') return row > 0 ? cursorOn({ track, row: row - 1 }) : { at: 'track', track };
  if (arrow === 'down') return cursorOn({ track, row: row + 1 });
  const columns = openTracks(a);
  const column = columns.findIndex((t) => t.id === track);
  if (column === -1) return null;
  const next = columns[column + (arrow === 'left' ? -1 : 1)];
  if (next) return cursorOn({ track: next.id, row });
  return arrow === 'right' ? { at: 'row', row } : null;
}

function fromTrack(a: Arrangement, id: TrackId, arrow: Arrow): Cursor | null {
  const found = findTrack(a, id);
  if (found === null) return null;
  if (arrow === 'up') return { at: 'deck', deck: found.deck.id };
  if (arrow === 'down') return found.track.folded ? null : cursorOn({ track: id, row: 0 });
  const tracks = allTracks(a);
  const next = tracks[tracks.indexOf(found.track) + (arrow === 'left' ? -1 : 1)];
  if (next) return { at: 'track', track: next.id };
  return arrow === 'right' ? { at: 'add-deck' } : null;
}

function fromDeck(a: Arrangement, id: DeckId, arrow: Arrow): Cursor | null {
  const at = a.decks.findIndex((deck) => deck.id === id);
  if (at === -1) return null;
  if (arrow === 'up') return { at: 'deck-control', deck: id, control: 'device' };
  if (arrow === 'down') {
    const first = a.decks[at].tracks[0];
    return first ? { at: 'track', track: first.id } : null;
  }
  const next = a.decks[at + (arrow === 'left' ? -1 : 1)];
  if (next) return { at: 'deck', deck: next.id };
  return arrow === 'right' ? { at: 'add-deck' } : null;
}

function fromDeckControl(
  a: Arrangement,
  id: DeckId,
  control: DeckControl,
  arrow: Arrow,
): Cursor | null {
  const at = a.decks.findIndex((deck) => deck.id === id);
  if (at === -1) return null;
  const line = DECK_CONTROL_ROWS.findIndex((controls) => controls.includes(control));
  const place = DECK_CONTROL_ROWS[line].indexOf(control);
  const on = (deck: DeckId, next: DeckControl): Cursor => ({
    at: 'deck-control',
    deck,
    control: next,
  });
  if (arrow === 'up' || arrow === 'down') {
    const controls = DECK_CONTROL_ROWS[line + (arrow === 'up' ? -1 : 1)];
    if (controls) return on(id, controls[Math.min(place, controls.length - 1)]);
    return arrow === 'down' ? { at: 'deck', deck: id } : null;
  }
  const side = arrow === 'left' ? -1 : 1;
  const controls = DECK_CONTROL_ROWS[line];
  const along = controls[place + side];
  if (along) return on(id, along);
  const deck = a.decks[at + side];
  return deck ? on(deck.id, controls[side === 1 ? 0 : controls.length - 1]) : null;
}

function fromRow(a: Arrangement, row: number, arrow: Arrow): Cursor | null {
  switch (arrow) {
    case 'up':
      return row > 0 ? { at: 'row', row: row - 1 } : { at: 'add-deck' };
    case 'down':
      return { at: 'row', row: row + 1 };
    case 'left': {
      const last = openTracks(a).at(-1);
      return last ? cursorOn({ track: last.id, row }) : null;
    }
    case 'right':
      return null;
  }
}

function fromAddDeck(a: Arrangement, arrow: Arrow): Cursor | null {
  switch (arrow) {
    case 'up':
      return null;
    case 'down':
    case 'right':
      return { at: 'row', row: 0 };
    case 'left': {
      const last = a.decks.at(-1);
      return last ? { at: 'deck', deck: last.id } : null;
    }
  }
}

function beside(a: Arrangement, cursor: Cursor, arrow: Arrow): Cursor | null {
  switch (cursor.at) {
    case 'slot':
      return fromSlot(a, cursor, arrow);
    case 'track':
      return fromTrack(a, cursor.track, arrow);
    case 'deck':
      return fromDeck(a, cursor.deck, arrow);
    case 'deck-control':
      return fromDeckControl(a, cursor.deck, cursor.control, arrow);
    case 'row':
      return fromRow(a, cursor.row, arrow);
    case 'add-deck':
      return fromAddDeck(a, arrow);
  }
}

/** The first or last track: its slot in the same row from a slot or a row, otherwise its header. */
function endmost(a: Arrangement, cursor: Cursor, end: 'first' | 'last'): Cursor | null {
  const inRows = cursor.at === 'slot' || cursor.at === 'row';
  const tracks = inRows ? openTracks(a) : allTracks(a);
  const track = tracks.at(end === 'first' ? 0 : -1);
  if (!track) return null;
  return inRows ? cursorOn({ track: track.id, row: cursor.row }) : { at: 'track', track: track.id };
}

/** The track that holds the cursor; a deck's first track; from elsewhere, the first of all. */
function outOf(a: Arrangement, cursor: Cursor): Cursor | null {
  const held = trackAt(cursor);
  if (held !== null) return { at: 'track', track: held };
  const deck = deckAt(a, cursor);
  const first = deck === null ? allTracks(a)[0] : findDeck(a, deck)?.tracks[0];
  return first ? { at: 'track', track: first.id } : null;
}

/** Moves the far corner of the range one place, inside the grid. */
function extend(a: Arrangement, selection: GridSelection, arrow: Arrow): GridSelection {
  const { cursor } = selection;
  if (cursor.at !== 'slot') return selection;
  const columns = openTracks(a);
  const column = columns.findIndex((track) => track.id === cursor.track);
  const across = arrow === 'left' ? -1 : arrow === 'right' ? 1 : 0;
  const down = arrow === 'up' ? -1 : arrow === 'down' ? 1 : 0;
  const track = columns[column + across];
  const row = cursor.row + down;
  if (column === -1 || !track || row < 0) return selection;
  return selectSlot(a, selection, { track: track.id, row }, 'range');
}

/** One key's worth of movement; the same selection when there is nowhere to go. */
export function moveCursor(
  a: Arrangement,
  selection: GridSelection,
  step: CursorStep,
): GridSelection {
  let to: Cursor | null;
  switch (step) {
    case 'extend-up':
      return extend(a, selection, 'up');
    case 'extend-down':
      return extend(a, selection, 'down');
    case 'extend-left':
      return extend(a, selection, 'left');
    case 'extend-right':
      return extend(a, selection, 'right');
    case 'first':
    case 'last':
      to = endmost(a, selection.cursor, step);
      break;
    case 'leave':
      to = outOf(a, selection.cursor);
      break;
    default:
      to = beside(a, selection.cursor, step);
  }
  return to === null ? selection : goTo(to);
}
