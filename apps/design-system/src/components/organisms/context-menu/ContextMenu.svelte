<script module lang="ts">
  export type MenuEntry =
    | { kind: 'item'; id: string; label: string; shortcut?: string; disabled?: boolean }
    | { kind: 'separator' }
    | { kind: 'swatches'; id: string; label: string; value: number | null };
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import ColorSwatches from '../../molecules/color-swatches/ColorSwatches.svelte';

  /**
   * A menu at the pointer or under an element, open for as long as it is mounted: mount it in an
   * `{#if}` and unmount it on `onclose`. When it goes, focus returns to what had it before, unless
   * something outside the menu has taken it meanwhile.
   */
  interface Props {
    /** The menu's accessible name. */
    label: string;
    entries: readonly MenuEntry[];
    /** The pointer in window coordinates, or the element a key opened the menu on. */
    at: { readonly x: number; readonly y: number } | HTMLElement;
    /** Called after `onclose`; `place` comes with a swatches entry. */
    onselect: (id: string, place?: number) => void;
    onclose: () => void;
  }

  let { label, entries, at, onselect, onclose }: Props = $props();

  let menu: HTMLElement | undefined;
  const grids = $state<Record<string, ReturnType<typeof ColorSwatches>>>({});

  /** Puts the menu at the point, or under the element's start, and keeps it inside the window. */
  function position(node: HTMLElement, point: Props['at']) {
    const margin = parseFloat(getComputedStyle(node).getPropertyValue('--space-1'));
    const view = node.ownerDocument.documentElement;
    let x: number;
    let y: number;
    if (point instanceof HTMLElement) {
      const box = point.getBoundingClientRect();
      x = box.left;
      y = box.bottom;
    } else {
      ({ x, y } = point);
    }
    const left = Math.max(margin, Math.min(x, view.clientWidth - node.offsetWidth - margin));
    const top = Math.max(margin, Math.min(y, view.clientHeight - node.offsetHeight - margin));
    node.style.setProperty('--menu-x', `${left}px`);
    node.style.setProperty('--menu-y', `${top}px`);
  }

  // Runs again when `at` changes, so a caller may move an open menu.
  const open: Attachment<HTMLElement> = (node) => {
    const point = at;
    const previous = node.ownerDocument.activeElement;
    menu = node;
    untrack(() => {
      if (!node.matches(':popover-open')) node.showPopover();
      position(node, point);
      const first =
        point instanceof HTMLElement
          ? node.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
          : null;
      (first ?? node).focus();
    });
    return () => {
      const active = node.ownerDocument.activeElement;
      const taken = active !== null && active !== node.ownerDocument.body && !node.contains(active);
      if (!taken && previous instanceof HTMLElement) previous.focus();
    };
  };

  function ontoggle(event: ToggleEvent & { currentTarget: HTMLElement }) {
    const node = event.currentTarget;
    // The event is queued: by now the menu may be gone, or shown again somewhere else.
    if (event.newState === 'closed' && node.isConnected && !node.matches(':popover-open')) {
      onclose();
    }
  }

  /** What Up and Down walk through: the enabled items and the swatch grids. */
  function stops(): HTMLElement[] {
    return Array.from(menu?.querySelectorAll<HTMLElement>('[data-stop]:not(:disabled)') ?? []);
  }

  function focusStop(stop: HTMLElement | undefined) {
    const grid = stop?.dataset.grid;
    if (grid === undefined) stop?.focus();
    else grids[grid]?.focus();
  }

  function leave(id: string, direction: 'up' | 'down') {
    const all = stops();
    const from = all.findIndex((stop) => stop.dataset.grid === id);
    focusStop(all[(from + (direction === 'up' ? -1 : 1) + all.length) % all.length]);
  }

  function nextStartingWith(all: HTMLElement[], from: number, letter: string) {
    const prefix = letter.toLowerCase();
    // A swatch grid has no text, so no letter finds it.
    return [...all.slice(from + 1), ...all.slice(0, from + 1)].find((stop) =>
      stop.textContent?.toLowerCase().startsWith(prefix),
    );
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const all = stops();
    const items = all.filter((stop) => stop.dataset.grid === undefined);
    const current = all.findIndex((stop) => stop.contains(event.target as Node));
    switch (event.key) {
      case 'ArrowDown':
        focusStop(all[(current + 1) % all.length]);
        break;
      case 'ArrowUp':
        focusStop(all.at(current <= 0 ? -1 : current - 1));
        break;
      case 'Home':
        items[0]?.focus();
        break;
      case 'End':
        items.at(-1)?.focus();
        break;
      case 'Escape':
      case 'Tab':
        onclose();
        break;
      case 'Enter':
      case ' ':
        event.stopPropagation();
        // On an item, the button's own click chooses.
        if (event.target === event.currentTarget) event.preventDefault();
        return;
      default:
        if (event.key.length !== 1) return;
        nextStartingWith(all, current, event.key)?.focus();
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function oncontextmenu(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
  }

  function choose(id: string, place?: number) {
    onclose();
    if (place === undefined) onselect(id);
    else onselect(id, place);
  }
</script>

<div
  {@attach open}
  class="menu"
  role="menu"
  aria-label={label}
  tabindex="-1"
  popover="auto"
  {ontoggle}
  {onkeydown}
  {oncontextmenu}
>
  {#each entries as entry, index (entry.kind === 'separator' ? index : entry.id)}
    {#if entry.kind === 'item'}
      <button
        class="item"
        type="button"
        role="menuitem"
        tabindex="-1"
        disabled={entry.disabled}
        data-stop
        onclick={() => choose(entry.id)}
        onpointermove={(event) => event.currentTarget.focus()}
      >
        <span>{entry.label}</span>
        {#if entry.shortcut}
          <span class="shortcut" aria-hidden="true">{entry.shortcut}</span>
        {/if}
      </button>
    {:else if entry.kind === 'separator'}
      <div class="separator" role="separator"></div>
    {:else}
      <div class="grid" data-stop data-grid={entry.id}>
        <ColorSwatches
          bind:this={grids[entry.id]}
          role="menuitemradio"
          label={entry.label}
          value={entry.value}
          onselect={(place) => choose(entry.id, place)}
          onleave={(direction) => leave(entry.id, direction)}
        />
      </div>
    {/if}
  {/each}
</div>

<style>
  @layer components {
    .menu {
      inset: var(--menu-y, 0) auto auto var(--menu-x, 0);
      inline-size: max-content;
      min-inline-size: calc(7 * var(--size-control));
      max-block-size: calc(100% - 2 * var(--space-1));
      margin: 0;
      padding: var(--space-1);
      overflow: auto;
      border: var(--size-line) solid var(--border);
      border-radius: var(--radius-lg);
      background: var(--popover);
      color: var(--popover-foreground);
      box-shadow: var(--shadow-lg);
    }

    .menu:popover-open {
      display: flex;
      flex-direction: column;
    }

    /* Focused only so that it hears the keys; there is nothing on it to ring. */
    .menu:focus-visible {
      outline: none;
    }

    .item {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-7);
      block-size: var(--size-control);
      padding-inline: var(--space-3);
      border-radius: var(--radius-md);
      font-size: var(--text-control);
      white-space: nowrap;
    }

    .item:focus {
      background: var(--accent);
      color: var(--accent-foreground);
    }

    .item:focus-visible {
      outline-offset: calc(-1 * var(--size-ring));
    }

    .item:disabled {
      opacity: 0.5;
    }

    .shortcut {
      color: var(--muted-foreground);
    }

    .separator {
      flex: none;
      block-size: var(--size-line);
      margin-block: var(--space-1);
      background: var(--border);
    }

    .grid {
      flex: none;
      padding: var(--space-2) var(--space-3);
    }
  }
</style>
