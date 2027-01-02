import type { Platform } from '@live-sid/core';
import { TRACK_WIDTH, type SetDeck, type SlotRef } from '@live-sid/core/set';
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fresh, mix, type ScriptedSet } from './fixtures/blueprint.js';
import { scriptedApp } from './fixtures/scripted-app.js';
import { createSessionView, type SessionView } from './session-view.svelte.js';

// The kit's barrel compiles every component, which Node cannot load. The controller takes only
// `trackPointer` from it, so the module that holds the real one stands in.
vi.mock(
  '@live-sid/design-system',
  () => import('../../../design-system/src/utils/track-pointer.js'),
);

let app: ReturnType<typeof scriptedApp>;
let view: SessionView;
let stop: () => void = () => undefined;

/** Lets every message in flight arrive, and what it sets off. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  flushSync();
}

async function open(set: ScriptedSet, platform: Platform = 'windows'): Promise<void> {
  app = scriptedApp(set);
  stop = $effect.root(() => {
    view = createSessionView(app.core.session, { platform });
  });
  await settle();
}

afterEach(() => {
  stop();
  app.core.dispose();
});

const session = () => app.core.session;
const snapshot = () => session().getSnapshot();
const cursor = () => snapshot().selection.cursor;
const decks = (): readonly SetDeck[] => snapshot().set.arranged.decks;
const trackIds = () => decks().flatMap((deck) => deck.tracks.map((track) => track.id));

/** A slot by its track's place from the left, over every deck. */
const slot = (column: number, row: number): SlotRef => ({ track: trackIds()[column]!, row });
const clip = (column: number, row: number) => view.clip(slot(column, row).track, row);
const cell = (column: number, row: number) =>
  ({ kind: 'cell', column: slot(column, row).track, row }) as const;

const selected = () =>
  snapshot().selection.slots.map(({ track, row }) => [trackIds().indexOf(track), row]);

/** A press and its release, with `window` standing in for the one `trackPointer` listens on. */
function pointer(held: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean } = {}) {
  let next: FrameRequestCallback | undefined;
  const window = Object.assign(new EventTarget(), {
    requestAnimationFrame: (run: FrameRequestCallback) => {
      next = run;
      return 0;
    },
    cancelAnimationFrame: () => undefined,
  });
  const at = { pointerId: 1, clientX: 0, clientY: 0 };
  const keys = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...held };
  return {
    event: { view: window, ...at, ...keys } as unknown as PointerEvent,
    release: () => window.dispatchEvent(Object.assign(new Event('pointerup'), at, keys)),
    /** Moves far enough to be a drag, and draws one frame of it. */
    drag() {
      window.dispatchEvent(Object.assign(new Event('pointermove'), at, keys, { clientX: 20 }));
      next?.(0);
    },
  };
}

describe('what is shown', () => {
  it('stays the same object while nothing in it changes', async () => {
    await open(mix());
    const [a] = decks();
    const before = {
      commando: clip(0, 0),
      monty: clip(0, 1),
      track: view.track(slot(0, 0).track),
      deck: view.deck(a!.id),
      row: view.row(0),
      groups: view.groups,
    };

    session().select(slot(0, 1));
    await settle();
    expect(clip(0, 0)).toBe(before.commando);
    expect(clip(0, 1)).toBe(before.monty);
    expect(view.deck(a!.id)).toBe(before.deck);

    session().color(3);
    await settle();
    expect(clip(0, 1)).not.toBe(before.monty);
    expect(clip(0, 1)).toMatchObject({ color: 3 });
    expect(clip(0, 0)).toBe(before.commando);
    expect(view.track(slot(0, 0).track)).toBe(before.track);
    expect(view.deck(a!.id)).toBe(before.deck);
    expect(view.row(0)).toBe(before.row);
    expect(view.groups).toBe(before.groups);
  });

  it('gives a waiting clip, its row, its folded track and its deck one time to flash by', async () => {
    await open(mix());
    const [, b] = decks();
    // R-Type, in deck 2's middle track, waits.
    const since = clip(3, 1)!.since;
    expect(since).toEqual(expect.any(Number));
    expect(view.row(1).since).toBe(since);
    expect(view.deck(b!.id).since).toBe(since);

    session().use(`track/${slot(3, 0).track}/fold`);
    await settle();
    expect(view.track(slot(3, 0).track)).toMatchObject({ folded: true, since });
    expect(view.groups[1]!.columns[1]).toMatchObject({ folded: true, width: TRACK_WIDTH.folded });
  });

  it('lights what the row pointed at would start, and dims the rest of it', async () => {
    await open(mix());
    view.point(1);
    // Row 2 holds Monty in deck 1 and R-Type in deck 2.
    expect([clip(0, 1)!.light, clip(3, 1)!.light, clip(0, 0)!.light]).toEqual(['lit', 'lit', null]);
    view.point(3);
    expect(clip(1, 3)!.light).toBe('lit');
    // Row 5 holds Driller in deck 1, and Rambo in deck 2, which Driller's deck does not own.
    view.point(4);
    expect([clip(1, 4)!.light, clip(3, 4)!.light]).toEqual(['lit', 'lit']);
    view.point(null);
    expect(clip(3, 4)!.light).toBeNull();
  });

  it('lights the row the keyboard is on only while the grid has focus', async () => {
    await open(mix());
    session().goTo({ at: 'row', row: 1 });
    await settle();
    expect(clip(0, 1)!.light).toBeNull();
    view.focusWithin(true);
    expect(clip(0, 1)!.light).toBe('lit');
    view.focusWithin(false);
    expect(clip(0, 1)!.light).toBeNull();
  });

  it('has rows to spare under the last clip, the view and the cursor', async () => {
    await open(fresh());
    expect(view.rowCount).toBe(2);
    view.fit(20);
    // One past what fits whole.
    expect(view.rowCount).toBe(21);
    session().select(slot(0, 30));
    await settle();
    expect(view.rowCount).toBe(32);
    stop();
    app.core.dispose();

    await open(mix());
    // The last clip is in the seventh row.
    expect(view.rowCount).toBe(9);
  });

  it('says what has just stopped', async () => {
    await open(mix());
    view.use({ of: 'app', control: 'stop' });
    await settle();
    expect(view.announcement).toContain('Commando stopped.');
    expect(view.canStop).toBe(false);
  });
});

