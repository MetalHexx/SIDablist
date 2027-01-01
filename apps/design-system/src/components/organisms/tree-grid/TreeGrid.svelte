<script module lang="ts">
  export interface TreeGridColumn {
    id: string;
    label: string;
    align?: 'start' | 'end';
    /** A grid track size: a fraction ('2fr') or a percentage. */
    width: string;
    /** The header becomes a button that asks the app to sort by this column. */
    sortable: boolean;
    /** Tabular figures, so numbers line up down the column. */
    tabular?: boolean;
  }

  /**
   * One row of the grid, in display order. The app owns which rows are expanded and which pages are
   * loaded; the grid asks for a row by index and draws only the ones on screen.
   */
  export interface TreeGridRow {
    id: string;
    /** Nesting depth: 1 for a parent, 2 for a child, which is indented and shows `ordinal`. */
    level: 1 | 2;
    /** The text of each cell, by column id. */
    cells: Readonly<Record<string, string>>;
    expandable: boolean;
    expanded: boolean;
    /** Shown before the first cell's text at level 2, e.g. the subtune number. */
    ordinal?: string;
    dimmed?: boolean;
    /** Why the row is dimmed: its tooltip, and the row's accessible description. */
    description?: string;
    /** A small 'playing' Lamp dot after the first cell's text. */
    marker?: boolean;
    /** Can be picked up: the `grab` cursor, and a press calls `onrowpress`. */
    grabbable?: boolean;
  }

  export interface TreeGridSort {
    column: string;
    direction: 'ascending' | 'descending';
  }
</script>

