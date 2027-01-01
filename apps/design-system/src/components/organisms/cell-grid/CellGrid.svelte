<script module lang="ts">
  export interface CellGridColumn {
    id: string;
    /** The column header's accessible name. */
    label: string;
    /** In pixels. */
    width: number;
    /** No cells in the rows: its header is drawn from under the group headers down to the foot. */
    folded?: boolean;
  }

  export interface CellGridGroup {
    id: string;
    /** The group header's accessible name. */
    label: string;
    columns: readonly CellGridColumn[];
    /** In pixels: the room the group keeps when its columns take less, or it has none. */
    minWidth?: number;
  }

  /** A place in the grid: what can be active, pressed or asked for a menu. */
  export type CellGridPlace =
    | { kind: 'cell'; column: string; row: number }
    | { kind: 'column'; column: string }
    | { kind: 'group'; group: string }
    /** A group's foot, or the control in it whose `data-stop` is `stop`. */
    | { kind: 'foot'; group: string; stop?: string }
    /** A row's end; focus goes to its `[data-stop]`. */
    | { kind: 'row'; row: number }
    /** What follows the last group; focus goes to its `[data-stop]`. */
    | { kind: 'tail' };

  /** Where a key asks the app to take `active`. */
  export type CellGridMove =
    'up' | 'down' | 'left' | 'right' | 'home' | 'end' | 'page-up' | 'page-down';
</script>