describe('a press', () => {
  it('selects a slot alone, a range with Shift and one more with Ctrl', async () => {
    await open(mix());
    view.press(cell(0, 0), pointer().event);
    expect(selected()).toEqual([[0, 0]]);
    view.press(cell(1, 1), pointer({ shiftKey: true }).event);
    expect(selected()).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1],
    ]);
    view.press(cell(2, 0), pointer({ ctrlKey: true }).event);
    expect(selected()).toHaveLength(5);
    view.press(cell(3, 3), pointer().event);
    expect(selected()).toEqual([[3, 3]]);
  });

  it('takes Cmd for Ctrl on macOS', async () => {
    await open(mix(), 'mac');
    view.press(cell(0, 0), pointer().event);
    view.press(cell(1, 0), pointer({ ctrlKey: true }).event);
    expect(selected()).toEqual([[1, 0]]);
    view.press(cell(2, 0), pointer({ metaKey: true }).event);
    expect(selected()).toHaveLength(2);
  });

  it('on one of several selected waits for the release', async () => {
    await open(mix());
    view.press(cell(0, 0), pointer().event);
    view.press(cell(0, 2), pointer({ shiftKey: true }).event);

    const plain = pointer();
    view.press(cell(0, 1), plain.event);
    expect(selected()).toHaveLength(3);
    plain.release();
    expect(selected()).toEqual([[0, 1]]);

    view.press(cell(0, 2), pointer({ shiftKey: true }).event);
    const toggle = pointer({ ctrlKey: true });
    view.press(cell(0, 2), toggle.event);
    expect(selected()).toHaveLength(2);
    toggle.release();
    expect(selected()).toEqual([[0, 1]]);
  });

  it('takes the cursor to a header, a foot, a row end and the tail', async () => {
    await open(mix());
    const [a] = decks();
    const deck = a!.id;
    const track = slot(0, 0).track;
    const places = [
      [
        { kind: 'column', column: track },
        { at: 'track', track },
      ],
      [
        { kind: 'group', group: deck },
        { at: 'deck', deck },
      ],
      [
        { kind: 'foot', group: deck },
        { at: 'deck', deck },
      ],
      [
        { kind: 'foot', group: deck, stop: 'mute' },
        { at: 'deck-control', deck, control: 'mute' },
      ],
      [
        { kind: 'row', row: 2 },
        { at: 'row', row: 2 },
      ],
      [{ kind: 'tail' }, { at: 'add-deck' }],
    ] as const;
    for (const [place, expected] of places) {
      view.press(place, pointer().event);
      await settle();
      expect(cursor()).toEqual(expected);
      expect(view.active).toEqual(
        place.kind === 'foot' && !('stop' in place) ? { kind: 'group', group: deck } : place,
      );
    }
  });

  it('unfolds a folded track on release', async () => {
    await open(mix());
    const track = slot(0, 0).track;
    session().use(`track/${track}/fold`);
    await settle();

    const press = pointer();
    view.press({ kind: 'column', column: track }, press.event);
    await settle();
    expect(view.track(track).folded).toBe(true);
    press.release();
    await settle();
    expect(view.track(track).folded).toBe(false);
  });

  it("on a clip's button selects its slot and uses it", async () => {
    await open(mix());
    view.useSlot(slot(0, 1).track, 1, 'play');
    await settle();
    expect(selected()).toEqual([[0, 1]]);
    expect(clip(0, 1)!.face.waiting).toBe(true);

    view.useSlot(slot(0, 1).track, 1, 'launch-now');
    await settle();
    expect(clip(0, 1)!.face.loaded).toBe('playing');
  });
});

