/**
 * Session View's controller: the session's snapshot as what the grid draws, and what a press or a
 * key on the grid asks of the session. It holds what the session has not heard of yet: the open
 * menu, the name being typed and the width being dragged.
 */
import { untrack } from 'svelte';
import { tuneId, type Platform, type TuneFacts, type TuneSelection } from '@live-sid/core';
import {
  clipFace,
  controlName,
  controlState,
  deckFace,
  menuOf,
  rowFace,
  type ClipFace,
  type ControlName,
  type ControlRef,
  type ControlState,
  type DeckFace,
  type Session,
  type SessionAction,
  type SessionSnapshot,
  type SlotControl,
} from '@live-sid/core/session';
import {
  DECK_CONTROL_ROWS,
  DECK_MIN_WIDTH,
  TRACK_WIDTH,
  clipAt,
  findDeck,
  findTrack,
  isSelected,
  lastFilledRow,
  placedClips,
  resizeEveryTrack,
  resizeTrack,
  type ClipId,
  type ColorPlace,
  type Cursor,
  type DeckControl,
  type SelectHow,
  type SetDeck,
  type SlotRef,
  type TrackId,
} from '@live-sid/core/set';
import {
  trackPointer,
  type CellGridGroup,
  type CellGridInsertion,
  type CellGridMove,
  type CellGridPlace,
  type Live,
  type MenuEntry,
} from '@live-sid/design-system';
import { announce } from './announce.js';
import { createDragging, type DragGrid, type Ghost } from './drag.svelte.js';
import { keeper, loadedClips, waitClock } from './memory.js';
import { createMotion, type Motion } from './motion.js';

/** While a row is pointed at: whether launching it starts the clip. Null in every other row. */
export type Light = 'lit' | 'dim' | null;

export interface ShownClip {
  readonly id: ClipId;
  readonly name: string;
  readonly color: ColorPlace;
  readonly face: ClipFace;
  readonly ending: boolean;
  readonly light: Light;
  /** `performance.now()` of the launch being waited on; null when it does not wait. */
  readonly since: number | null;
  /** The permanent names of its two buttons. */
  readonly controls: { readonly play: ControlName; readonly restart: ControlName };
}

export interface ShownTrack {
  readonly name: string;
  readonly color: ColorPlace;
  readonly folded: boolean;
  /** This and the three after it are what a folded track's strip says; an open track has none. */
  readonly loaded: 'playing' | 'paused' | null;
  readonly since: number | null;
  readonly ending: boolean;
  readonly light: Light;
  /** The fold button's permanent name. */
  readonly control: ControlName;
}

export interface ShownDeck {
  readonly number: number;
  readonly face: DeckFace;
  /** Of what the deck has loaded. */
  readonly facts: TuneFacts | null;
  /** When the first of `face.next` began to wait. */
  readonly since: number | null;
  readonly states: Readonly<Record<DeckControl, ControlState>>;
  readonly controls: Readonly<Record<DeckControl, ControlName>>;
  /** The add-track button's permanent name. */
  readonly addTrack: ControlName;
  /** The control of the foot the keyboard is on. */
  readonly active: DeckControl | null;
  /** Where the loaded tune is, as it moves; null with nothing loaded. */
  readonly live: {
    readonly position: Live<number>;
    readonly time: Live<string>;
    readonly lap: Live<string>;
  } | null;
}

export interface ShownRow {
  /** There is something to launch. */
  readonly enabled: boolean;
  readonly since: number | null;
  /** The launch button's permanent name. */
  readonly control: ControlName;
}

/** The open context menu, as `ContextMenu` takes it. */
export interface ShownMenu {
  readonly label: string;
  readonly entries: readonly MenuEntry[];
  /** The pointer, or the element a key opened the menu on. */
  readonly at: { readonly x: number; readonly y: number } | HTMLElement;
}

/**
 * Each of `clip`, `track`, `deck` and `row` answers with the object it answered with last for as
 * long as nothing in it changed, so that only what changed is drawn again.
 */
