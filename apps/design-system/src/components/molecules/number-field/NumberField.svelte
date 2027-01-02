<script lang="ts">
  import { flushSync, onDestroy } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { trackPointer } from '../../../utils/track-pointer.js';

  interface Props {
    value: number;
    min: number;
    max: number;
    /** The accessible name. */
    label: string;
    /** What an arrow key adds or takes; a pixel of drag is half of it. */
    step?: number;
    /** With Shift, for the arrows and for a pixel of drag. */
    fineStep?: number;
    /** What is reported is rounded to this many places and held inside `min` and `max`. */
    decimals?: number;
    unit?: string;
    disabled?: boolean;
    /** Each new value of a drag, then once with `final` true; keys and typing report `final` only. */
    onchange?: (value: number, final: boolean) => void;
    /** Any `data-*` attribute is set on the resting field. */
    [attribute: `data-${string}`]: unknown;
  }

  let {
    value,
    min,
    max,
    label,
    step = 1,
    fineStep = 0.1,
    decimals = 1,
    unit,
    disabled = false,
    onchange,
    ...data
  }: Props = $props();

  /** How long a value given to `onchange` is shown while `value` has yet to reach it. */
  const HOLD_MS = 500;
  const PAGE_STEPS = 10;

  let editing = $state(false);
  /** The running value of a drag. */
  let dragged = $state.raw<number>();
  /** The last value given to `onchange` that `value` has yet to reach. */
  let sent = $state.raw<number>();

  const shown = $derived(dragged ?? sent ?? value);
  const format = (n: number) => n.toFixed(decimals);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const settle = (n: number) => clamp(Number(format(n)));

  let resting: HTMLElement | undefined;
  let entry: HTMLInputElement | undefined;
  let entryText = '';
  let selectEntry = true;
  let hold: ReturnType<typeof setTimeout> | undefined;
  let stopDrag: (() => void) | undefined;

  function report(next: number, final: boolean) {
    sent = next;
    clearTimeout(hold);
    hold = setTimeout(() => (sent = undefined), HOLD_MS);
    onchange?.(next, final);
  }

  function followValue() {
    if (value === sent) sent = undefined;
  }
  $effect(followValue);

  const mountResting: Attachment<HTMLElement> = (node) => {
    resting = node;
    return () => (resting = undefined);
  };

  const mountEntry: Attachment<HTMLInputElement> = (node) => {
    entry = node;
    node.value = entryText;
    node.focus();
    // Selected, the next character replaces the text; after a typed digit it has to follow it.
    if (selectEntry) node.select();
    else node.setSelectionRange(node.value.length, node.value.length);
    return () => (entry = undefined);
  };

  /** Focuses the field. */
  export function focus(): void {
    (entry ?? resting)?.focus();
  }

  /** Turns the field into a text input, holding the digit that started it or else the value. */
  function open(digit?: string) {
    entryText = digit ?? format(shown);
    selectEntry = digit === undefined;
    editing = true;
    // The input takes focus now, so that the next keystroke lands in it.
    flushSync();
  }

  function close(keep: boolean) {
    if (!editing || !entry) return;
    const text = entry.value.trim().replace(',', '.');
    editing = false;
    const typed = Number(text);
    if (!keep || text === '' || !Number.isFinite(typed)) return;
    const next = settle(typed);
    if (format(next) !== format(shown)) report(next, true);
  }

  function onentrykeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close(event.key === 'Enter');
    flushSync();
    resting?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    if (disabled || dragged !== undefined) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const by = event.shiftKey ? fineStep : step;
    let next: number;
    switch (event.key) {
      case 'ArrowUp':
        next = shown + by;
        break;
      case 'ArrowDown':
        next = shown - by;
        break;
      case 'PageUp':
        next = shown + by * PAGE_STEPS;
        break;
      case 'PageDown':
        next = shown - by * PAGE_STEPS;
        break;
      case 'Home':
        next = min;
        break;
      case 'End':
        next = max;
        break;
      case 'Enter':
        event.preventDefault();
        open();
        return;
      default:
        if (!/^\d$/.test(event.key)) return;
        event.preventDefault();
        open(event.key);
        return;
    }
    event.preventDefault();
    next = settle(next);
    if (next !== shown) report(next, true);
  }

  function finishDrag(next: number) {
    dragged = undefined;
    report(next, true);
  }

  function onpointerdown(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (disabled || event.button !== 0) return;
    const before = shown;
    let total = before;
    let y = event.clientY;
    stopDrag = trackPointer(event, {
      capture: event.currentTarget,
      onclick: () => open(),
      onstart: () => {
        dragged = before;
      },
      // Added up frame by frame, because Shift may change the scale in the middle of the drag.
      onframe: (point) => {
        total = clamp(total + (y - point.y) * (point.shiftKey ? fineStep : step / 2));
        y = point.y;
        const next = settle(total);
        if (next === dragged) return;
        dragged = next;
        report(next, false);
      },
      ondrop: () => finishDrag(dragged ?? before),
      oncancel: () => {
        if (dragged !== undefined) finishDrag(before);
      },
    });
  }

  onDestroy(() => {
    stopDrag?.();
    clearTimeout(hold);
  });
</script>

<div class="number">
  <!-- Unseen copies of both limits, in the field's own cell, give it the width of the wider. -->
  {#each [min, max] as limit, index (index)}
    <span class="box sizer" aria-hidden="true">
      <span>{format(limit)}</span>
      {#if unit}<span class="unit">{unit}</span>{/if}
    </span>
  {/each}
  <!-- Not an input at rest: whatever ignores shortcuts while text is typed must not count it. -->
  <div
    {...data}
    {@attach mountResting}
    class="box resting"
    role="spinbutton"
    tabindex={disabled ? undefined : 0}
    aria-label={label}
    aria-valuenow={shown}
    aria-valuemin={min}
    aria-valuemax={max}
    aria-valuetext={unit ? `${format(shown)} ${unit}` : format(shown)}
    aria-disabled={disabled ? 'true' : undefined}
    hidden={editing}
    {onkeydown}
    {onpointerdown}
  >
    <span>{format(shown)}</span>
    {#if unit}<span class="unit">{unit}</span>{/if}
  </div>
  {#if editing}
    <input
      {@attach mountEntry}
      class="box entry"
      type="text"
      inputmode="decimal"
      aria-label={label}
      onkeydown={onentrykeydown}
      onblur={() => close(true)}
    />
  {/if}
</div>

<style>
  @layer components {
    .number {
      display: inline-grid;
    }

    .box {
      grid-area: 1 / 1;
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: var(--space-1);
      block-size: var(--size-control);
      padding-inline: var(--space-3);
      background: var(--field);
      color: var(--foreground);
      border: var(--size-line) solid var(--input);
      border-radius: var(--radius-md);
      box-shadow: var(--shadow-xs);
      font-size: var(--text-label);
      font-weight: var(--weight-strong);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      transition:
        border-color var(--motion-fast),
        box-shadow var(--motion-fast);
    }

    .box:focus-visible {
      border-color: var(--ring);
    }

    .sizer {
      visibility: hidden;
    }

    .resting {
      cursor: ns-resize;
      touch-action: none;
    }

    .resting[aria-disabled='true'] {
      opacity: 0.5;
      cursor: default;
    }

    /* An input's own width must not widen the cell: it takes what the limits give. */
    .entry {
      inline-size: 0;
      min-inline-size: 100%;
      text-align: end;
    }

    .unit {
      color: var(--muted-foreground);
      font-size: var(--text-caption);
      font-weight: var(--weight-regular);
    }
  }
</style>
