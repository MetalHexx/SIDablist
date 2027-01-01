<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import { SWATCH_COUNT, SWATCH_HUES, swatchLabel } from '../../../styling/tokens/swatches.js';

  /**
   * Every place of the swatch set in rows of one shade each, to choose one from. Moving with the
   * keys does not choose. As `radio`s it is one tab stop; as `menuitemradio`s it is none, and the
   * menu around it brings focus in through `focus()`.
   */
  interface Props {
    /** The chosen place; null when none is, or when several differ. */
    value: number | null;
    /** The group's accessible name. */
    label: string;
    role?: 'radio' | 'menuitemradio';
    onselect?: (place: number) => void;
    /** Up from the top row or Down from the bottom one. */
    onleave?: (direction: 'up' | 'down') => void;
  }

  let { value, label, role = 'radio', onselect, onleave }: Props = $props();

  const columns = SWATCH_HUES.length;
  const places = Array.from({ length: SWATCH_COUNT }, (_, place) => place);

  /** The place that has focus, while focus is in the grid. */
  let focused = $state<number | null>(null);
  const tabStop = $derived(focused ?? value ?? 0);

  let grid: HTMLElement | undefined;

  const mount: Attachment<HTMLElement> = (node) => {
    grid = node;
    return () => (grid = undefined);
  };

  function focusPlace(place: number) {
    grid?.querySelector<HTMLElement>(`[data-swatch='${place}']`)?.focus();
  }

  /** Focuses the chosen place, else the first. */
  export function focus(): void {
    focusPlace(value ?? 0);
  }

  function onfocusout(event: FocusEvent) {
    if (!grid?.contains(event.relatedTarget as Node | null)) focused = null;
  }

  function onkeydown(event: KeyboardEvent, place: number) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const rowStart = place - (place % columns);
    let next: number;
    switch (event.key) {
      case 'Enter':
      case ' ':
        // The button's own click chooses.
        event.stopPropagation();
        return;
      case 'ArrowRight':
        next = (place + 1) % SWATCH_COUNT;
        break;
      case 'ArrowLeft':
        next = (place - 1 + SWATCH_COUNT) % SWATCH_COUNT;
        break;
      case 'ArrowUp':
        next = place - columns;
        break;
      case 'ArrowDown':
        next = place + columns;
        break;
      case 'Home':
        next = rowStart;
        break;
      case 'End':
        next = rowStart + columns - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (next < 0) onleave?.('up');
    else if (next >= SWATCH_COUNT) onleave?.('down');
    else focusPlace(next);
  }
</script>

<div
  {@attach mount}
  class="swatches"
  role={role === 'radio' ? 'radiogroup' : 'group'}
  aria-label={label}
  style:--swatch-columns={columns}
  {onfocusout}
>
  {#each places as place (place)}
    <button
      class="swatch"
      type="button"
      {role}
      data-swatch={place}
      aria-label={swatchLabel(place)}
      aria-checked={place === value}
      tabindex={role === 'radio' && place === tabStop ? 0 : -1}
      onclick={() => onselect?.(place)}
      onfocus={() => (focused = place)}
      onkeydown={(event) => onkeydown(event, place)}
    ></button>
  {/each}
</div>

<style>
  @layer components {
    .swatches {
      display: grid;
      grid-template-columns: repeat(var(--swatch-columns), var(--size-swatch));
      gap: var(--space-cell);
      inline-size: max-content;
    }

    .swatch {
      display: flex;
      align-items: center;
      justify-content: center;
      inline-size: var(--size-swatch);
      block-size: var(--size-swatch);
      border-radius: var(--radius-sm);
      background: var(--swatch);
    }

    .swatch[aria-checked='true']::after {
      inline-size: var(--size-dot);
      block-size: var(--size-dot);
      border-radius: var(--radius-pill);
      background: var(--swatch-foreground);
      content: '';
    }
  }
</style>