export interface SessionView {
  readonly platform: Platform;
  readonly ready: boolean;
  readonly motion: Motion;
  /** What to say of the last thing that started, stopped or took the lead. */
  readonly announcement: string;
  readonly groups: readonly CellGridGroup[];
  readonly rowCount: number;
  readonly active: CellGridPlace | null;
  /** Something plays, waits or is paused. */
  readonly canStop: boolean;
  /** What is carried beside the pointer; null while nothing is dragged. */
  readonly ghost: Ghost | null;
  /** Where a dragged track or deck would land. */
  readonly insertion: CellGridInsertion | null;
  /** Null while no menu is open. Replacing the arrangement closes it. */
  readonly menu: ShownMenu | null;
  /** The track whose header takes its name; null while none does. */
  readonly renaming: TrackId | null;
  isSelected(column: string, row: number): boolean;
  /** Whether what is dragged would fill the slot. */
  isTarget(column: string, row: number): boolean;
  /** The name of an empty slot; a filled one is named by what is in it. */
  cellLabel(column: string, row: number): string | undefined;
  clip(column: string, row: number): ShownClip | null;
  track(column: string): ShownTrack;
  deck(group: string): ShownDeck;
  row(row: number): ShownRow;
  press(place: CellGridPlace, event: PointerEvent): void;
  /** Follows a press on a tune outside the grid, which a drag carries onto a slot. */
  grabTune(tune: TuneSelection, event: PointerEvent): void;
  /** The grid drags aim at. The returned function calls off what runs and lets the grid go. */
  mount(grid: DragGrid): () => void;
  /** A button of a clip was pressed. */
  useSlot(column: string, row: number, control: SlotControl): void;
  /** Takes the cursor to a place, for a control that took the focus itself. */
  goTo(place: CellGridPlace): void;
  /** The pointer is on a row's launch, or on none. */
  point(row: number | null): void;
  focusWithin(focused: boolean): void;
  /** How many rows fit the view. */
  fit(rows: number): void;
  move(move: CellGridMove, extend: boolean): void;
  use(control: ControlRef, value?: number): void;
  /** Takes the cursor to a place about to show its menu, keeping a selection it is part of. */
  aim(place: CellGridPlace): void;
  /** Opens the menu of what is selected; nothing where that has none. */
  openMenu(at: ShownMenu['at']): void;
  closeMenu(): void;
  /** An item of the menu was chosen, or with `color` one of its swatches. */
  chooseMenu(id: string, color?: number): void;
  rename(track: TrackId): void;
  /** The renaming is over: the name to keep, or null when it was given up. */
  endRename(name: string | null): void;
  /**
   * A column's grip was dragged to `width`, which with Alt is every open track's. The session hears
   * of the `final` one alone.
   */
  resizeColumn(column: string, width: number, final: boolean, modifiers: { alt: boolean }): void;
  /** The grip gave its drag up. */
  cancelResize(): void;
  /** A column's grip was double-clicked. */
  restoreColumn(column: string): void;
  /** The pointer went down, so a grip's next report is of a new drag. */
  newPress(): void;
}

const DECK_CONTROLS: readonly DeckControl[] = DECK_CONTROL_ROWS.flat();

type Step = Exclude<CellGridMove, 'page-up' | 'page-down'>;

/** What each move asks of the session, without and with Shift. */
const STEPS: Readonly<Record<Step, readonly [SessionAction, SessionAction]>> = {
  up: ['grid.up', 'grid.extend-up'],
  down: ['grid.down', 'grid.extend-down'],
  left: ['grid.left', 'grid.extend-left'],
  right: ['grid.right', 'grid.extend-right'],
  home: ['grid.first', 'grid.first'],
  end: ['grid.last', 'grid.last'],
};

function toPlace(cursor: Cursor): CellGridPlace {
  switch (cursor.at) {
    case 'slot':
      return { kind: 'cell', column: cursor.track, row: cursor.row };
    case 'track':
      return { kind: 'column', column: cursor.track };
    case 'deck':
      return { kind: 'group', group: cursor.deck };
    case 'deck-control':
      return { kind: 'foot', group: cursor.deck, stop: cursor.control };
    case 'row':
      return { kind: 'row', row: cursor.row };
    case 'add-deck':
      return { kind: 'tail' };
  }
}

function toCursor(place: CellGridPlace): Cursor {
  switch (place.kind) {
    case 'cell':
      return { at: 'slot', track: place.column, row: place.row };
    case 'column':
      return { at: 'track', track: place.column };
    case 'group':
      return { at: 'deck', deck: place.group };
    case 'foot': {
      const control = DECK_CONTROLS.find((candidate) => candidate === place.stop);
      return control
        ? { at: 'deck-control', deck: place.group, control }
        : { at: 'deck', deck: place.group };
    }
    case 'row':
      return { at: 'row', row: place.row };
    case 'tail':
      return { at: 'add-deck' };
  }
}