<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { GRID_ROW_HEIGHT_PX } from '../../../styling/tokens/sizes.js';
  import { virtualWindow } from '../../../utils/virtual-window.js';
  import Icon from '../../atoms/icon/Icon.svelte';
  import Lamp from '../../atoms/lamp/Lamp.svelte';
  import Tooltip from '../../atoms/tooltip/Tooltip.svelte';

  interface Props {
    columns: readonly TreeGridColumn[];
    rowCount: number;
    /**
     * The row at an index, or null while its page loads (a placeholder row is drawn). It is read
     * reactively: when pages land, the app either reads state inside it (a version it bumps, or the
     * pages themselves in a `$state`) or passes a new function.
     */
    rowAt: (index: number) => TreeGridRow | null;
    /** The visible index range, widened by the overscan, changed: the app fetches what it lacks. */
    onrange?: ((start: number, end: number) => void) | undefined;
    sort?: TreeGridSort | null;
    /** A sortable header was pressed; the app decides the direction and passes `sort` back. */
    onsort?: ((column: string) => void) | undefined;
    /** The id of the selected row, or null. */
    selected?: string | null;
    onselect?: ((id: string) => void) | undefined;
    /** Asks the app to open or close an expandable row. */
    onexpand?: ((id: string, expanded: boolean) => void) | undefined;
    /** The grid's accessible name. */
    label: string;
    /** When this changes the grid scrolls back to the top: a new set of rows, or a new order. */
    resetKey?: string | undefined;
    /** Set when a pane sits to the left: Left leaves for it, and Enter (without `onactivate`) and Space open or close. */
    onleave?: (() => void) | undefined;
    /** The primary button went down on a grabbable row, and not on its chevron. */
    onrowpress?: ((id: string, event: PointerEvent) => void) | undefined;
    /** Enter on a row. When set, Enter no longer selects, opens or closes. */
    onactivate?: ((id: string) => void) | undefined;
  }

  let {
    columns,
    rowCount,
    rowAt,
    onrange,
    sort = null,
    onsort,
    selected = $bindable(null),
    onselect,
    onexpand,
    label,
    resetKey,
    onleave,
    onrowpress,
    onactivate,
  }: Props = $props();

  const OVERSCAN = 6;

  const uid = $props.id();

  let viewport: HTMLElement | undefined;
  let scrollTop = $state(0);
  let clientHeight = $state(0);
  /** Where the last focused row is, or -1. It follows the row while the row is rendered. */
  let activeIndex = $state(-1);
  /** That row's id, which is what identifies it as rows move. Null until its page arrives. */
  let activeId: string | null = null;
  /** A focused row whose page had not arrived, so selection (which follows focus) is still owed. */
  let pendingSelect = $state<number | null>(null);
  /** Whether the grid or a row held focus before an update, so it is owed back afterwards. */
  let owesFocus = false;

  /** The sticky header covers the top of the viewport, so the rows have the rest of it. */
  const bodyHeight = $derived(Math.max(0, clientHeight - GRID_ROW_HEIGHT_PX));

  /** The most rows a window can hold: rows are keyed by index modulo this, so each slot is unique. */
  const poolSize = $derived(Math.ceil(bodyHeight / GRID_ROW_HEIGHT_PX) + 1 + 2 * OVERSCAN);

  const win = $derived(
    virtualWindow({
      scrollTop,
      viewportHeight: bodyHeight,
      rowHeight: GRID_ROW_HEIGHT_PX,
      count: rowCount,
      overscan: OVERSCAN,
    }),
  );

  /** Always a full pool of rows, so a row leaving the window frees exactly the slot the entering one takes. */
  const renderEnd = $derived(Math.min(rowCount, win.start + poolSize));

  const entries = $derived.by(() => {
    const list: { slot: number; index: number; row: TreeGridRow | null }[] = [];
    for (let index = win.start; index < renderEnd; index++) {
      list.push({ slot: index % poolSize, index, row: rowAt(index) });
    }
    return list;
  });

  const described = $derived(
    entries.flatMap(({ slot, row }) =>
      row?.dimmed && row.description ? [{ slot, description: row.description }] : [],
    ),
  );

  const template = $derived(
    columns.map(({ width }) => (width.endsWith('fr') ? `minmax(0, ${width})` : width)).join(' '),
  );

  /**
   * The one row in the Tab sequence: the one last focused, else the selected one, else the first
   * visible, among the rows rendered, so the body stays reachable however far it has scrolled.
   */
  const tabStopIndex = $derived.by(() => {
    if (rowCount === 0) return -1;
    if (activeIndex >= win.start && activeIndex < renderEnd) return activeIndex;
    const chosen = entries.find(({ row }) => row !== null && row.id === selected);
    if (chosen) return chosen.index;
    return Math.min(renderEnd - 1, Math.max(win.start, Math.ceil(scrollTop / GRID_ROW_HEIGHT_PX)));
  });

  const rangeStart = $derived(win.start);

  const mount: Attachment<HTMLElement> = (node) => {
    viewport = node;
    return () => (viewport = undefined);
  };

  /** Records the row at an index as the active one. */
  function activate(index: number) {
    const id = rowAt(index)?.id;
    // A placeholder at the same position keeps the id: it is the same row with its page dropped.
    if (id !== undefined || index !== activeIndex) activeId = id ?? null;
    activeIndex = index;
  }

  /** The rendered entry of the active row: found by id, else by position while either has none. */
  function activeEntry() {
    return (
      entries.find(({ row }) => row !== null && row.id === activeId) ??
      entries.find(({ index, row }) => index === activeIndex && (row === null || activeId === null))
    );
  }

  /**
   * Rows are recycled by slot, so an update can move the focused element, which drops focus, or
   * leave it showing another row. This notes, before the DOM changes, that focus is owed back.
   */
  function noteFocus() {
    void entries;
    void resetKey;
    // The grid or one of its rows; a header's sort button keeps its own focus.
    const focused = document.activeElement;
    owesFocus =
      focused instanceof HTMLElement &&
      viewport?.contains(focused) === true &&
      (focused === viewport || focused.dataset['index'] !== undefined);
  }

  $effect.pre(noteFocus);

  let lastResetKey = untrack(() => resetKey);

  /** Scrolls to the top, and forgets the active row, each time `resetKey` changes. */
  const scrollOnReset: Attachment<HTMLElement> = (node) => {
    if (resetKey === lastResetKey) return;
    lastResetKey = resetKey;
    activeIndex = -1;
    activeId = null;
    pendingSelect = null;
    node.scrollTop = 0;
    scrollTop = 0;
  };

  /**
   * After an update, follows the active row to its new position and gives back the focus it held.
   * While that row is not rendered the grid holds focus, and its keys carry on from `activeIndex`.
   */
  const keepFocus: Attachment<HTMLElement> = (node) => {
    void entries;
    void resetKey;
    untrack(() => {
      const entry = activeEntry();
      if (entry) {
        activeIndex = entry.index;
        activeId = entry.row?.id ?? activeId;
      }
      if (!owesFocus) return;
      owesFocus = false;
      const focused = document.activeElement;
      // Focus that something else has since taken stays there.
      if (focused !== document.body && !node.contains(focused)) return;
      const target = entry
        ? node.querySelector<HTMLElement>(`[data-index="${entry.index}"]`)
        : node;
      if (target !== focused) target?.focus({ preventScroll: true });
    });
  };

  /** Tells the app which rows are in the window, each time that range changes. */
  const reportRange: Attachment = () => {
    const [start, end] = [rangeStart, renderEnd];
    if (end > start) untrack(() => onrange?.(start, end));
  };

  /** Selects the focused row once its page lands, which `rowAt` reports by returning it. */
  const settleSelection: Attachment = () => {
    if (pendingSelect === null) return;
    const row = rowAt(pendingSelect);
    if (row) untrack(() => select(row.id));
  };

  function select(id: string) {
    pendingSelect = null;
    selected = id;
    onselect?.(id);
  }

  /** Scrolls a row into the part of the viewport the sticky header leaves free. */
  function reveal(index: number) {
    if (!viewport) return;
    const top = index * GRID_ROW_HEIGHT_PX;
    const bottom = top + GRID_ROW_HEIGHT_PX;
    if (top < viewport.scrollTop) viewport.scrollTop = top;
    else if (bottom > viewport.scrollTop + bodyHeight) viewport.scrollTop = bottom - bodyHeight;
    scrollTop = viewport.scrollTop;
  }

  /**
   * Moves focus to a row, scrolling it in, and selects it: selection follows focus. A row whose page
   * has not arrived is selected when it does.
   */
  async function moveTo(index: number) {
    activate(index);
    reveal(index);
    const row = rowAt(index);
    if (row) select(row.id);
    else pendingSelect = index;
    await tick();
    viewport?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.focus({ preventScroll: true });
  }

  /** The nearest level-1 row above a child, or -1 when it cannot be told because a page is missing. */
  function parentIndex(index: number): number {
    for (let above = index - 1; above >= 0; above--) {
      const row = rowAt(above);
      if (!row) return -1;
      if (row.level === 1) return above;
    }
    return -1;
  }

  /**
   * The way in from outside: focuses and selects the first row, scrolled to the top. An empty grid
   * has nowhere to go, so focus stays where it is.
   */
  export function enter(): void {
    if (rowCount > 0) void moveTo(0);
  }

  /** The way back from another pane: focuses and selects the row the Tab stop is on. */
  export function resume(): void {
    if (tabStopIndex >= 0) void moveTo(tabStopIndex);
  }

  function onkeydown(event: KeyboardEvent, index: number) {
    // A key that something has taken first is not acted on again.
    if (event.target !== event.currentTarget || event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const row = index >= 0 ? rowAt(index) : null;
    const last = rowCount - 1;
    const page = Math.max(1, Math.floor(bodyHeight / GRID_ROW_HEIGHT_PX));
    let target = -1;
    switch (event.key) {
      case 'ArrowDown':
        target = Math.min(last, index + 1);
        break;
      case 'ArrowUp':
        target = Math.max(0, index - 1);
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = last;
        break;
      case 'PageDown':
        target = Math.min(last, index + page);
        break;
      case 'PageUp':
        target = Math.max(0, index - page);
        break;
      case 'ArrowRight':
        if (!row?.expandable) break;
        if (!row.expanded) onexpand?.(row.id, true);
        else if (rowAt(index + 1)?.level === 2) target = index + 1;
        break;
      case 'ArrowLeft':
        if (onleave) onleave();
        else if (row?.expandable && row.expanded) onexpand?.(row.id, false);
        else if (row?.level === 2) target = parentIndex(index);
        break;
      case '+':
      case '=':
      case '-': {
        // Left for whoever else wants it on a row that cannot open.
        if (!row?.expandable) return;
        const open = event.key !== '-';
        if (row.expanded !== open) onexpand?.(row.id, open);
        break;
      }
      case 'Enter':
      case ' ':
        if (!row) break;
        if (event.key === 'Enter' && onactivate) {
          onactivate(row.id);
          break;
        }
        select(row.id);
        if (onleave && row.expandable) onexpand?.(row.id, !row.expanded);
        break;
      default:
        return;
    }
    event.preventDefault();
    // Pressed on the grid, standing in for a row that is not rendered: bring the row back.
    if (event.currentTarget === viewport && index >= 0) reveal(index);
    // An empty grid has no row to owe a selection to.
    if (target >= 0 && target <= last && target !== index) void moveTo(target);
  }

  function isOnChevron(event: Event): boolean {
    return event.target instanceof Element && event.target.closest('[data-chevron]') !== null;
  }

  function onclick(event: MouseEvent, index: number) {
    const row = rowAt(index);
    if (!row) return;
    if (row.expandable && isOnChevron(event)) onexpand?.(row.id, !row.expanded);
    else select(row.id);
  }

  function onpointerdown(event: PointerEvent, index: number) {
    const row = rowAt(index);
    if (event.button !== 0 || !row?.grabbable) return;
    if (row.expandable && isOnChevron(event)) return;
    onrowpress?.(row.id, event);
  }
</script>

<div
  class="grid"
  role="treegrid"
  aria-label={label}
  aria-rowcount={rowCount + 1}
  tabindex="-1"
  onkeydown={(event) => onkeydown(event, Math.min(activeIndex, rowCount - 1))}
  bind:clientHeight
  {@attach mount}
  {@attach scrollOnReset}
  {@attach reportRange}
  {@attach settleSelection}
  {@attach keepFocus}
  onscroll={(event) => (scrollTop = event.currentTarget.scrollTop)}
  style:--grid-columns={template}
>
  <div class="header" role="row" aria-rowindex={1}>
    {#each columns as column (column.id)}
      <div
        class="heading"
        role="columnheader"
        aria-sort={sort?.column === column.id ? sort.direction : undefined}
        data-end={column.align === 'end' ? '' : undefined}
      >
        {#if column.sortable}
          <button class="sort" type="button" onclick={() => onsort?.(column.id)}>
            <span class="caption">{column.label}</span>
            {#if sort?.column === column.id}
              <Icon name={sort.direction === 'ascending' ? 'chevron-up' : 'chevron-down'} />
            {/if}
          </button>
        {:else}
          <span class="caption">{column.label}</span>
        {/if}
      </div>
    {/each}
  </div>
  <div class="canvas" style:--grid-total="{win.totalHeight}px">
    <div class="window" style:--grid-offset="{win.offsetTop}px">
      {#each entries as { slot, index, row } (slot)}
        <div
          id="{uid}-row-{slot}"
          class="row"
          role="row"
          tabindex={index === tabStopIndex ? 0 : -1}
          aria-rowindex={index + 2}
          aria-level={row?.level}
          aria-expanded={row?.expandable ? row.expanded : undefined}
          aria-selected={row !== null && selected === row.id}
          aria-disabled={row?.dimmed ? 'true' : undefined}
          aria-busy={row === null ? 'true' : undefined}
          data-index={index}
          data-dimmed={row?.dimmed ? '' : undefined}
          data-grabbable={row?.grabbable ? '' : undefined}
          style:--grid-level={row ? row.level - 1 : 0}
          onclick={(event) => onclick(event, index)}
          onpointerdown={(event) => onpointerdown(event, index)}
          onkeydown={(event) => onkeydown(event, index)}
          onfocusin={() => activate(index)}
        >
          {#each columns as column, position (column.id)}
            <div
              class="cell"
              role="gridcell"
              data-end={column.align === 'end' ? '' : undefined}
              data-tabular={column.tabular ? '' : undefined}
            >
              <!-- A child cannot open, so it takes no chevron slot: its ordinal sits there instead. -->
              {#if position === 0 && row?.level !== 2}
                <span class="chevron" data-chevron aria-hidden="true">
                  {#if row?.expandable}
                    <Icon name={row.expanded ? 'chevron-down' : 'chevron-right'} />
                  {/if}
                </span>
              {/if}
              {#if position === 0 && !row}<span class="visually-hidden">Loading</span>{/if}
              {#if position === 0 && row?.ordinal}<span class="ordinal">{row.ordinal}</span>{/if}
              <!-- One element for a placeholder and a filled cell, so a page landing updates the
                   text in place instead of tearing the cell down and building it again. -->
              <span class={row ? 'text' : 'skeleton'} aria-hidden={row ? undefined : 'true'}>
                {row ? (row.cells[column.id] ?? '') : ''}
              </span>
              {#if position === 0 && row?.marker}
                <Lamp state="playing" label="Playing" size="sm" />
              {/if}
            </div>
          {/each}
        </div>
      {/each}
    </div>
  </div>
</div>
{#each described as { slot, description } (slot)}
  <Tooltip text={description} for="{uid}-row-{slot}" align="start" />
{/each}

<style>
  @layer components {
    .grid {
      position: relative;
      min-block-size: 0;
      block-size: 100%;
      overflow: hidden auto;
      scroll-padding-block-start: var(--size-grid-row);
      outline-offset: calc(-1 * var(--size-ring));

      --icon-size: var(--size-icon-sm);
    }

    .header {
      position: sticky;
      inset-block-start: 0;
      z-index: 1;
      display: grid;
      grid-template-columns: var(--grid-columns);
      align-items: center;
      block-size: var(--size-grid-row);
      border-block-end: var(--size-line) solid var(--border);
      background: var(--card);
      color: var(--muted-foreground);
      font-size: var(--text-small);
      font-weight: var(--weight-medium);
    }

    .heading {
      display: flex;
      align-items: center;
      min-inline-size: 0;
      padding-inline: var(--space-3);
    }

    .heading:first-child {
      padding-inline-start: var(--space-4);
    }

    .heading:last-child {
      padding-inline-end: var(--space-5);
    }

    .heading[data-end],
    .cell[data-end] {
      justify-content: flex-end;
      text-align: end;
    }

    .heading[aria-sort] {
      color: var(--foreground);
    }

    .sort {
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
      min-inline-size: 0;
      color: inherit;
      outline-offset: calc(-1 * var(--size-ring));
    }

    .sort:hover {
      color: var(--foreground);
    }

    /* A heading a few pixels wider than its column runs into the padding rather than being cut. */
    .caption {
      min-inline-size: 0;
      overflow: clip;
      overflow-clip-margin: var(--space-2);
      white-space: nowrap;
    }

    .canvas {
      position: relative;
      block-size: var(--grid-total);
    }

    .window {
      position: absolute;
      inset-inline: 0;
      inset-block-start: var(--grid-offset);
    }

    .row {
      display: grid;
      grid-template-columns: var(--grid-columns);
      align-items: center;
      block-size: var(--size-grid-row);
      border-block-end: var(--size-line) solid var(--grid-line);
      color: var(--foreground);
      font-size: var(--text-body);
      outline-offset: calc(-1 * var(--size-ring));
    }

    .row[data-grabbable] {
      cursor: grab;
    }

    .row[aria-level='2'] {
      background: var(--row-nested);
    }

    .row:hover {
      background: var(--accent);
    }

    .row[aria-selected='true'] {
      background: var(--selection);
    }

    .row[data-dimmed] {
      color: var(--dimmed-foreground);
    }

    .cell {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      min-inline-size: 0;
      padding-inline: var(--space-3);
    }

    .cell:first-child {
      padding-inline-start: calc(
        var(--grid-level) * (var(--size-indent) + var(--space-2)) + var(--space-4)
      );
    }

    .cell:last-child {
      padding-inline-end: var(--space-5);
    }

    .text {
      min-inline-size: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .cell[data-tabular] .text {
      font-variant-numeric: tabular-nums;
    }

    .chevron {
      display: inline-flex;
      flex: none;
      align-items: center;
      justify-content: center;
      inline-size: var(--size-chevron);
      color: var(--muted-foreground);
    }

    .row[aria-selected='true'] .chevron {
      color: var(--foreground);
    }

    .ordinal {
      flex: none;
      inline-size: var(--size-indent);
      text-align: end;
      color: var(--muted-foreground);
      font-family: var(--font-mono);
      font-size: var(--text-small);
    }

    .skeleton {
      flex: none;
      inline-size: 60%;
      block-size: var(--space-3);
      border-radius: var(--radius-sm);
      background: var(--muted);
    }
  }
</style>
