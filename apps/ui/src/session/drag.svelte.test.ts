import type { Platform, TuneSelection } from '@live-sid/core';
import { clipAt, type ClipId, type SlotRef } from '@live-sid/core/set';
import type { CellGridInsertion, CellGridPlace } from '@live-sid/design-system';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDragging, type Carried, type DragGrid, type Dragging } from './drag.svelte.js';
import { mix } from './fixtures/blueprint.js';
import { scriptedApp } from './fixtures/scripted-app.js';

// The kit's barrel compiles every component, which Node cannot load. The drag takes only
// `trackPointer` from it, so the module that holds the real one stands in.
vi.mock(
  '@live-sid/design-system',
  () => import('../../../design-system/src/utils/track-pointer.js'),
);

const ARKANOID: TuneSelection = {
  sidHash: 'arkanoid',
  subtune: null,
  startSubtune: 1,
  title: 'Arkanoid',
  fileTitle: 'Arkanoid',
  fileName: 'arkanoid.sid',
  subtunes: 21,
  sids: 1,
  fm: false,
  readable: true,
};

let app: ReturnType<typeof scriptedApp>;
let dragging: Dragging;

/** The place and the insertion the made-up grid has under the pointer. */
let over: CellGridPlace | null;
let line: CellGridInsertion | null;

const grid = {
  scrollNear: vi.fn<DragGrid['scrollNear']>(() => false),
  locate: vi.fn<DragGrid['locate']>(() => over),
  insertionAt: vi.fn<DragGrid['insertionAt']>(() => line),
  focus: vi.fn<DragGrid['focus']>(),
};

const session = () => app.core.session;
const snapshot = () => session().getSnapshot();
const arranged = () => snapshot().set.arranged;
const deck = (place: number) => arranged().decks[place]!.id;
const trackIds = () => arranged().decks.flatMap((d) => d.tracks.map((track) => track.id));
const trackNames = () => arranged().decks.map((d) => d.tracks.map((track) => track.name));

/** A slot by its track's place from the left, over every deck. */
const slot = (column: number, row: number): SlotRef => ({ track: trackIds()[column]!, row });
const cell = (column: number, row: number) =>
  ({ kind: 'cell', column: slot(column, row).track, row }) as const;
const nameAt = (column: number, row: number) => clipAt(arranged(), slot(column, row))?.name;
const idAt = (column: number, row: number): ClipId => clipAt(arranged(), slot(column, row))!.id;
const clips = (column: number, row: number): Carried => ({ of: 'clips', from: slot(column, row) });

const isPlaying = (id: ClipId) =>
  snapshot().engine.decks.some((d) => d.clips.some((c) => c.id === id && c.status === 'playing'));

async function open(platform: Platform = 'windows'): Promise<void> {
  app = scriptedApp(mix());
  dragging = createDragging(session(), { platform, grid: () => grid });
  // Commando and Cybernoid play, and R-Type waits.
  await vi.waitFor(() => expect(snapshot().engine.decks.flatMap((d) => d.waiting)).toHaveLength(1));
}

beforeEach(() => {
  over = null;
  line = null;
  vi.clearAllMocks();
});

afterEach(() => {
  dragging.cancel();
  vi.restoreAllMocks();
  app.core.dispose();
});

/** A press that `trackPointer` follows, with a stand-in for the window it listens on. */
function press() {
  let next: FrameRequestCallback | null = null;
  const window = Object.assign(new EventTarget(), {
    requestAnimationFrame: (run: FrameRequestCallback) => {
      next = run;
      return 1;
    },
    cancelAnimationFrame: () => {
      next = null;
    },
  });
  const at = { pointerId: 1, clientX: 0, clientY: 0 };
  let keys = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
  const send = (type: string, extra: object = {}) =>
    window.dispatchEvent(Object.assign(new Event(type), { ...at, clientX: 20, ...keys, ...extra }));
  return {
    event: { view: window, ...at, ...keys } as unknown as PointerEvent,
    /** Moves far enough to be a drag. */
    move: () => send('pointermove'),
    frame() {
      const run = next;
      next = null;
      run?.(0);
    },
    /** Released where it moved to, or at another distance from where it was pressed. */
    release: (clientX = 20) => send('pointerup', { clientX }),
    key(key: string, held: Partial<typeof keys> = {}) {
      keys = { ...keys, ...held };
      send('keydown', { key });
    },
    blur: () => window.dispatchEvent(new Event('blur')),
    /** Whether frames are still asked for. */
    get followed() {
      return next !== null;
    },
  };
}

function pickUp(carried: Carried, onclick?: () => void) {
  const pointer = press();
  dragging.grab(carried, pointer.event, onclick);
  pointer.move();
  return pointer;
}

/** A frame with the pointer over a place of the grid. */
function hover(pointer: ReturnType<typeof press>, place: CellGridPlace | null): void {
  over = place;
  pointer.frame();
}

