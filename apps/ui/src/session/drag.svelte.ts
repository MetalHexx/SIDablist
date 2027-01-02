/**
 * Session View's drag: what is carried, where the pointer has it and what letting go there would do.
 * One runs at a time, and while it does, what it shows is what releasing drops.
 */
import type { Platform, TuneSelection } from '@live-sid/core';
import type { Drag, Session, SessionSnapshot } from '@live-sid/core/session';
import {
  clipAt,
  findDeck,
  findTrack,
  isSelected,
  moveDeck,
  moveTrack,
  pickedClips,
  type Arrangement,
  type ClipId,
  type DeckId,
  type SlotRef,
  type TrackId,
} from '@live-sid/core/set';
import {
  trackPointer,
  type CellGridInsertion,
  type CellGridPlace,
  type PointerPoint,
} from '@live-sid/design-system';

export type Carried =
  | { readonly of: 'tune'; readonly tune: TuneSelection }
  /** The selected clips if the one at `from` is among them, else that one. */
  | { readonly of: 'clips'; readonly from: SlotRef }
  | { readonly of: 'track'; readonly track: TrackId }
  | { readonly of: 'deck'; readonly deck: DeckId };

/** What a drag asks of the grid, which `CellGrid` answers. */
export interface DragGrid {
  scrollNear(x: number, y: number, axes?: 'both' | 'inline'): boolean;
  locate(x: number, y: number): CellGridPlace | null;
  insertionAt(x: number, y: number, kind: 'column' | 'group'): CellGridInsertion | null;
  focus(): void;
}

/** What `DragLayer` draws beside the pointer. */
export interface Ghost {
  readonly x: number;
  readonly y: number;
  readonly label: string;
  readonly effect: 'move' | 'copy' | 'refused';
  /** How many are carried beside the one named. */
  readonly more: number;
  readonly swatch: number | null;
}

export interface Dragging {
  /** Null while nothing is dragged, as `insertion` is. */
  readonly ghost: Ghost | null;
  /** Where a carried track or deck would land. */
  readonly insertion: CellGridInsertion | null;
  /** Whether releasing now would fill the slot. */
  isTarget(column: string, row: number): boolean;
  /** Whether releasing now would stop the clip. */
  ends(clip: ClipId): boolean;
  /**
   * Follows the press `event` began: a drag of `carried` once the pointer has moved, and `onclick`
   * if it is released before that.
   */
  grab(carried: Carried, event: PointerEvent, onclick?: () => void): void;
  /** Calls off the drag that runs. */
  cancel(): void;
}

type Face = Omit<Ghost, 'x' | 'y'>;

/** What the grid has under the pointer: a place for clips and a tune, else an insertion. */
type Where = CellGridPlace | CellGridInsertion | null;

const NONE: ReadonlySet<never> = new Set();

const slotKey = ({ track, row }: SlotRef) => `${track} ${row}`;

/** `was` while it holds exactly these, so that what reads it is not told of a change. */
function kept<T>(was: ReadonlySet<T>, items: readonly T[]): ReadonlySet<T> {
  const next = new Set(items);
  return next.size === was.size && items.every((item) => was.has(item)) ? was : next;
}

/** How what is carried looks beside the pointer; null when the set no longer has it. */
function faceOf(carried: Carried, { set, selection }: SessionSnapshot): Face | null {
  const { arranged } = set;
  const face = (label: string, swatch: number | null = null, more = 0): Face => ({
    label,
    swatch,
    more,
    effect: 'move',
  });
  switch (carried.of) {
    case 'tune':
      return face(carried.tune.title);
    case 'clips': {
      const clip = clipAt(arranged, carried.from);
      if (clip === null) return null;
      const among = isSelected(selection, carried.from);
      const count = among ? pickedClips(arranged, selection).length : 1;
      return face(clip.name, clip.color, count - 1);
    }
    case 'track': {
      const found = findTrack(arranged, carried.track);
      return found && face(found.track.name, found.track.color);
    }
    case 'deck': {
      const deck = findDeck(arranged, carried.deck);
      return deck && face(`Deck ${deck.number}`);
    }
  }
}

/** What releasing over `where` asks of the session; null where nothing can be let go. */
function dragTo(carried: Carried, where: Where, copy: boolean, a: Arrangement): Drag | null {
  if (where === null) return null;
  switch (carried.of) {
    case 'tune':
    case 'clips': {
      if (where.kind !== 'cell') return null;
      const onto = { track: where.column, row: where.row };
      return carried.of === 'tune'
        ? { of: 'tune', tune: carried.tune, onto }
        : { of: 'clips', from: carried.from, onto, copy };
    }
    case 'track': {
      if (where.kind !== 'column' || !('index' in where)) return null;
      const before = findDeck(a, where.group)?.tracks[where.index]?.id ?? null;
      return { of: 'track', track: carried.track, to: { deck: where.group, before } };
    }
    case 'deck': {
      if (where.kind !== 'group' || !('index' in where)) return null;
      return { of: 'deck', deck: carried.deck, before: a.decks[where.index]?.id ?? null };
    }
  }
}