<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { CELL_ROW_HEIGHT_PX } from '../../../styling/tokens/sizes.js';
  import { virtualWindow } from '../../../utils/virtual-window.js';

  /**
   * A control that a snippet draws takes `tabindex="-1"`, so the grid stays one tab stop, and one
   * that `active` is to reach carries `data-stop`.
   */
  interface Props {
    /** The grid's accessible name. */
    label: string;
    groups: readonly CellGridGroup[];
    rowCount: number;
    /** In pixels: the column of row ends, which stays at the right edge. */
    rowEndWidth?: number;
    /** In pixels: the room after the last group. */
    tailWidth?: number;
    /** Where the keyboard is. The app moves it; the grid focuses it and brings it into view. */
    active: CellGridPlace | null;
    isSelected: (column: string, row: number) => boolean;
    cellLabel?: ((column: string, row: number) => string | undefined) | undefined;
    groupHeader: Snippet<[group: string]>;
    columnHeader: Snippet<[column: string]>;
    cell: Snippet<[column: string, row: number]>;
    groupFooter?: Snippet<[group: string]> | undefined;
    rowEnd?: Snippet<[row: number]> | undefined;
    /** Heads the column of row ends. */
    corner?: Snippet | undefined;
    tail?: Snippet | undefined;
    /** The primary button went down on a place, and not on a control inside it. */
    onpress?: ((place: CellGridPlace, event: PointerEvent) => void) | undefined;
    onmenu?: ((place: CellGridPlace, event: MouseEvent) => void) | undefined;
    /** A key asks to move; `extend` is whether Shift was held. */
    onmove?: ((move: CellGridMove, extend: boolean) => void) | undefined;
    /** How many whole rows fit, so the app can fill the view with empty ones. */
    onfit?: ((rows: number) => void) | undefined;
  }

  let {
    label,
    groups,
    rowCount,
    rowEndWidth = 0,
    tailWidth = 0,
    active,
    isSelected,
    cellLabel,
    groupHeader,
    columnHeader,
    cell,
    groupFooter,
    rowEnd,
    corner,
    tail,
    onpress,
    onmenu,
    onmove,
    onfit,
  }: Props = $props();

  const OVERSCAN = 3;
  const GROUP_GAP_PX = 6;
  const MOVES: Readonly<Record<string, CellGridMove>> = {
    ArrowUp: 'up',
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right',
    Home: 'home',
    End: 'end',
    PageUp: 'page-up',
    PageDown: 'page-down',
  };
  /** Controls that keep the primary button to themselves. */
  const PRESSED = 'button, select, input, [role="separator"], [role="spinbutton"]';
  /** Controls that keep the keys to themselves. */
  const KEYED = 'input, select, [role="spinbutton"]';

  interface DrawnRow {
    /** The row element it is drawn in. */
    key: number;
    index: number;
  }

  let scroller: HTMLElement | undefined;
  let scrollTop = $state(0);
  let scrollLeft = $state(0);
  let viewWidth = $state(0);
  let viewHeight = $state(0);
  let headHeight = $state(0);
  let groupRowHeight = $state(0);
  let measuredFoot = $state(0);
  /** Whether focus is in the grid, which then leaves the Tab sequence. */
  let inside = $state(false);

  /** One list of column tracks for every row, and where each group and column lies on it. */
  const layout = $derived.by(() => {
    const tracks: number[] = [];
    let across = 0;
    let position = 1;
    const track = (px: number) => {
      tracks.push(px);
      across += px;
    };
    const placed = groups.map((group) => {
      const line = tracks.length + 1;
      const start = across;
      const columns = group.columns.map((column) => {
        const at = {
          id: column.id,
          label: column.label,
          folded: column.folded === true,
          width: column.width,
          start: across,
          line: tracks.length + 1,
          position: position++,
        };
        track(column.width);
        return at;
      });
      // The filler that brings the group up to its least width.
      track(Math.max(0, (group.minWidth ?? 0) - (across - start)));
      const at = {
        id: group.id,
        label: group.label,
        columns,
        start,
        width: across - start,
        line,
        span: tracks.length + 1 - line,
        position: columns[0]?.position ?? position++,
        count: Math.max(1, columns.length),
      };
      track(GROUP_GAP_PX);
      return at;
    });
    const tailStart = across;
    const tailLine = tracks.length + 1;
    track(tailWidth);
    const endLine = tracks.length + 1;
    track(rowEndWidth);
    const tailPosition = tail ? position++ : position;
    const endPosition = rowEnd || corner ? position++ : position;
    const columns = placed.flatMap((group) => group.columns);
    return {
      template: tracks.map((px) => `${px}px`).join(' '),
      groups: placed,
      columns,
      open: columns.filter((column) => !column.folded),
      tailStart,
      tailLine,
      tailPosition,
      endLine,
      endPosition,
      columnCount: position - 1,
    };
  });

  const footHeight = $derived(groupFooter ? measuredFoot : 0);
  const measured = $derived(viewHeight > 0 && headHeight > 0 && (!groupFooter || footHeight > 0));
  /** The height the head and the foot leave to the rows. */
  const bodyHeight = $derived(Math.max(0, viewHeight - headHeight - footHeight));
  const poolSize = $derived(Math.ceil(bodyHeight / CELL_ROW_HEIGHT_PX) + 1 + 2 * OVERSCAN);
  const start = $derived(
    virtualWindow({
      scrollTop,
      viewportHeight: bodyHeight,
      rowHeight: CELL_ROW_HEIGHT_PX,
      count: rowCount,
      overscan: OVERSCAN,
    }).start,
  );
  const end = $derived(Math.min(rowCount, start + poolSize));
  /** How far a folded column's header reaches: from under the group headers to the foot. */
  const drop = $derived(Math.max(0, viewHeight - groupRowHeight - footHeight));

  const activeRow = $derived(active?.kind === 'cell' || active?.kind === 'row' ? active.row : -1);
  const activeCell = $derived(active?.kind === 'cell' ? active.column : undefined);
  const activeColumn = $derived(active?.kind === 'column' ? active.column : undefined);
  const activeGroup = $derived(active?.kind === 'group' ? active.group : undefined);
  /** An equal place passed anew is not a change. */
  const activeKey = $derived(JSON.stringify(active, ['kind', 'column', 'group', 'row', 'stop']));

  /** The rows drawn last, by index: one still drawn keeps its element. */
  let lastDrawn = new Map<number, DrawnRow>();

  /**
   * The rows in view, and the active one wherever it is, so that focus stays on a real cell. A row
   * entering takes the element of one that left.
   */
  const rows = $derived.by(() => {
    const indexes = Array.from({ length: Math.max(0, end - start) }, (_, at) => start + at);
    if (activeRow >= 0 && activeRow < start) indexes.unshift(activeRow);
    else if (activeRow >= end && activeRow < rowCount) indexes.push(activeRow);
    const taken = new Set(indexes.map((index) => lastDrawn.get(index)?.key));
    let free = 0;
    const drawn = indexes.map((index) => {
      const row = lastDrawn.get(index);
      if (row) return row;
      while (taken.has(free)) free++;
      return { key: free++, index };
    });
    lastDrawn = new Map(drawn.map((row) => [row.index, row]));
    return drawn;
  });

  /** How much of a folded column's header has passed under the row ends. */
  function cutOf(column: { start: number; width: number }): number {
    if (!rowEnd || viewWidth === 0) return 0;
    return Math.max(0, column.start + column.width - scrollLeft - (viewWidth - rowEndWidth));
  }

  /** The element of a place as it is drawn now, or null. */
  export function elementOf(place: CellGridPlace): HTMLElement | null {
    const find = (selector: string, within: ParentNode | null | undefined = scroller) =>
      within?.querySelector<HTMLElement>(selector) ?? null;
    const named = (kind: 'column' | 'group', id: string) =>
      `[data-grid-${kind}="${CSS.escape(id)}"]`;
    const row = (index: number) => find(`[data-grid-row="${index}"]`);
    switch (place.kind) {
      case 'cell':
        return find(`[data-grid-place="cell"]${named('column', place.column)}`, row(place.row));
      case 'column':
        return find(`[data-grid-place="column"]${named('column', place.column)}`);
      case 'group':
        return find(`[data-grid-place="group"]${named('group', place.group)}`);
      case 'foot': {
        const foot = find(`[data-grid-place="foot"]${named('group', place.group)}`);
        if (place.stop === undefined) return foot;
        return find(`[data-stop="${CSS.escape(place.stop)}"]`, foot);
      }
      case 'row': {
        const rowEndCell = find('[data-grid-place="row"]', row(place.row));
        return find('[data-stop]', rowEndCell) ?? rowEndCell;
      }
      case 'tail': {
        const tailCell = find('[data-grid-place="tail"]');
        return find('[data-stop]', tailCell) ?? tailCell;
      }
    }
  }

  /**
   * Focuses a place. The grid itself keeps focus when the place has no element or cannot take it,
   * so that the next key still arrives.
   */
  function focusPlace(target: HTMLElement | null) {
    target?.focus({ preventScroll: true });
    if (!target || document.activeElement !== target) scroller?.focus({ preventScroll: true });
  }

  /** Gives the grid focus, on the active place when that can take it. */
  export function focus(): void {
    focusPlace(active ? elementOf(active) : null);
  }

  /** Where a place lies across the canvas; a row end is fixed, and so nowhere. */
  function extentOf(place: CellGridPlace): { start: number; width: number } | undefined {
    switch (place.kind) {
      case 'cell':
      case 'column':
        return layout.columns.find((column) => column.id === place.column);
      case 'group':
        return layout.groups.find((group) => group.id === place.group);
      case 'foot': {
        const group = layout.groups.find(({ id }) => id === place.group);
        const foot = elementOf({ kind: 'foot', group: place.group });
        const stop = place.stop === undefined ? null : elementOf(place);
        if (!group || !foot || !stop) return group;
        const box = stop.getBoundingClientRect();
        return {
          start: group.start + box.left - foot.getBoundingClientRect().left,
          width: box.width,
        };
      }
      case 'tail':
        return { start: layout.tailStart, width: tailWidth };
      case 'row':
        return undefined;
    }
  }

  /**
   * The offset nearest `offset` from which `view` pixels show the stretch, or its start when it is
   * longer than that.
   */
  function reach(offset: number, from: number, length: number, view: number): number {
    return Math.max(0, Math.min(from, Math.max(offset, from + length - view)));
  }

  /** The scroll offsets that show a place clear of the fixed parts. */
  function scrollFor(place: CellGridPlace, node: HTMLElement) {
    const across = extentOf(place);
    return {
      top:
        place.kind === 'cell' || place.kind === 'row'
          ? reach(node.scrollTop, place.row * CELL_ROW_HEIGHT_PX, CELL_ROW_HEIGHT_PX, bodyHeight)
          : node.scrollTop,
      left: across
        ? reach(node.scrollLeft, across.start, across.width, node.clientWidth - rowEndWidth)
        : node.scrollLeft,
    };
  }

  /** Where the scroller is to move once the next draw is in. */
  let aimed: { top: number; left: number } | undefined;
  let aimedKey = untrack(() => activeKey);

  /**
   * When `active` changes, works out where to scroll before anything is drawn and sets what the
   * window is computed from, so that one draw has the rows that will be in view.
   */
  function aim() {
    if (activeKey === aimedKey) return;
    aimedKey = activeKey;
    untrack(() => {
      // Unmeasured, every place looks out of view.
      if (!active || !scroller || !measured) return;
      aimed = scrollFor(active, scroller);
      scrollTop = aimed.top;
      scrollLeft = aimed.left;
    });
  }

  /** The element that held focus inside the grid before an update, and the row it was in. */
  let held: { node: Element; row: string | undefined } | undefined;
  let keptKey = untrack(() => activeKey);

  function rowOf(node: Element): string | undefined {
    return node.closest<HTMLElement>('[data-grid-row]')?.dataset['gridRow'];
  }

  /** Notes, before the DOM changes, whether the grid is owed focus afterwards. */
  function noteFocus() {
    void rows;
    void layout;
    void activeKey;
    const node = document.activeElement;
    held = node && scroller?.contains(node) ? { node, row: rowOf(node) } : undefined;
  }

  $effect.pre(aim);
  $effect.pre(noteFocus);

  const mount: Attachment<HTMLElement> = (node) => {
    scroller = node;
    return () => (scroller = undefined);
  };

  /** Moves the scroller only after the draw: before it, a canvas yet to grow would clamp it. */
  const scrollToAimed: Attachment<HTMLElement> = (node) => {
    void activeKey;
    if (!aimed) return;
    node.scrollTop = aimed.top;
    node.scrollLeft = aimed.left;
    aimed = undefined;
  };

  /** Gives back the focus an update dropped, or takes it on to where `active` now is. */
  const keepFocus: Attachment<HTMLElement> = (node) => {
    void rows;
    void layout;
    const key = activeKey;
    untrack(() => {
      const moved = key !== keptKey;
      keptKey = key;
      const before = held;
      held = undefined;
      if (!before) return;
      const focused = document.activeElement;
      // Focus that something outside has taken stays there.
      if (focused && focused !== document.body && !node.contains(focused)) return;
      const target = active ? elementOf(active) : null;
      if (target?.contains(focused)) return;
      // A control the update left where it was, such as a list a click has opened, keeps focus.
      const untouched =
        focused === before.node &&
        focused !== node &&
        !focused.matches('[data-grid-place]') &&
        rowOf(focused) === before.row;
      if (!moved && untouched) return;
      focusPlace(target);
    });
  };

  const fit = $derived(measured ? Math.floor(bodyHeight / CELL_ROW_HEIGHT_PX) : undefined);

  const reportFit: Attachment = () => {
    const count = fit;
    if (count !== undefined) untrack(() => onfit?.(count));
  };

  /** The place an element is in, or null outside every place. */
  function placeAt(target: Element): CellGridPlace | null {
    const node = target.closest<HTMLElement>('[data-grid-place]');
    if (!node) return null;
    const { gridPlace, gridColumn = '', gridGroup = '' } = node.dataset;
    const row = Number(rowOf(node));
    switch (gridPlace) {
      case 'cell':
        return { kind: 'cell', column: gridColumn, row };
      case 'column':
        return { kind: 'column', column: gridColumn };
      case 'group':
        return { kind: 'group', group: gridGroup };
      case 'foot': {
        const control = target.closest<HTMLElement>('[data-stop]');
        const stop = control && node.contains(control) ? control.dataset['stop'] : undefined;
        return { kind: 'foot', group: gridGroup, ...(stop ? { stop } : {}) };
      }
      case 'row':
        return { kind: 'row', row };
      case 'tail':
        return { kind: 'tail' };
      default:
        return null;
    }
  }

  function onpointerdown(event: PointerEvent) {
    const target = event.target as Element;
    if (event.button !== 0 || target.closest(PRESSED)) return;
    const place = placeAt(target);
    if (place) onpress?.(place, event);
  }

  /** A press on a button leaves focus where it is. */
  function onmousedown(event: MouseEvent) {
    if ((event.target as Element).closest('button')) event.preventDefault();
  }

  function oncontextmenu(event: MouseEvent) {
    const place = placeAt(event.target as Element);
    if (!place || !onmenu) return;
    event.preventDefault();
    onmenu(place, event);
  }

  function onkeydown(event: KeyboardEvent) {
    const move = MOVES[event.key];
    if (!move || event.defaultPrevented) return;
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if ((event.target as Element).closest(KEYED)) return;
    event.preventDefault();
    onmove?.(move, event.shiftKey);
  }

  function onfocusin(event: FocusEvent) {
    inside = true;
    // The grid itself is only the way in: focus goes on to the active place.
    if (event.target === scroller && active) elementOf(active)?.focus({ preventScroll: true });
  }

  function onfocusout(event: FocusEvent) {
    if (!scroller?.contains(event.relatedTarget as Node | null)) inside = false;
  }
