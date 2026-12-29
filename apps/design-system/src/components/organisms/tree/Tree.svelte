<script module lang="ts">
  import type { IconName } from '../../atoms/icon/Icon.svelte';

  /**
   * One visible row of the tree, in display order. The app owns which nodes are expanded and which
   * children are loaded; it hands the Tree only what is on screen.
   */
  export type TreeRow =
    | {
        kind: 'item';
        id: string;
        /** The parent item's id, or null for a root. Left arrow moves to it. */
        parentId: string | null;
        /** Nesting depth, zero for a root. Indents the row; `aria-level` is this plus one. */
        level: number;
        label: string;
        icon?: IconName;
        /** Preformatted, e.g. '61,722'. Drawn right-aligned; part of the item's accessible name. */
        count?: string;
        /** Drawn as a small pill before the count; part of the item's accessible name. */
        tag?: string;
        muted?: boolean;
        expandable: boolean;
        expanded: boolean;
      }
    | {
        kind: 'separator';
        id: string;
        /** A heading over the rows that follow, drawn before the rule; describes their top-level items. */
        label?: string;
      };
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import { TREE_ROW_HEIGHT_PX } from '../../../styling/tokens/sizes.js';
  import { virtualWindow } from '../../../utils/virtual-window.js';
  import Icon from '../../atoms/icon/Icon.svelte';
  import SectionHeading from '../../atoms/section-heading/SectionHeading.svelte';

  interface Props {
    rows: readonly TreeRow[];
    /** The tree's accessible name. */
    label: string;
    /** The id of the selected item, or null. */
    selected?: string | null;
    onselect?: ((id: string) => void) | undefined;
    /** Asks the app to open or close an expandable item. */
    onexpand?: ((id: string, expanded: boolean) => void) | undefined;
  }

  let { rows, label, selected = $bindable(null), onselect, onexpand }: Props = $props();

  const OVERSCAN = 6;

  let viewport = $state<HTMLElement>();
  let scrollTop = $state(0);
  let viewportHeight = $state(0);
  let activeId = $state<string | null>(null);

  const indexById = $derived(new Map(rows.map((row, index) => [row.id, index])));

  /** Each item's place among its siblings, counted across separators. */
  const siblings = $derived.by(() => {
    const sizes: Record<string, number> = {};
    const positions: Record<string, number> = {};
    for (const row of rows) {
      if (row.kind !== 'item') continue;
      const group = `${row.parentId === null ? 'root' : 'item'}:${row.parentId ?? ''}`;
      sizes[group] = (sizes[group] ?? 0) + 1;
      positions[row.id] = sizes[group];
    }
    return { sizes, positions };
  });

  const uid = $props.id();

  /**
   * The headings, and the id of the one each top-level item stands under. A heading cannot be in a
   * tree's accessibility tree, so each is repeated outside it, hidden, and the items under it take it
   * as their description. The copy stays when its row has scrolled out of the window.
   */
  const headings = $derived.by(() => {
    const labels: string[] = [];
    const over: Record<string, string> = {};
    let current: string | undefined;
    for (const row of rows) {
      if (row.kind === 'separator') {
        current = row.label ? `${uid}-heading-${labels.push(row.label) - 1}` : undefined;
      } else if (current && row.level === 0) over[row.id] = current;
    }
    return { labels, over };
  });

  function setSize(row: TreeRow & { kind: 'item' }): number {
    return siblings.sizes[`${row.parentId === null ? 'root' : 'item'}:${row.parentId ?? ''}`];
  }

  function itemIndex(id: string | null): number {
    const index = id === null ? undefined : indexById.get(id);
    return index !== undefined && rows[index].kind === 'item' ? index : -1;
  }

  const tabStopIndex = $derived.by(() => {
    for (const id of [activeId, selected]) {
      const index = itemIndex(id);
      if (index >= 0) return index;
    }
    return rows.findIndex((row) => row.kind === 'item');
  });

  const win = $derived(
    virtualWindow({
      scrollTop,
      viewportHeight,
      rowHeight: TREE_ROW_HEIGHT_PX,
      count: rows.length,
      overscan: OVERSCAN,
    }),
  );

  /** The windowed rows, plus the tab stop when it has scrolled out so keyboard focus is never lost. */
  const visible = $derived.by(() => {
    const entries: { row: TreeRow; index: number; pinned: boolean }[] = [];
    const pin = tabStopIndex;
    if (pin >= 0 && pin < win.start) entries.push({ row: rows[pin], index: pin, pinned: true });
    for (let index = win.start; index < win.end; index++) {
      entries.push({ row: rows[index], index, pinned: false });
    }
    if (pin >= win.end) entries.push({ row: rows[pin], index: pin, pinned: true });
    return entries;
  });

  function mount(node: HTMLElement) {
    viewport = node;
    viewportHeight = node.clientHeight;
    const observer = new ResizeObserver(() => (viewportHeight = node.clientHeight));
    observer.observe(node);
    return () => {
      observer.disconnect();
      viewport = undefined;
    };
  }

  function select(id: string) {
    selected = id;
    onselect?.(id);
  }

  function reveal(index: number) {
    if (!viewport) return;
    const top = index * TREE_ROW_HEIGHT_PX;
    const bottom = top + TREE_ROW_HEIGHT_PX;
    if (top < viewport.scrollTop) viewport.scrollTop = top;
    else if (bottom > viewport.scrollTop + viewport.clientHeight) {
      viewport.scrollTop = bottom - viewport.clientHeight;
    }
    scrollTop = viewport.scrollTop;
  }

  /** Moves focus to an item, scrolling it in, and selects it: selection follows focus. */
  async function moveTo(index: number) {
    const row = rows[index];
    if (row?.kind !== 'item') return;
    activeId = row.id;
    reveal(index);
    select(row.id);
    await tick();
    viewport?.querySelector<HTMLElement>(`[data-id="${CSS.escape(row.id)}"]`)?.focus({
      preventScroll: true,
    });
  }

  function nextItem(from: number, direction: 1 | -1): number {
    for (let index = from + direction; index >= 0 && index < rows.length; index += direction) {
      if (rows[index].kind === 'item') return index;
    }
    return -1;
  }

  function matchingItem(from: number, char: string): number {
    const prefix = char.toLowerCase();
    for (let step = 1; step < rows.length; step++) {
      const index = (from + step) % rows.length;
      const row = rows[index];
      if (row.kind === 'item' && row.label.toLowerCase().startsWith(prefix)) return index;
    }
    return -1;
  }

  function onkeydown(event: KeyboardEvent, index: number) {
    const row = rows[index];
    if (row.kind !== 'item' || event.target !== event.currentTarget) return;
    let target = -1;
    switch (event.key) {
      case 'ArrowDown':
        target = nextItem(index, 1);
        break;
      case 'ArrowUp':
        target = nextItem(index, -1);
        break;
      case 'Home':
        target = nextItem(-1, 1);
        break;
      case 'End':
        target = nextItem(rows.length, -1);
        break;
      case 'ArrowRight': {
        if (!row.expandable) break;
        if (!row.expanded) onexpand?.(row.id, true);
        else {
          const child = rows[index + 1];
          if (child?.kind === 'item' && child.parentId === row.id) target = index + 1;
        }
        break;
      }
      case 'ArrowLeft': {
        if (row.expandable && row.expanded) onexpand?.(row.id, false);
        else target = itemIndex(row.parentId);
        break;
      }
      case 'Enter':
      case ' ':
        select(row.id);
        break;
      default:
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
        target = matchingItem(index, event.key);
    }
    event.preventDefault();
    if (target >= 0) void moveTo(target);
  }

  function onclick(event: MouseEvent, index: number) {
    const row = rows[index];
    if (row.kind !== 'item') return;
    const onChevron = event.target instanceof Element && event.target.closest('[data-chevron]');
    if (onChevron && row.expandable) onexpand?.(row.id, !row.expanded);
    else select(row.id);
  }

  function accessibleName(row: TreeRow & { kind: 'item' }): string {
    return [row.label, row.tag, row.count].filter(Boolean).join(', ');
  }