/** Whether the drag would leave what it carries where it is. */
function putBack(a: Arrangement, drag: Drag): boolean {
  switch (drag.of) {
    case 'tune':
      return false;
    case 'clips':
      return slotKey(drag.from) === slotKey(drag.onto);
    case 'track':
      return moveTrack(a, drag.track, drag.to) === a;
    case 'deck':
      return moveDeck(a, drag.deck, drag.before) === a;
  }
}

/** What a plan reads of the session beside the arrangement. */
function readByPlan({ selection, engine, devices, states }: SessionSnapshot): readonly unknown[] {
  return [selection, engine.decks, devices, states];
}

export function createDragging(
  session: Session,
  options: { platform: Platform; grid: () => DragGrid | null },
): Dragging {
  const { platform } = options;
  let ghost = $state.raw<Ghost | null>(null);
  let insertion = $state.raw<CellGridInsertion | null>(null);
  let targets = $state.raw<ReadonlySet<string>>(NONE);
  let ending = $state.raw<ReadonlySet<ClipId>>(NONE);
  /** Cancels the drag that runs; null while none does. */
  let running: (() => void) | null = null;

  function grab(carried: Carried, event: PointerEvent, onclick?: () => void): void {
    const moves = carried.of === 'track' || carried.of === 'deck';
    /** Gives up what the drag holds; null unless this press is one now. */
    let release: (() => void) | null = null;
    let face: Face;
    /** The place and copy key the plan was last asked over. */
    let asked: string | undefined;
    /** What releasing drops: what the plan was last asked with, unless that was refused. */
    let offered: Drag | null = null;

    function start(): boolean {
      const from = session.getSnapshot();
      const found = faceOf(carried, from);
      if (running !== null || found === null) return false;
      face = found;

      let read = readByPlan(from);
      const unfollow = session.subscribe(() => {
        const now = session.getSnapshot();
        if (now.set.arranged !== from.set.arranged) {
          cancel();
          return;
        }
        const next = readByPlan(now);
        // Asked again on the next frame, or the marks would say what a drop no longer does.
        if (next.some((part, i) => part !== read[i])) asked = undefined;
        read = next;
      });
      const unhold = session.holdGesture(cancel);
      release = () => {
        unfollow();
        unhold();
      };
      running = cancel;
      return true;
    }

    function ask(where: Where, copy: boolean): void {
      const now = session.getSnapshot();
      const { arranged } = now.set;
      const drag = dragTo(carried, where, copy, arranged);
      const still = drag !== null && putBack(arranged, drag);
      const plan = drag === null || still ? null : session.planDrop(drag);
      offered = plan && drag;

      const refused = plan === null && !still;
      const effect = refused ? 'refused' : copy && carried.of === 'clips' ? 'copy' : 'move';
      face = { ...(faceOf(carried, now) ?? face), effect };
      targets = kept(targets, plan?.fills.map(slotKey) ?? []);
      ending = kept(ending, plan?.stops ?? []);
      insertion = plan !== null && where !== null && 'index' in where ? where : null;
    }

    function frame({ x, y, ctrlKey, altKey }: PointerPoint): void {
      const grid = options.grid();
      if (grid === null) return;
      grid.scrollNear(x, y, moves ? 'inline' : 'both');
      const where = moves
        ? grid.insertionAt(x, y, carried.of === 'track' ? 'column' : 'group')
        : grid.locate(x, y);
      const copy = platform === 'mac' ? altKey : ctrlKey;
      const over = `${copy} ${JSON.stringify(where)}`;
      if (over !== asked) {
        asked = over;
        ask(where, copy);
      }
      ghost = { x, y, ...face };
    }

    function finish(): void {
      if (release === null) return;
      release();
      release = null;
      running = null;
      ghost = null;
      insertion = null;
      targets = NONE;
      ending = NONE;
    }

    const cancel = trackPointer(event, {
      onclick: () => onclick?.(),
      onstart: start,
      onframe: frame,
      ondrop: () => {
        const drag = offered;
        // First, or the drop's own edit would call the drag off.
        finish();
        if (drag === null) return;
        session.drop(drag);
        options.grid()?.focus();
      },
      oncancel: finish,
    });
  }

  return {
    get ghost() {
      return ghost;
    },
    get insertion() {
      return insertion;
    },
    isTarget: (column, row) => targets.has(slotKey({ track: column, row })),
    ends: (clip) => ending.has(clip),
    grab,
    cancel: () => running?.(),
  };
}
