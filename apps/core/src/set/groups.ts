/**
 * Where a group of clips lands, and the clipboard. A column is a place among the open tracks. These
 * only say where: `landClips` puts the clips there.
 */
import { clipAt, openTracks, placedClips } from './find.js';
import type { Arrangement, ClipId, PlacedClip, SetClip, SlotRef, TrackId } from './types.js';

export interface Landing {
  readonly clip: SetClip;
  readonly at: SlotRef;
}

/** Copied clips, each counted from the group's top left corner in open tracks. */
export interface Clipboard {
  readonly clips: readonly {
    readonly column: number;
    readonly row: number;
    readonly clip: SetClip;
  }[];
}

/** The clips of `ids` that are in the arrangement, with where they are. */
function groupOf(a: Arrangement, ids: readonly ClipId[]): readonly PlacedClip[] {
  const placed = placedClips(a);
  return ids.flatMap((id) => placed.get(id) ?? []);
}

/** The open tracks' ids by column. */
function columnsOf(a: Arrangement): readonly TrackId[] {
  return openTracks(a).map((track) => track.id);
}

/** The slot in that column and row, or null when it is off the grid. */
function slotAt(columns: readonly TrackId[], column: number, row: number): SlotRef | null {
  const track = columns[column];
  return track !== undefined && row >= 0 ? { track, row } : null;
}

/**
 * Where a group lands, keeping its arrangement, when the slot `from` is dropped on the slot `onto`.
 * Folded tracks are stepped over. Null when any clip would run off the grid, or when `from`, `onto`
 * or a clip of the group is in no open track.
 */
export function moveLandings(
  a: Arrangement,
  clips: readonly ClipId[],
  from: SlotRef,
  onto: SlotRef,
): readonly Landing[] | null {
  const columns = columnsOf(a);
  const start = columns.indexOf(from.track);
  const end = columns.indexOf(onto.track);
  if (start === -1 || end === -1) return null;
  const landings: Landing[] = [];
  for (const { clip, track, row } of groupOf(a, clips)) {
    const column = columns.indexOf(track);
    if (column === -1) return null;
    const at = slotAt(columns, column + end - start, row + onto.row - from.row);
    if (at === null) return null;
    landings.push({ clip, at });
  }
  return landings;
}

/** The group as copied. A clip in a folded track has no column, so it is left out. */
export function clipboardOf(a: Arrangement, clips: readonly ClipId[]): Clipboard {
  const columns = columnsOf(a);
  const copied = groupOf(a, clips).flatMap(({ clip, track, row }) => {
    const column = columns.indexOf(track);
    return column === -1 ? [] : [{ column, row, clip }];
  });
  const left = Math.min(...copied.map((c) => c.column));
  const top = Math.min(...copied.map((c) => c.row));
  return {
    clips: copied.map(({ column, row, clip }) => ({ column: column - left, row: row - top, clip })),
  };
}

/**
 * Where a paste lands with its top left corner on `at`; null when any clip would run off the grid.
 * The clips keep their ids: pass the landings through `asCopies`.
 */
export function pasteLandings(
  a: Arrangement,
  clipboard: Clipboard,
  at: SlotRef,
): readonly Landing[] | null {
  const columns = columnsOf(a);
  const start = columns.indexOf(at.track);
  if (start === -1) return null;
  const landings: Landing[] = [];
  for (const { column, row, clip } of clipboard.clips) {
    const slot = slotAt(columns, start + column, at.row + row);
    if (slot === null) return null;
    landings.push({ clip, at: slot });
  }
  return landings;
}

/**
 * Where a duplicate of the group lands: in the same tracks, one group height below, or as much lower
 * as it takes for every slot to be empty. The clips keep their ids: pass the landings through
 * `asCopies`.
 */
export function duplicateLandings(a: Arrangement, clips: readonly ClipId[]): readonly Landing[] {
  const group = groupOf(a, clips);
  if (group.length === 0) return [];
  const rows = group.map((c) => c.row);
  let down = Math.max(...rows) - Math.min(...rows) + 1;
  while (group.some(({ track, row }) => clipAt(a, { track, row: row + down }) !== null)) down += 1;
  return group.map(({ clip, track, row }) => ({ clip, at: { track, row: row + down } }));
}

/** The same landings of new clips. */
export function asCopies(landings: readonly Landing[], newId: () => string): readonly Landing[] {
  return landings.map(({ clip, at }) => ({ clip: { ...clip, id: newId() }, at }));
}