describe('a drag', () => {
  it('marks what a drop would stop on a folded track too, and no longer once it ends', async () => {
    await open(mix());
    const commando = slot(0, 0).track;
    session().use(`track/${commando}/fold`);
    await settle();
    view.mount({
      scrollNear: () => false,
      locate: () => cell(1, 0),
      insertionAt: () => null,
      focus: () => undefined,
    });

    // Cybernoid, carried to the deck that plays Commando.
    const held = pointer();
    view.press(cell(2, 0), held.event);
    expect(view.track(commando).ending).toBe(false);
    held.drag();
    expect(view.isTarget(slot(1, 0).track, 0)).toBe(true);
    expect(view.track(commando).ending).toBe(true);

    session().act('grid.leave');
    expect(view.isTarget(slot(1, 0).track, 0)).toBe(false);
    expect(view.track(commando).ending).toBe(false);
  });
});

describe('a move', () => {
  it('pages from a slot by the rows that fit, never above the first', async () => {
    await open(mix());
    session().select(slot(0, 1));
    view.fit(5);
    view.move('page-down', false);
    expect(selected()).toEqual([[0, 6]]);
    view.move('page-up', true);
    expect(selected()).toHaveLength(6);
    view.move('page-up', false);
    expect(selected()).toEqual([[0, 0]]);
  });

  it('pages nowhere from a header', async () => {
    await open(mix());
    session().goTo({ at: 'track', track: slot(0, 0).track });
    view.fit(5);
    view.move('page-down', false);
    expect(cursor()).toEqual({ at: 'track', track: slot(0, 0).track });
  });
});

describe('a menu', () => {
  it('closes when the arrangement is replaced beneath it, and not for a mute', async () => {
    await open(mix());
    view.aim(cell(0, 0));
    view.openMenu({ x: 0, y: 0 });
    session().use(`deck/${decks()[0]!.id}/mute`);
    await settle();
    expect(view.menu).not.toBeNull();

    session().resetTrackWidth(slot(0, 0).track);
    session().resizeTrack(slot(0, 0).track, 300);
    await settle();
    expect(view.menu).toBeNull();
  });
});

describe('a renaming', () => {
  it('reaches the session once, and an abandoned one not at all', async () => {
    await open(mix());
    const track = slot(0, 0).track;
    const name = () => view.track(track).name;

    view.rename(track);
    view.endRename('Bass');
    // The field that goes can report a second end.
    view.endRename('Drums');
    await settle();
    expect(name()).toBe('Bass');

    view.rename(track);
    session().act('edit.undo');
    expect(view.renaming).toBeNull();
    view.endRename('Drums');
    await settle();
    expect(name()).toBe('Bass');

    session().act('edit.undo');
    await settle();
    expect(name()).toBe('Track 1');
  });
});

describe('a resize', () => {
  const widths = () => view.groups.flatMap((group) => group.columns.map((column) => column.width));
  const stored = () => decks().flatMap((deck) => deck.tracks.map((track) => track.width));
  const plain = { alt: false };

  it('is shown while it is dragged and is one step of undo once let go', async () => {
    await open(mix());
    const track = slot(0, 0).track;
    const before = snapshot().set.arranged;
    view.resizeColumn(track, 200, false, plain);
    view.resizeColumn(track, 40, false, plain);
    expect(widths()[0]).toBe(TRACK_WIDTH.min);
    expect(snapshot().set.arranged).toBe(before);

    view.resizeColumn(track, 160, true, plain);
    await settle();
    expect(stored()[0]).toBe(160);
    session().act('edit.undo');
    await settle();
    expect(snapshot().set.arranged).toEqual(before);
    expect(snapshot().canUndo).toBe(false);
  });

  it('given up by an undo hears nothing more of that drag', async () => {
    await open(mix());
    const track = slot(0, 0).track;
    const before = snapshot().set.arranged;
    view.resizeColumn(track, 300, false, { alt: true });
    expect(widths()).toEqual([300, 300, 300, 300, 300]);

    session().act('edit.undo');
    view.resizeColumn(track, 320, false, plain);
    view.resizeColumn(track, 320, true, plain);
    await settle();
    expect(widths()).toEqual(stored());
    expect(snapshot().set.arranged).toBe(before);

    view.newPress();
    view.resizeColumn(track, 320, true, plain);
    await settle();
    expect(stored()[0]).toBe(320);
  });
});