const targets = () =>
  trackIds().flatMap((track, column) =>
    Array.from({ length: 9 }, (_, row) => row)
      .filter((row) => dragging.isTarget(track, row))
      .map((row) => [column, row]),
  );

describe('the plan', () => {
  it('is asked for only when the place or the copy key changes', async () => {
    await open();
    const plan = vi.spyOn(session(), 'planDrop');
    const held = pickUp(clips(0, 0));

    hover(held, cell(2, 0));
    hover(held, cell(2, 0));
    expect(plan).toHaveBeenCalledTimes(1);
    expect(grid.scrollNear).toHaveBeenLastCalledWith(20, 0, 'both');

    held.key('Control', { ctrlKey: true });
    held.frame();
    expect(plan).toHaveBeenCalledTimes(2);
    expect(plan.mock.lastCall![0]).toEqual({
      of: 'clips',
      from: slot(0, 0),
      onto: slot(2, 0),
      copy: true,
    });
    expect(dragging.ghost?.effect).toBe('copy');

    hover(held, cell(2, 1));
    expect(plan).toHaveBeenCalledTimes(3);
  });

  it('copies with Option on macOS, and not with Ctrl', async () => {
    await open('mac');
    const held = pickUp(clips(0, 0));
    held.key('Control', { ctrlKey: true });
    hover(held, cell(2, 0));
    expect(dragging.ghost?.effect).toBe('move');
    held.key('Alt', { altKey: true });
    held.frame();
    expect(dragging.ghost?.effect).toBe('copy');
  });

  it('marks every slot a drop fills and every playing clip it stops', async () => {
    await open();
    session().select(slot(0, 0));
    session().select(slot(0, 1), 'range');
    const cybernoid = idAt(2, 0);

    const held = pickUp(clips(0, 0));
    hover(held, cell(2, 0));
    expect(dragging.ghost).toEqual({
      x: 20,
      y: 0,
      label: 'Commando',
      more: 1,
      swatch: clipAt(arranged(), slot(0, 0))!.color,
      effect: 'move',
    });
    expect(targets()).toEqual([
      [2, 0],
      [2, 1],
    ]);
    expect(dragging.ends(cybernoid)).toBe(true);
    expect(dragging.ends(idAt(0, 0))).toBe(false);
  });

  it('is asked again when what plays changes under a pointer that holds still', async () => {
    await open();
    const rType = idAt(3, 1);
    const held = pickUp(clips(0, 0));
    hover(held, cell(3, 1));
    expect(dragging.ends(rType)).toBe(false);

    app.playback.reachLine();
    await vi.waitFor(() => expect(isPlaying(rType)).toBe(true));
    held.frame();
    expect(dragging.ends(rType)).toBe(true);
  });
});

describe('a drop', () => {
  it('drops what the last plan was asked with and focuses the grid', async () => {
    await open();
    const plan = vi.spyOn(session(), 'planDrop');
    const drop = vi.spyOn(session(), 'drop');
    const held = pickUp(clips(0, 0));
    hover(held, cell(2, 0));

    // The release has a frame of its own, with the place the pointer is at by then.
    over = cell(2, 1);
    held.release();

    expect(drop).toHaveBeenCalledTimes(1);
    expect(drop.mock.lastCall![0]).toBe(plan.mock.lastCall![0]);
    expect(nameAt(2, 1)).toBe('Commando');
    expect(nameAt(0, 0)).toBeUndefined();
    expect(grid.focus).toHaveBeenCalledTimes(1);
    expect(dragging.ghost).toBeNull();
    expect(targets()).toEqual([]);
  });

  it('places a tune from outside the grid', async () => {
    await open();
    const held = pickUp({ of: 'tune', tune: ARKANOID });
    hover(held, cell(0, 2));
    expect(dragging.ghost).toMatchObject({ label: 'Arkanoid', swatch: null, effect: 'move' });
    held.release();
    expect(nameAt(0, 2)).toBe('Arkanoid');
  });

  it('moves a track before the one at the insertion, into another deck', async () => {
    await open();
    const plan = vi.spyOn(session(), 'planDrop');
    const track = trackIds()[0]!;
    line = { kind: 'column', group: deck(1), index: 1 };

    const held = pickUp({ of: 'track', track });
    held.frame();
    expect(grid.scrollNear).toHaveBeenLastCalledWith(20, 0, 'inline');
    expect(grid.insertionAt).toHaveBeenLastCalledWith(20, 0, 'column');
    expect(plan).toHaveBeenLastCalledWith({
      of: 'track',
      track,
      to: { deck: deck(1), before: trackIds()[3] },
    });
    expect(dragging.insertion).toEqual(line);
    expect(dragging.ghost).toMatchObject({ label: 'Track 1' });

    held.release();
    expect(trackNames()).toEqual([['Track 2'], ['Track 3', 'Track 1', 'Track 4', 'Track 5']]);
    expect(dragging.insertion).toBeNull();
  });

  it('moves a deck to the end when the insertion is past the last', async () => {
    await open();
    const plan = vi.spyOn(session(), 'planDrop');
    const first = deck(0);
    line = { kind: 'group', index: 2 };

    const held = pickUp({ of: 'deck', deck: first });
    held.frame();
    expect(grid.insertionAt).toHaveBeenLastCalledWith(20, 0, 'group');
    expect(plan).toHaveBeenLastCalledWith({ of: 'deck', deck: first, before: null });
    expect(dragging.ghost).toMatchObject({ label: 'Deck 1' });

    held.release();
    expect(arranged().decks.map((d) => d.number)).toEqual([2, 1]);
  });

  it('is neither refused nor made where what is carried came from', async () => {
    await open();
    const drop = vi.spyOn(session(), 'drop');
    const before = arranged();

    const held = pickUp(clips(0, 0));
    hover(held, cell(0, 0));
    expect(dragging.ghost?.effect).toBe('move');
    expect(targets()).toEqual([]);
    held.release();

    line = { kind: 'column', group: deck(0), index: 1 };
    const track = pickUp({ of: 'track', track: trackIds()[0]! });
    track.frame();
    expect(dragging.ghost?.effect).toBe('move');
    expect(dragging.insertion).toBeNull();
    track.release();

    expect(drop).not.toHaveBeenCalled();
    expect(arranged()).toBe(before);
  });

  it('is not made where it is shown refused', async () => {
    await open();
    session().select(slot(2, 0));
    session().select(slot(3, 1), 'range');
    const drop = vi.spyOn(session(), 'drop');
    const held = pickUp(clips(2, 0));

    // The second of the two tracks carried would be past the last one.
    hover(held, cell(4, 0));
    expect(dragging.ghost?.effect).toBe('refused');
    expect(targets()).toEqual([]);

    hover(held, null);
    expect(dragging.ghost?.effect).toBe('refused');
    held.release();
    expect(drop).not.toHaveBeenCalled();
  });
});