</script>

<div
  class="tree"
  role="tree"
  aria-label={label}
  {@attach mount}
  onscroll={(event) => (scrollTop = event.currentTarget.scrollTop)}
>
  <div class="canvas" style:--tree-total="{win.totalHeight}px">
    <div class="window" style:--tree-offset="{win.offsetTop}px">
      {#each visible as { row, index, pinned } (row.id)}
        {#if row.kind === 'separator'}
          <!-- A separator must stay out of the accessibility tree: role="separator" is not allowed in a tree. -->
          <!-- svelte-ignore a11y_role_supports_aria_props -->
          <div class="separator" role="none" aria-hidden="true">
            {#if row.label}<SectionHeading>{row.label}</SectionHeading>{/if}
          </div>
        {:else}
          <div
            class="item"
            role="treeitem"
            tabindex={index === tabStopIndex ? 0 : -1}
            aria-level={row.level + 1}
            aria-setsize={setSize(row)}
            aria-posinset={siblings.positions[row.id]}
            aria-expanded={row.expandable ? row.expanded : undefined}
            aria-selected={selected === row.id}
            aria-label={accessibleName(row)}
            aria-describedby={headings.over[row.id]}
            data-id={row.id}
            data-muted={row.muted ? '' : undefined}
            data-pinned={pinned ? '' : undefined}
            style:--tree-level={row.level}
            style:--tree-index={pinned ? index : undefined}
            onclick={(event) => onclick(event, index)}
            onkeydown={(event) => onkeydown(event, index)}
            onfocusin={() => (activeId = row.id)}
          >
            <span class="chevron" data-chevron aria-hidden="true">
              {#if row.expandable}
                <Icon name={row.expanded ? 'chevron-down' : 'chevron-right'} />
              {/if}
            </span>
            {#if row.icon}
              <span class="glyph" aria-hidden="true"><Icon name={row.icon} /></span>
            {/if}
            <span class="label">{row.label}</span>
            {#if row.tag}<span class="tag">{row.tag}</span>{/if}
            {#if row.count}<span class="count">{row.count}</span>{/if}
          </div>
        {/if}
      {/each}
    </div>
  </div>
</div>
{#each headings.labels as heading, at (at)}
  <span id="{uid}-heading-{at}" hidden>{heading}</span>
{/each}

<style>
  @layer components {
    .tree {
      position: relative;
      min-block-size: 0;
      block-size: 100%;
      overflow: hidden auto;
    }

    .canvas {
      position: relative;
      block-size: var(--tree-total);
    }

    .window {
      position: absolute;
      inset-inline: 0;
      inset-block-start: var(--tree-offset);
    }

    .item {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      block-size: var(--size-tree-row);
      margin-inline: var(--space-1);
      padding-inline: calc(var(--tree-level) * var(--size-indent) + var(--space-3)) var(--space-5);
      border-radius: var(--radius-sm);
      color: var(--foreground);
      font-size: var(--text-body);
      cursor: default;
      outline-offset: calc(-1 * var(--size-ring));

      --icon-size: var(--size-icon-sm);
    }

    .item[data-pinned] {
      position: absolute;
      inset-inline: 0;
      inset-block-start: calc(var(--tree-index) * var(--size-tree-row) - var(--tree-offset));
    }

    .item:hover {
      background: var(--accent);
    }

    .item[aria-selected='true'] {
      background: var(--selection);
    }

    .chevron {
      display: inline-flex;
      flex: none;
      align-items: center;
      justify-content: center;
      inline-size: var(--size-chevron);
      color: var(--muted-foreground);
    }

    .glyph {
      display: inline-flex;
      flex: none;
      color: var(--muted-foreground);
    }

    .label {
      flex: 1;
      min-inline-size: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .item[data-muted] .label {
      color: var(--muted-foreground);
    }

    .tag {
      flex: none;
      padding-inline: var(--space-2);
      border: var(--size-line) solid var(--border);
      border-radius: var(--radius-pill);
      color: var(--muted-foreground);
      font-size: var(--text-caption);
    }

    .count {
      flex: none;
      margin-inline-start: auto;
      color: var(--muted-foreground);
      font-size: var(--text-small);
      font-variant-numeric: tabular-nums;
    }

    .item[aria-selected='true'] .label,
    .item[aria-selected='true'] .tag,
    .item[aria-selected='true'] .count,
    .item[aria-selected='true'] .glyph,
    .item[aria-selected='true'] .chevron {
      color: var(--foreground);
    }

    .separator {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      block-size: var(--size-tree-row);
      padding-inline: var(--space-5);
      overflow: hidden;
      white-space: nowrap;
    }

    .separator::after {
      content: '';
      flex: 1;
      border-block-start: var(--size-line) solid var(--border);
    }
  }
</style>