</script>

<div
  class="scroller"
  role="grid"
  aria-label={label}
  aria-multiselectable="true"
  aria-rowcount={rowCount + (groupFooter ? 3 : 2)}
  aria-colcount={layout.columnCount}
  tabindex={inside ? -1 : 0}
  bind:clientWidth={viewWidth}
  bind:clientHeight={viewHeight}
  {@attach mount}
  {@attach scrollToAimed}
  {@attach keepFocus}
  {@attach reportFit}
  onscroll={(event) => {
    scrollTop = event.currentTarget.scrollTop;
    scrollLeft = event.currentTarget.scrollLeft;
  }}
  {onkeydown}
  {onpointerdown}
  {onmousedown}
  {oncontextmenu}
  {onfocusin}
  {onfocusout}
>
  <div class="canvas" style:--cell-grid-tracks={layout.template}>
    <div class="head" bind:clientHeight={headHeight}>
      <div class="line" role="row" aria-rowindex={1} bind:clientHeight={groupRowHeight}>
        {#each layout.groups as group (group.id)}
          <div
            class="header placed"
            role="columnheader"
            tabindex="-1"
            aria-label={group.label}
            aria-colindex={group.position}
            aria-colspan={group.count}
            data-grid-place="group"
            data-grid-group={group.id}
            data-active={activeGroup === group.id ? '' : undefined}
            style:--cell-grid-line={group.line}
            style:--cell-grid-span={group.span}
          >
            {@render groupHeader(group.id)}
          </div>
        {/each}
        {#if tail}
          <div
            class="header placed"
            role="gridcell"
            tabindex="-1"
            aria-colindex={layout.tailPosition}
            data-grid-place="tail"
            style:--cell-grid-line={layout.tailLine}
          >
            {@render tail()}
          </div>
        {/if}
        {#if corner}
          <div
            class="header placed end"
            role="gridcell"
            aria-colindex={layout.endPosition}
            style:--cell-grid-line={layout.endLine}
          >
            {@render corner()}
          </div>
        {:else if rowEnd}
          <div class="placed end" aria-hidden="true" style:--cell-grid-line={layout.endLine}></div>
        {/if}
      </div>
      <div class="line" role="row" aria-rowindex={2}>
        {#each layout.groups as group (group.id)}
          {#each group.columns as column (column.id)}
            <div
              class="header placed"
              role="columnheader"
              tabindex="-1"
              aria-label={column.label}
              aria-colindex={column.position}
              data-grid-place="column"
              data-grid-column={column.id}
              data-folded={column.folded ? '' : undefined}
              data-active={activeColumn === column.id ? '' : undefined}
              style:--cell-grid-line={column.line}
            >
              {#if column.folded}
                <div
                  class="drop"
                  data-active={activeColumn === column.id ? '' : undefined}
                  style:--cell-grid-drop="{drop}px"
                  style:--cell-grid-cut="{cutOf(column)}px"
                >
                  {@render columnHeader(column.id)}
                </div>
              {:else}
                {@render columnHeader(column.id)}
              {/if}
            </div>
          {:else}
            <!-- The one column an empty group counts as, and what keeps this row from being empty. -->
            <div
              class="header placed"
              role="gridcell"
              aria-colindex={group.position}
              style:--cell-grid-line={group.line}
              style:--cell-grid-span={group.span}
            ></div>
          {/each}
        {/each}
        {#if rowEnd || corner}
          <div class="placed end" aria-hidden="true" style:--cell-grid-line={layout.endLine}></div>
        {/if}
      </div>
    </div>
    <div class="body" style:--cell-grid-body="{rowCount * CELL_ROW_HEIGHT_PX}px">
      {#each rows as row (row.key)}
        <div
          class="line row"
          role="row"
          aria-rowindex={row.index + 3}
          data-grid-row={row.index}
          style:--cell-grid-row="{row.index * CELL_ROW_HEIGHT_PX}px"
        >
          {#each layout.open as column (column.id)}
            <div
              class="cell placed"
              role="gridcell"
              tabindex="-1"
              aria-colindex={column.position}
              aria-selected={isSelected(column.id, row.index)}
              aria-label={cellLabel?.(column.id, row.index)}
              data-grid-place="cell"
              data-grid-column={column.id}
              data-active={row.index === activeRow && column.id === activeCell ? '' : undefined}
              style:--cell-grid-line={column.line}
            >
              {@render cell(column.id, row.index)}
            </div>
          {/each}
          {#if rowEnd}
            <div
              class="row-end placed end"
              role="rowheader"
              tabindex="-1"
              aria-colindex={layout.endPosition}
              data-grid-place="row"
              style:--cell-grid-line={layout.endLine}
            >
              {@render rowEnd(row.index)}
            </div>
          {/if}
        </div>
      {/each}
    </div>
    {#if groupFooter}
      <div class="foot" bind:clientHeight={measuredFoot}>
        <div class="line" role="row" aria-rowindex={rowCount + 3}>
          {#each layout.groups as group (group.id)}
            <div
              class="footer placed"
              role="gridcell"
              tabindex="-1"
              aria-colindex={group.position}
              aria-colspan={group.count}
              data-grid-place="foot"
              data-grid-group={group.id}
              style:--cell-grid-line={group.line}
              style:--cell-grid-span={group.span}
            >
              {@render groupFooter(group.id)}
            </div>
          {/each}
          {#if rowEnd || corner}
            <div
              class="placed end"
              aria-hidden="true"
              style:--cell-grid-line={layout.endLine}
            ></div>
          {/if}
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  /* None is inherited, so that one that moves restyles the element holding it and nothing inside. */
  @property --cell-grid-tracks {
    syntax: '*';
    inherits: false;
  }

  @property --cell-grid-row {
    syntax: '<length>';
    inherits: false;
    initial-value: 0;
  }

  @property --cell-grid-body {
    syntax: '<length>';
    inherits: false;
    initial-value: 0;
  }

  @property --cell-grid-line {
    syntax: '<integer>';
    inherits: false;
    initial-value: 1;
  }

  @property --cell-grid-span {
    syntax: '<integer>';
    inherits: false;
    initial-value: 1;
  }

  @property --cell-grid-drop {
    syntax: '<length>';
    inherits: false;
    initial-value: 0;
  }

  @property --cell-grid-cut {
    syntax: '<length>';
    inherits: false;
    initial-value: 0;
  }

  @layer components {
    .scroller {
      inline-size: 100%;
      block-size: 100%;
      min-inline-size: 0;
      min-block-size: 0;
      overflow: auto;

      /* Recycled rows would otherwise be taken for content that moved, and be scrolled after. */
      overflow-anchor: none;
      background: var(--view);
      color: var(--foreground);
      font-size: var(--text-body);
      outline-offset: calc(-1 * var(--size-ring));
    }

    .canvas {
      display: flex;
      flex-direction: column;
      inline-size: max-content;
      min-block-size: 100%;
      grid-template-columns: var(--cell-grid-tracks);
    }

    .head,
    .body,
    .foot,
    .line {
      grid-template-columns: inherit;
    }

    .line {
      display: grid;
    }

    .head,
    .foot {
      position: sticky;
      z-index: 2;
      flex: none;
      background: var(--card);
      color: var(--card-foreground);
    }

    .head {
      inset-block-start: 0;
    }

    .foot {
      inset-block-end: 0;
      margin-block-start: auto;
    }

    .head > .line,
    .foot > .line {
      min-block-size: var(--size-control);
    }

    .body {
      position: relative;
      flex: none;
      block-size: var(--cell-grid-body);
    }

    .row {
      position: absolute;
      inset-inline: 0;
      inset-block-start: var(--cell-grid-row);
      block-size: var(--size-cell-row);

      /* Not `style`, which doubles the style work. */
      contain: layout;
    }

    .placed {
      grid-column: var(--cell-grid-line) / span var(--cell-grid-span);
      grid-row: 1;
      min-inline-size: 0;
    }

    .header,
    .footer {
      position: relative;
      display: flex;
      align-items: center;
      gap: var(--space-2);
      padding-inline: var(--space-3);
      outline-offset: calc(-1 * var(--size-ring));
    }

    .header {
      border-block-end: var(--size-line) solid var(--border);
      font-weight: var(--weight-medium);
    }

    .footer {
      padding-block: var(--space-0);
      border-block-start: var(--size-line) solid var(--border);
    }

    .drop {
      position: absolute;
      inset-block-start: 0;
      inset-inline: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      block-size: var(--cell-grid-drop);
      overflow: clip;
      clip-path: inset(0 var(--cell-grid-cut) 0 0);
      background: var(--card);
      border-inline: var(--size-line) solid var(--border);
    }

    .cell {
      position: relative;
      isolation: isolate;
      display: grid;
      grid-template: minmax(0, 1fr) / minmax(0, 1fr);
      min-block-size: 0;
      padding: var(--space-cell) var(--space-cell) 0;
      border-inline-end: var(--size-line) solid var(--border);
      outline-offset: calc(-1 * var(--size-ring));
    }

    /* The empty face is drawn below what the snippet draws, and the ring above it. */
    .cell::before,
    .cell::after {
      content: '';
      position: absolute;
      inset: var(--space-cell) var(--space-cell) 0;
      border-radius: var(--radius-sm);
      pointer-events: none;
    }

    .cell::before {
      z-index: -1;
      background: var(--field);
    }

    .cell::after {
      z-index: 1;
    }

    .header[data-active]:not([data-folded])::after,
    .drop[data-active]::after {
      content: '';
      position: absolute;
      z-index: 1;
      inset: 0;
      border-radius: var(--radius-sm);
      pointer-events: none;
    }

    .cell[aria-selected='true']::after,
    .header[data-active]:not([data-folded])::after,
    .drop[data-active]::after {
      border: var(--size-accent-line) solid var(--ring);
      box-shadow: inset 0 0 0 var(--size-line) var(--background);
    }

    .scroller:focus-within .cell[aria-selected='true']::after,
    .scroller:focus-within .header[data-active]:not([data-folded])::after,
    .scroller:focus-within .drop[data-active]::after {
      border-color: var(--foreground);
    }

    .scroller .cell[aria-selected='true']:not([data-active])::after {
      border-color: var(--muted-foreground);
    }

    /* The ring already shows where focus is. */
    .cell[aria-selected='true']:focus-visible,
    .header[data-active]:focus-visible {
      outline: none;
    }

    .end {
      position: sticky;
      inset-inline-end: 0;
      z-index: 1;
      background: var(--card);
      border-inline-start: var(--size-line) solid var(--border);
    }

    .row-end {
      display: flex;
      align-items: center;
      justify-content: center;
      padding-block-start: var(--space-cell);
      background: var(--view);
      color: var(--foreground);
      outline-offset: calc(-1 * var(--size-ring));
    }
  }
</style>
