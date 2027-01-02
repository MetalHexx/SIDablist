<script lang="ts">
  import {
    COLUMNS,
    COLUMN_LABELS,
    playRefusal,
    playerDevice,
    type ColumnId,
    type Device,
    type DeviceId,
    type DeviceState,
    type FileRow,
    type PlayerState,
    type RowSort,
  } from '@live-sid/core';
  import { TreeGrid, type TreeGridColumn, type TreeGridRow } from '@live-sid/design-system';
  import type { TableEntry } from './collection-view.svelte.js';
  import { formatBpm, formatChip, formatClock, formatLength } from './format.js';

  interface Props {
    /** Which columns are on; they show in `COLUMNS` order. */
    columns: Readonly<Record<ColumnId, boolean>>;
    rowCount: number;
    /** The row at a visible index, or null while its page loads. Read reactively. */
    rowAt: (index: number) => TableEntry | null;
    /** Null is best match: no column is marked. */
    sort: RowSort | null;
    /** The id of the selected row, or null. */
    selected: string | null;
    /** What decides which tunes are dimmed, and which row carries the playing marker. */
    devices: readonly Device[];
    states: Readonly<Record<DeviceId, DeviceState>>;
    player: PlayerState;
    /** When this changes the table scrolls back to the top. */
    resetKey: string;
    onrange: (start: number, end: number) => void;
    onsort: (column: ColumnId) => void;
    onselect: (id: string) => void;
    onexpand: (id: string, expanded: boolean) => void;
    /** The primary button went down on a readable tune's row, where a drag of it can begin. */
    onrowpress: (id: string, event: PointerEvent) => void;
    /** Left arrow leaves the table for what is beside it. */
    onleave?: (() => void) | undefined;
  }

  let {
    columns,
    rowCount,
    rowAt,
    sort,
    selected,
    devices,
    states,
    player,
    resetKey,
    onrange,
    onsort,
    onselect,
    onexpand,
    onrowpress,
    onleave,
  }: Props = $props();

  let grid: ReturnType<typeof TreeGrid> | undefined;

  /** Focuses and selects the first row; with no rows, focus stays where it is. */
  export function enter(): void {
    grid?.enter();
  }

  /** Focuses the row the table was last on, or its first. */
  export function resume(): void {
    grid?.resume();
  }

  /** The mockup's proportions: a column's share of the row, so fewer columns means wider ones. */
  const WIDTHS: Readonly<Record<ColumnId, string>> = {
    title: '22fr',
    composer: '20fr',
    artist: '13fr',
    year: '5.5fr',
    length: '6fr',
    bpm: '5fr',
    key: '5fr',
    chip: '6fr',
    clock: '5.5fr',
    subtunes: '7fr',
    sids: '5fr',
    group: '12fr',
    folder: '14fr',
  };

  const NUMBERS: ReadonlySet<ColumnId> = new Set(['year', 'length', 'bpm', 'subtunes', 'sids']);

  const gridColumns = $derived<TreeGridColumn[]>(
    COLUMNS.filter((id) => columns[id]).map((id) => ({
      id,
      label: COLUMN_LABELS[id],
      width: WIDTHS[id],
      sortable: true,
      ...(NUMBERS.has(id) ? { align: 'end' as const, tabular: true } : {}),
    })),
  );

  const device = $derived(playerDevice(devices, states));

  function isColumn(id: string): id is ColumnId {
    return (COLUMNS as readonly string[]).includes(id);
  }

  function fileCells(file: FileRow): Record<string, string> {
    return {
      title: file.title,
      composer: file.composer,
      artist: file.artist,
      year: file.year,
      length: formatLength(file.lengthMs),
      bpm: formatBpm(file.bpm),
      key: file.musicalKey ?? '',
      chip: formatChip(file.chipModel),
      clock: formatClock(file.clock),
      subtunes: file.subtunes > 0 ? String(file.subtunes) : '',
      sids: file.sids > 0 ? String(file.sids) : '',
      group: file.group,
      folder: file.folder,
    };
  }

  function gridRow(entry: TableEntry): TreeGridRow {
    const { file } = entry;
    const reason = playRefusal(file, device);
    const dimming = reason === null ? {} : { dimmed: true, description: reason };
    const playing = player.status === 'playing' && player.sidHash === file.sidHash;

    if (entry.kind === 'subtune') {
      const { subtune } = entry;
      return {
        id: entry.id,
        level: 2,
        ordinal: String(subtune.subtune),
        cells: {
          title: subtune.title,
          artist: subtune.artist,
          length: formatLength(subtune.lengthMs),
          bpm: formatBpm(subtune.bpm),
          key: subtune.musicalKey ?? '',
        },
        expandable: false,
        expanded: false,
        grabbable: file.readable,
        ...dimming,
        ...(playing && player.subtune === subtune.subtune ? { marker: true } : {}),
      };
    }

    // Its subtune carries the marker when that row is on screen.
    const shownBelow =
      player.subtune !== null && player.subtune >= 1 && player.subtune <= entry.subtuneCount;
    return {
      id: entry.id,
      level: 1,
      cells: fileCells(file),
      expandable: file.subtunes > 1,
      expanded: entry.subtuneCount > 0,
      grabbable: file.readable,
      ...dimming,
      ...(playing && !shownBelow ? { marker: true } : {}),
    };
  }

  function rowOf(index: number): TreeGridRow | null {
    const entry = rowAt(index);
    return entry === null ? null : gridRow(entry);
  }
</script>

<div class="table" data-area="tunes">
  <TreeGrid
    bind:this={grid}
    label="Tunes"
    columns={gridColumns}
    {rowCount}
    {resetKey}
    rowAt={rowOf}
    {onrange}
    {sort}
    onsort={(column) => {
      if (isColumn(column)) onsort(column);
    }}
    {selected}
    {onselect}
    {onexpand}
    {onrowpress}
    {onleave}
  />
</div>

<style>
  @layer components {
    .table {
      block-size: 100%;
      min-block-size: 0;
    }
  }
</style>
