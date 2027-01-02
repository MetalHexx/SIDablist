import { describe, expect, it } from 'vitest';
import { ALL_VOICES } from '../engine/index.js';
import type { Device } from '../model/index.js';
import {
  addTrack,
  foldTrack,
  landClips,
  moveTrack,
  removeClips,
  removeDeck,
  removeTrack,
} from './edits.js';
import { allTracks } from './find.js';
import {
  aimAt,
  deckAt,
  goTo,
  isSelected,
  moveCursor,
  pickedClips,
  selectEveryClip,
  selectSlot,
  selectSlots,
  settleSelection,
  trackAt,
  type Cursor,
  type CursorStep,
  type DeckControl,
  type GridSelection,
} from './selection.js';
import { newSet } from './start.js';
import type { Arrangement, SetClip, SlotRef } from './types.js';

let ids = 0;
const newId = (): string => `id${(ids += 1)}`;

const device = (id: string): Device => ({
  id,
  output: `Out ${id}`,
  name: id.toUpperCase(),
  type: null,
  clock: 'pal',
  chips: ['6581'],
  on: true,
});

const clip = (id: string): SetClip => ({
  id,
  tune: { sidHash: 'hash', subtune: 1 },
  voices: ALL_VOICES,
  ratio: null,
  name: id,
  color: 0,
});

/** Three decks: tracks A, B (folded) and C; none; and D. */
function grid() {
  let a = newSet([device('a'), device('b'), device('c')], newId).arranged;
  const [d1, d2, d3] = a.decks.map((d) => d.id);
  a = addTrack(addTrack(a, d1, newId), d1, newId);
  a = removeTrack(a, a.decks[1].tracks[0].id);
  const [A, B, C, D] = allTracks(a).map((t) => t.id);
  a = foldTrack(a, B, true);
  return { a, d1, d2, d3, A, B, C, D };
}

const { a, d1, d2, d3, A, B, C, D } = grid();

const slot = (track: string, row: number): Cursor => ({ at: 'slot', track, row });
const head = (track: string): Cursor => ({ at: 'track', track });
const deck = (id: string): Cursor => ({ at: 'deck', deck: id });
const control = (id: string, name: DeckControl): Cursor => ({
  at: 'deck-control',
  deck: id,
  control: name,
});
const row = (n: number): Cursor => ({ at: 'row', row: n });
const add: Cursor = { at: 'add-deck' };
const ref = (track: string, n: number): SlotRef => ({ track, row: n });

type Move = readonly [Cursor, CursorStep, Cursor | null];

/** `null`: there is nowhere to go, and the selection is the same one. */
function walk(moves: readonly Move[], on: Arrangement = a): void {
  for (const [from, step, to] of moves) {
    const start = goTo(from);
    const next = moveCursor(on, start, step);
    const what = `${step} from ${JSON.stringify(from)}`;
    if (to === null) expect(next, what).toBe(start);
    else expect(next, what).toEqual(goTo(to));
  }
}