describe('the end of a drag', () => {
  const ways: readonly (readonly [string, (held: ReturnType<typeof press>) => void])[] = [
    ['Escape', (held) => held.key('Escape')],
    ['a lost window', (held) => held.blur()],
    ['the view letting go', () => dragging.cancel()],
    ['an undo', () => session().act('edit.undo')],
    ['Escape as the grid has it', () => session().act('grid.leave')],
  ];

  it.each(ways)('by %s leaves the set as it was', async (_way, end) => {
    await open();
    session().color(3);
    const before = arranged();
    const drop = vi.spyOn(session(), 'drop');
    const held = pickUp(clips(0, 0));
    hover(held, cell(2, 0));

    end(held);

    expect(dragging.ghost).toBeNull();
    expect(targets()).toEqual([]);
    expect(held.followed).toBe(false);
    held.release();
    expect(drop).not.toHaveBeenCalled();
    // An undo that ends a drag undoes nothing.
    expect(arranged()).toBe(before);
    session().act('edit.undo');
    expect(arranged()).not.toBe(before);
  });

  it('comes at once when the set is rearranged under it', async () => {
    await open();
    const held = pickUp(clips(0, 0));
    hover(held, cell(2, 0));

    session().color(3);

    expect(dragging.ghost).toBeNull();
    expect(held.followed).toBe(false);
  });

  it('does not come with a change that rearranges nothing', async () => {
    await open();
    const held = pickUp(clips(0, 0));
    hover(held, cell(2, 0));
    const { set } = snapshot();

    session().use(`deck/${deck(0)}/mute`);
    expect(snapshot().set).not.toBe(set);
    held.frame();
    expect(dragging.ghost).not.toBeNull();
    expect(held.followed).toBe(true);
  });

  it('gives back the edits it held off while it ran', async () => {
    await open();
    session().select(slot(0, 0));
    const held = pickUp(clips(0, 0));
    session().act('edit.delete');
    expect(nameAt(0, 0)).toBe('Commando');

    held.release();
    session().act('edit.delete');
    expect(nameAt(0, 0)).toBeUndefined();
  });
});

describe('a press', () => {
  it('released before it moved is a click and no drag', async () => {
    await open();
    const plan = vi.spyOn(session(), 'planDrop');
    const onclick = vi.fn();
    const pointer = press();
    dragging.grab(clips(0, 0), pointer.event, onclick);
    pointer.release(0);

    expect(onclick).toHaveBeenCalledTimes(1);
    expect(dragging.ghost).toBeNull();
    expect(plan).not.toHaveBeenCalled();
  });

  it('starts no second drag while one runs', async () => {
    await open();
    const first = pickUp(clips(0, 0));
    const second = pickUp({ of: 'track', track: trackIds()[0]! });
    expect(second.followed).toBe(false);
    hover(first, cell(2, 0));
    expect(dragging.ghost?.label).toBe('Commando');
  });
});