function menuFor(
  snapshot: SessionSnapshot,
  platform: Platform,
  at: ShownMenu['at'],
): ShownMenu | null {
  const menu = menuOf(snapshot, platform);
  if (menu === null) return null;
  const items = menu.items.map(({ action, label, shortcut, enabled }): MenuEntry => {
    return { kind: 'item', id: action, label, shortcut, disabled: !enabled };
  });
  const swatches: readonly MenuEntry[] = menu.colors
    ? [
        { kind: 'separator' },
        { kind: 'swatches', id: 'color', label: 'Color', value: menu.colors.current },
      ]
    : [];
  const { at: on } = snapshot.selection.cursor;
  const label = on === 'track' ? 'Track' : on === 'deck' ? 'Deck' : 'Clip';
  return { label, entries: [...items, ...swatches], at };
}

function held<T>(found: T | null, id: string): T {
  if (found === null) throw new Error(`the set does not hold ${id}`);
  return found;
}

function byControl<T>(of: (control: DeckControl) => T): Readonly<Record<DeckControl, T>> {
  const entries = DECK_CONTROLS.map((control) => [control, of(control)]);
  return Object.fromEntries(entries) as Record<DeckControl, T>;
}

/** Call while a component initializes: it follows the session for as long as that component. */
export function createSessionView(session: Session, options: { platform: Platform }): SessionView {
  const { platform } = options;
  const motion = createMotion();
  const waiting = waitClock();
  let sheet: DragGrid | null = null;
  const drag = createDragging(session, { platform, grid: () => sheet });

  /** Takes in what has to be known of a snapshot before anything draws it. */
  function note(next: SessionSnapshot): void {
    waiting.note(next);
    motion.know(loadedClips(next));
  }

  let last = session.getSnapshot();
  note(last);

  let snapshot = $state.raw(last);
  let announcement = $state('');
  let fitted = $state(0);
  let pointed = $state<number | null>(null);
  let within = $state(false);
  let menu = $state.raw<ShownMenu | null>(null);
  let renaming = $state.raw<{ readonly track: TrackId; readonly release: () => void } | null>(null);
  let sizing = $state.raw<{
    readonly track: TrackId;
    readonly width: number;
    readonly alt: boolean;
    readonly release: () => void;
  } | null>(null);
  /** An undo ended the resize, and the grip's own drag still runs. */
  let abandoned = false;

  function take(): void {
    const next = session.getSnapshot();
    if (next === last) return;
    const said = announce(last, next);
    if (said !== '') announcement = said;
    note(next);
    if (next.set.arranged !== last.set.arranged) menu = null;
    last = next;
    snapshot = next;
  }

  $effect(() => {
    const release = [
      session.subscribe(take),
      session.onProgress((progress) => motion.report(progress)),
    ];
    // Whatever changed before anything was listening.
    untrack(take);
    return () => {
      for (const off of release) off();
      motion.dispose();
    };
  });

  const arranged = $derived(snapshot.set.arranged);
  const selection = $derived(snapshot.selection);
  const cursor = $derived(selection.cursor);
  const keepGroups = keeper<'groups', readonly CellGridGroup[]>();
  const keepClip = keeper<ClipId, ShownClip>();
  const keepTrack = keeper<TrackId, ShownTrack>();
  const keepDeck = keeper<string, ShownDeck>();
  const keepRow = keeper<number, ShownRow>();

  /** The arrangement as it would be, were the dragged grip let go now. */
  const sized = $derived.by(() => {
    if (sizing === null) return arranged;
    const { track, width, alt } = sizing;
    return alt ? resizeEveryTrack(arranged, width) : resizeTrack(arranged, track, width);
  });

  const groups = $derived(
    keepGroups(
      'groups',
      sized.decks.map((deck) => ({
        id: deck.id,
        label: `Deck ${deck.number}`,
        minWidth: DECK_MIN_WIDTH,
        columns: deck.tracks.map((track) => ({
          id: track.id,
          label: track.name,
          width: track.folded ? TRACK_WIDTH.folded : track.width,
          folded: track.folded,
        })),
      })),
    ),
  );

  const filled = $derived(lastFilledRow(arranged));
  const cursorRow = $derived(cursor.at === 'slot' || cursor.at === 'row' ? cursor.row : null);
  // One more than fits whole, so the slots run under the foot rather than stop short of it.
  const rowCount = $derived(
    Math.max(filled + 3, fitted && fitted + 1, cursorRow === null ? 0 : cursorRow + 2),
  );
  const active = $derived(snapshot.ready ? toPlace(cursor) : null);
  const canStop = $derived(controlState(snapshot, { of: 'app', control: 'stop' }).enabled);

  /** The row pointed at, else the row the keyboard is on while the grid has focus. */
  const litRow = $derived(pointed ?? (within && cursor.at === 'row' ? cursor.row : null));
  /** What launching that row would start. */
  const lit = $derived(
    litRow === null ? [] : rowFace(snapshot, litRow).starts.map(({ clip }) => clip.id),
  );

  function lightOf(row: number, clip: ClipId): Light {
    if (row !== litRow) return null;
    return lit.includes(clip) ? 'lit' : 'dim';
  }

  /** Each waiting clip of the set: where it is and since when it has waited. */
  const waits = $derived.by(() => {
    const placed = placedClips(arranged);
    return snapshot.engine.decks
      .flatMap((deck) => deck.waiting)
      .flatMap(({ id }) => {
        const at = placed.get(id);
        const since = waiting.since(id);
        return at === undefined || since === null ? [] : [{ row: at.row, track: at.track, since }];
      });
  });

  /** When the first of these began to wait. */
  function earliest(those: typeof waits): number | null {
    return those.length === 0 ? null : Math.min(...those.map(({ since }) => since));
  }

  function clip(column: string, row: number): ShownClip | null {
    const at = findTrack(arranged, column);
    const found = at?.track.clips[row];
    if (at === null || found === undefined) return null;
    const face = clipFace(snapshot, at.deck, found);
    const slot = { of: 'slot', track: column, row } as const;
    return keepClip(found.id, {
      id: found.id,
      name: found.name,
      color: found.color,
      face,
      ending: face.ending || drag.ends(found.id),
      light: lightOf(row, found.id),
      since: face.waiting ? waiting.since(found.id) : null,
      controls: {
        play: controlName({ ...slot, control: 'play' }),
        restart: controlName({ ...slot, control: 'restart' }),
      },
    });
  }

  /** What is loaded of a track's clips. */
  function loadedOf(column: string, deck: SetDeck): Pick<ShownTrack, 'loaded' | 'ending'> {
    const placed = placedClips(arranged);
    let loaded: ShownTrack['loaded'] = null;
    let ending = false;
    for (const heard of snapshot.engine.decks.flatMap((d) => d.clips)) {
      const at = placed.get(heard.id);
      if (at?.track !== column) continue;
      const face = clipFace(snapshot, deck, at.clip);
      loaded = face.loaded === 'playing' ? 'playing' : (loaded ?? face.loaded);
      ending ||= face.ending || drag.ends(heard.id);
    }
    return { loaded, ending };
  }

  function track(column: string): ShownTrack {
    const { deck, track: shown } = held(findTrack(arranged, column), column);
    const { name, color, folded } = shown;
    const onRow = folded && litRow !== null ? shown.clips[litRow] : undefined;
    return keepTrack(column, {
      name,
      color,
      folded,
      ...(folded ? loadedOf(column, deck) : { loaded: null, ending: false }),
      since: folded ? earliest(waits.filter((wait) => wait.track === column)) : null,
      light: onRow && litRow !== null ? lightOf(litRow, onRow.id) : null,
      control: controlName({ of: 'track', track: column, control: 'fold' }),
    });
  }

  function deck(group: string): ShownDeck {
    const shown = held(findDeck(arranged, group), group);
    const face = deckFace(snapshot, shown);
    const [loaded] = face.clips;
    const [next] = face.next;
    const tune = loaded && snapshot.tunes[tuneId(loaded.tune)];
    const facts = tune?.status === 'ready' ? tune.facts : null;
    return keepDeck(group, {
      number: shown.number,
      face,
      facts,
      since: next ? waiting.since(next.id) : null,
      states: byControl((control) => controlState(snapshot, { of: 'deck', deck: group, control })),
      controls: byControl((control) => controlName({ of: 'deck', deck: group, control })),
      addTrack: controlName({ of: 'deck', deck: group, control: 'add-track' }),
      active: cursor.at === 'deck-control' && cursor.deck === group ? cursor.control : null,
      live:
        loaded && facts
          ? {
              position: motion.position(loaded.id),
              time: motion.time(loaded.id),
              lap: motion.lap(loaded.id),
            }
          : null,
    });
  }

  function row(at: number): ShownRow {
    const launch = { of: 'row', row: at, control: 'launch' } as const;
    return keepRow(at, {
      enabled: controlState(snapshot, launch).enabled,
      since: earliest(waits.filter((wait) => wait.row === at)),
      control: controlName(launch),
    });
  }

  function use(control: ControlRef, value?: number): void {
    session.use(controlName(control), value);
  }

  function pressSlot(slot: SlotRef, event: PointerEvent): void {
    const toggling = platform === 'mac' ? event.metaKey : event.ctrlKey;
    const how: SelectHow = event.shiftKey ? 'range' : toggling ? 'toggle' : 'only';
    const now = session.getSnapshot().selection;
    const choose = () => session.select(slot, how);
    const oneOfSeveral = now.slots.length > 1 && isSelected(now, slot);
    // Waits for the release, so that a drag of one of several still carries them all.
    const waits = oneOfSeveral && how !== 'range';
    if (!waits) choose();
    if (clipAt(session.getSnapshot().set.arranged, slot) !== null) {
      drag.grab({ of: 'clips', from: slot }, event, waits ? choose : undefined);
    } else if (waits) trackPointer(event, { onclick: choose });
  }

  function press(place: CellGridPlace, event: PointerEvent): void {
    if (place.kind === 'cell') {
      pressSlot({ track: place.column, row: place.row }, event);
      return;
    }
    session.goTo(toCursor(place));
    if (place.kind === 'column') {
      const folded = findTrack(arranged, place.column)?.track.folded === true;
      // Unfolds on release, so that a drag can carry the folded track.
      const unfold = () => use({ of: 'track', track: place.column, control: 'fold' }, 0);
      drag.grab({ of: 'track', track: place.column }, event, folded ? unfold : undefined);
    } else if (place.kind === 'group') drag.grab({ of: 'deck', deck: place.group }, event);
  }

  function move(to: CellGridMove, extend: boolean): void {
    if (to !== 'page-up' && to !== 'page-down') {
      session.act(STEPS[to][extend ? 1 : 0]);
      return;
    }
    const from = session.getSnapshot().selection.cursor;
    if (from.at !== 'slot') return;
    const by = Math.max(1, fitted) * (to === 'page-up' ? -1 : 1);
    const slot = { track: from.track, row: Math.max(0, from.row + by) };
    session.select(slot, extend ? 'range' : 'only');
  }

  function rename(track: TrackId): void {
    if (renaming !== null) return;
    renaming = { track, release: session.holdGesture(() => endRename(null)) };
  }

  function endRename(name: string | null): void {
    if (renaming === null) return;
    const { track, release } = renaming;
    renaming = null;
    release();
    if (name !== null) session.renameTrack(track, name);
  }

  function endResize(): void {
    sizing?.release();
    sizing = null;
  }

  function resizeColumn(
    column: string,
    width: number,
    final: boolean,
    { alt }: { alt: boolean },
  ): void {
    if (abandoned) return;
    if (final) {
      endResize();
      if (alt) session.resizeEveryTrack(width);
      else session.resizeTrack(column, width);
      return;
    }
    const release =
      sizing?.release ??
      session.holdGesture(() => {
        endResize();
        abandoned = true;
      });
    sizing = { track: column, width, alt, release };
  }

  return {
    platform,
    motion,
    get ready() {
      return snapshot.ready;
    },
    get announcement() {
      return announcement;
    },
    get groups() {
      return groups;
    },
    get rowCount() {
      return rowCount;
    },
    get active() {
      return active;
    },
    get canStop() {
      return canStop;
    },
    get ghost() {
      return drag.ghost;
    },
    get insertion() {
      return drag.insertion;
    },
    get menu() {
      return menu;
    },
    get renaming() {
      return renaming?.track ?? null;
    },
    isSelected: (column, at) => isSelected(selection, { track: column, row: at }),
    isTarget: (column, at) => drag.isTarget(column, at),
    cellLabel(column, at) {
      const shown = findTrack(arranged, column)?.track;
      if (shown === undefined || shown.clips[at] !== undefined) return undefined;
      return `${shown.name}, row ${at + 1}`;
    },
    clip,
    track,
    deck,
    row,
    press,
    grabTune: (tune, event) => drag.grab({ of: 'tune', tune }, event),
    mount(grid) {
      sheet = grid;
      return () => {
        drag.cancel();
        endResize();
        endRename(null);
        menu = null;
        sheet = null;
      };
    },
    useSlot(column, at, control) {
      session.select({ track: column, row: at }, 'only');
      use({ of: 'slot', track: column, row: at, control });
    },
    goTo: (place) => session.goTo(toCursor(place)),
    point(at) {
      pointed = at;
    },
    focusWithin(focused) {
      within = focused;
    },
    fit(rows) {
      fitted = rows;
    },
    move,
    use,
    aim: (place) => session.aim(toCursor(place)),
    openMenu(at) {
      menu = menuFor(session.getSnapshot(), platform, at);
    },
    closeMenu() {
      menu = null;
    },
    chooseMenu(id, color) {
      // An item's id is the action it was made from.
      if (color === undefined) session.act(id as SessionAction);
      else session.color(color);
    },
    rename,
    endRename,
    resizeColumn,
    cancelResize: endResize,
    restoreColumn: (column) => session.resetTrackWidth(column),
    newPress() {
      abandoned = false;
    },
  };
}