describe('moveCursor', () => {
  it('moves from a slot', () => {
    walk([
      [slot(A, 2), 'right', slot(C, 2)],
      [slot(C, 2), 'right', slot(D, 2)],
      [slot(D, 2), 'right', row(2)],
      [slot(C, 2), 'left', slot(A, 2)],
      [slot(A, 2), 'left', null],
      [slot(A, 2), 'up', slot(A, 1)],
      [slot(A, 0), 'up', head(A)],
      [slot(A, 900), 'down', slot(A, 901)],
    ]);
  });

  it('moves from a track', () => {
    walk([
      [head(A), 'right', head(B)],
      [head(C), 'right', head(D)],
      [head(D), 'right', add],
      [head(D), 'left', head(C)],
      [head(A), 'left', null],
      [head(C), 'up', deck(d1)],
      [head(A), 'down', slot(A, 0)],
      [head(B), 'down', null],
    ]);
  });

  it('moves from a deck', () => {
    walk([
      [deck(d1), 'right', deck(d2)],
      [deck(d3), 'right', add],
      [deck(d2), 'left', deck(d1)],
      [deck(d1), 'left', null],
      [deck(d1), 'up', control(d1, 'device')],
      [deck(d1), 'down', head(A)],
      [deck(d2), 'down', null],
    ]);
  });

  it('moves between a deck’s controls and those of the deck beside it', () => {
    walk([
      [control(d1, 'restart'), 'right', control(d1, 'play')],
      [control(d1, 'stop'), 'right', control(d2, 'restart')],
      [control(d2, 'mute'), 'left', control(d1, 'master')],
      [control(d2, 'half'), 'left', control(d1, 'double')],
      [control(d1, 'restart'), 'left', null],
      [control(d3, 'device'), 'right', null],
      [control(d1, 'device'), 'right', control(d2, 'device')],
      [control(d1, 'master'), 'up', control(d1, 'stop')],
      [control(d1, 'double'), 'up', control(d1, 'sync')],
      [control(d1, 'device'), 'up', control(d1, 'half')],
      [control(d1, 'play'), 'up', null],
      [control(d1, 'stop'), 'down', control(d1, 'master')],
      [control(d1, 'master'), 'down', control(d1, 'double')],
      [control(d1, 'double'), 'down', control(d1, 'device')],
      [control(d1, 'device'), 'down', deck(d1)],
    ]);
  });

  it('moves from a row’s launch and from the add control', () => {
    walk([
      [row(3), 'left', slot(D, 3)],
      [row(3), 'right', null],
      [row(3), 'up', row(2)],
      [row(0), 'up', add],
      [row(3), 'down', row(4)],
      [add, 'left', deck(d3)],
      [add, 'right', row(0)],
      [add, 'up', null],
      [add, 'down', row(0)],
    ]);
  });

  it('jumps to the first and last track, and leaves for one', () => {
    const folded = foldTrack(a, A, true);
    walk(
      [
        [slot(D, 2), 'first', slot(C, 2)],
        [row(2), 'first', slot(C, 2)],
        [slot(C, 2), 'last', slot(D, 2)],
        [row(2), 'last', slot(D, 2)],
        [head(D), 'first', head(A)],
        [deck(d2), 'first', head(A)],
        [add, 'last', head(D)],
        [slot(C, 4), 'leave', head(C)],
        [head(C), 'leave', head(C)],
        [deck(d3), 'leave', head(D)],
        [control(d3, 'mute'), 'leave', head(D)],
        [deck(d2), 'leave', null],
        [row(5), 'leave', head(A)],
        [add, 'leave', head(A)],
      ],
      folded,
    );
  });

  it('grows and shrinks a range past its anchor, inside the grid', () => {
    const press = (from: GridSelection, ...steps: CursorStep[]) =>
      steps.reduce((selection, step) => moveCursor(a, selection, step), from);
    const grown = press(goTo(slot(C, 1)), 'extend-right', 'extend-down');
    expect(grown.slots).toEqual([ref(C, 1), ref(C, 2), ref(D, 1), ref(D, 2)]);
    const past = press(grown, 'extend-left', 'extend-left', 'extend-up', 'extend-up');
    expect(past.cursor).toEqual(slot(A, 0));
    expect(past.anchor).toEqual(ref(C, 1));
    expect(past.slots).toEqual([ref(A, 0), ref(A, 1), ref(C, 0), ref(C, 1)]);
    expect(press(past, 'extend-left')).toBe(past);
    expect(press(past, 'extend-up')).toBe(past);
    const header = goTo(head(A));
    expect(press(header, 'extend-down')).toBe(header);
  });
});

