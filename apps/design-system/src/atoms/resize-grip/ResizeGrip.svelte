<script lang="ts">
  interface Props {
    /** `vertical` is a vertical bar dragged sideways; `horizontal` a horizontal bar dragged up and down. */
    orientation: 'vertical' | 'horizontal';
    value: number;
    min: number;
    max: number;
    label: string;
    /** Called with the next value, growing toward the right or the bottom; `final` is true when the drag or key press is done. */
    onresize?: (next: number, final: boolean) => void;
  }

  const KEY_STEP = 10;

  let { orientation, value, min, max, label, onresize }: Props = $props();

  let dragging = $state(false);
  let origin = 0;
  let originValue = 0;
  let latest = 0;

  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const axis = (event: PointerEvent) =>
    orientation === 'vertical' ? event.clientX : event.clientY;

  function onpointerdown(event: PointerEvent) {
    if (event.button !== 0) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    dragging = true;
    origin = axis(event);
    originValue = value;
    latest = value;
  }

  function onpointermove(event: PointerEvent) {
    if (!dragging) return;
    latest = clamp(originValue + axis(event) - origin);
    onresize?.(latest, false);
  }

  function onpointerup() {
    if (!dragging) return;
    dragging = false;
    onresize?.(latest, true);
  }

  function onkeydown(event: KeyboardEvent) {
    const [decrease, increase] =
      orientation === 'vertical' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    let next: number;
    if (event.key === decrease) next = clamp(value - KEY_STEP);
    else if (event.key === increase) next = clamp(value + KEY_STEP);
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    else return;
    event.preventDefault();
    onresize?.(next, true);
  }
</script>

<!-- A focusable separator is a widget in ARIA 1.2 (the window splitter pattern); Svelte's checks still file it as static. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="grip"
  role="separator"
  tabindex="0"
  data-orientation={orientation}
  data-dragging={dragging ? '' : undefined}
  aria-orientation={orientation}
  aria-label={label}
  aria-valuenow={value}
  aria-valuemin={min}
  aria-valuemax={max}
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  onpointercancel={onpointerup}
  {onkeydown}
></div>

<style>
  @layer components {
    .grip {
      position: relative;
      flex: none;
      touch-action: none;
    }

    .grip[data-orientation='vertical'] {
      inline-size: var(--size-grip);
      block-size: 100%;
      cursor: col-resize;
    }

    .grip[data-orientation='horizontal'] {
      inline-size: 100%;
      block-size: var(--size-grip);
      cursor: row-resize;
    }

    .grip::after {
      content: '';
      position: absolute;
      background: transparent;
      transition: background-color var(--motion-fast);
    }

    .grip[data-orientation='vertical']::after {
      inset-block: 0;
      inset-inline-start: calc(50% - var(--size-line));
      inline-size: var(--size-accent-line);
    }

    .grip[data-orientation='horizontal']::after {
      inset-inline: 0;
      inset-block-start: calc(50% - var(--size-line));
      block-size: var(--size-accent-line);
    }

    .grip:hover::after,
    .grip[data-dragging]::after {
      background: var(--ring);
    }
  }
</style>