describe('selecting slots', () => {
  it('takes a range across decks, stepping over a folded track', () => {
    const range = selectSlot(a, goTo(slot(D, 1)), ref(A, 0), 'range');
    expect(range.slots).toEqual([ref(A, 0), ref(A, 1), ref(C, 0), ref(C, 1), ref(D, 0), ref(D, 1)]);
    expect(isSelected(range, ref(C, 1))).toBe(true);
    expect(isSelected(range, ref(B, 0))).toBe(false);
  });

  it('selects a slot alone with nothing selected before, and ignores a folded one', () => {
    const header = goTo(head(A));
    for (const how of ['only', 'range', 'toggle'] as const) {
      expect(selectSlot(a, header, ref(C, 2), how)).toEqual(goTo(slot(C, 2)));
      expect(selectSlot(a, header, ref(B, 2), how)).toBe(header);
    }
  });

  it('toggles down to one and no further', () => {
    let selection = selectSlot(a, goTo(slot(D, 0)), ref(A, 2), 'toggle');
    expect(selection.slots).toEqual([ref(A, 2), ref(D, 0)]);
    selection = selectSlot(a, selection, ref(D, 0), 'toggle');
    expect(selection.slots).toEqual([ref(A, 2)]);
    expect(selection.anchor).toEqual(ref(D, 0));
    selection = selectSlot(a, selection, ref(A, 2), 'toggle');
    expect(selection.slots).toEqual([ref(A, 2)]);
  });

  it('keeps the selection on a right-click inside it, and replaces it outside', () => {
    const range = selectSlot(a, goTo(slot(A, 0)), ref(A, 1), 'range');
    expect(aimAt(range, slot(A, 0))).toBe(range);
    expect(aimAt(range, slot(C, 0))).toEqual(goTo(slot(C, 0)));
    expect(aimAt(range, head(A))).toEqual(goTo(head(A)));
    const header = goTo(head(A));
    expect(aimAt(header, head(A))).toBe(header);
  });

  it('selects a landed group and every clip on an open track', () => {
    const filled = landClips(a, [
      { clip: clip('x'), at: ref(D, 0) },
      { clip: clip('y'), at: ref(A, 3) },
      { clip: clip('z'), at: ref(B, 1) },
    ]);
    const every = selectEveryClip(filled, goTo(add));
    expect(every.cursor).toEqual(slot(A, 3));
    expect(every.slots).toEqual([ref(A, 3), ref(D, 0)]);
    expect(pickedClips(filled, every).map((p) => p.clip.id)).toEqual(['y', 'x']);
    const landed = selectSlots(filled, every, [ref(D, 5), ref(C, 5)]);
    expect(landed.cursor).toEqual(slot(C, 5));
    expect(landed.slots).toEqual([ref(C, 5), ref(D, 5)]);
  });

  it('says which track and deck hold the cursor', () => {
    expect([trackAt(slot(C, 1)), deckAt(a, slot(C, 1))]).toEqual([C, d1]);
    expect([trackAt(control(d3, 'play')), deckAt(a, control(d3, 'play'))]).toEqual([null, d3]);
    for (const nowhere of [row(0), add]) {
      expect([trackAt(nowhere), deckAt(a, nowhere)]).toEqual([null, null]);
    }
  });
});

describe('settleSelection', () => {
  const settle = (after: Arrangement, selection: GridSelection) =>
    settleSelection(a, after, selection);

  it('leaves a selection an edit did not touch', () => {
    const selection = selectSlot(a, goTo(slot(A, 0)), ref(C, 1), 'range');
    expect(settle(removeClips(a, []), selection)).toBe(selection);
    expect(settle(removeTrack(a, D), selection)).toBe(selection);
  });

  it('drops the slots of a removed or folded track and keeps the rest', () => {
    const selection = selectSlot(a, goTo(slot(A, 0)), ref(C, 0), 'range');
    for (const after of [removeTrack(a, C), foldTrack(a, A, true)]) {
      const settled = settle(after, selection);
      expect(settled.slots).toHaveLength(1);
      expect(settled.anchor).toEqual(settled.slots[0]);
    }
    expect(settle(removeTrack(a, C), selection).cursor).toEqual(slot(A, 0));
  });

  it('puts the slots back in order after a track has moved', () => {
    const selection = selectSlot(a, goTo(slot(A, 0)), ref(C, 0), 'range');
    const moved = moveTrack(a, A, { deck: d3, before: null });
    expect(settle(moved, selection).slots).toEqual([ref(C, 0), ref(A, 0)]);
  });

  it('takes a cursor whose track has folded to that track', () => {
    expect(settle(foldTrack(a, C, true), goTo(slot(C, 4)))).toEqual(goTo(head(C)));
    const header = goTo(head(C));
    expect(settle(foldTrack(a, C, true), header)).toBe(header);
  });

  it('goes to what took the place of what is gone', () => {
    for (const from of [slot(B, 0), head(B)]) {
      expect(settle(removeTrack(a, B), goTo(from))).toEqual(goTo(head(C)));
    }
    expect(settle(removeTrack(a, C), goTo(head(C)))).toEqual(goTo(deck(d1)));
    expect(settle(removeDeck(a, d1), goTo(slot(A, 0)))).toEqual(goTo(deck(d2)));
    expect(settle(removeDeck(a, d2), goTo(control(d2, 'mute')))).toEqual(goTo(deck(d3)));
    expect(settle(removeDeck(a, d3), goTo(head(D)))).toEqual(goTo(add));
    expect(settle(removeDeck(a, d3), goTo(deck(d3)))).toEqual(goTo(add));
  });
});
