<script lang="ts">
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { fraction } from '../../../utils/fraction.js';
  import type { Live } from '../../../utils/live.js';

  interface Props {
    value: number;
    max: number;
    /** The accessible name. */
    label: string;
    /** A point around the ring, 0 to `max`. */
    mark?: number | null;
    /** There is no known end: faint dashes, no fill and no mark. */
    openEnded?: boolean;
    /** Moves the ring, 0 to `max`, without a render. */
    live?: Live<number> | undefined;
  }

  let { value, max, label, mark = null, openEnded = false, live }: Props = $props();

  // Derived, so the subscription is redone only when the source itself changes.
  const source = $derived(live);

  /**
   * How this ring paints a value. The fill moves every time; `aria-valuenow` only as its whole
   * percent changes.
   */
  function painter(ring: HTMLElement) {
    const fill = ring.querySelector<SVGElement>('.fill')!;

    return (next: number) => {
      const share = openEnded ? 0 : fraction(next, max);
      fill.style.setProperty('--progress-ring-fill', String(share));

      const percent = String(Math.round(share * 100));
      if (openEnded) ring.removeAttribute('aria-valuenow');
      else if (ring.getAttribute('aria-valuenow') !== percent) {
        ring.setAttribute('aria-valuenow', percent);
      }
    };
  }

  /** Paints the props, again whenever one of them changes. */
  const show: Attachment<HTMLElement> = (ring) => {
    painter(ring)(value);
  };

  /** Follows `live`, painting `value` first so that nothing of an earlier source stays. */
  const follow: Attachment<HTMLElement> = (ring) => {
    const subscribe = source;
    if (!subscribe) return;
    return untrack(() => {
      const paint = painter(ring);
      paint(value);
      return subscribe(paint);
    });
  };
</script>

<span
  class="ring"
  role="progressbar"
  aria-label={label}
  aria-valuemin="0"
  aria-valuemax="100"
  data-open-ended={openEnded ? '' : undefined}
  {@attach show}
  {@attach follow}
>
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle class="track" cx="8" cy="8" r="6" />
    <!-- A circle starts at three o'clock; the turn starts the fill at twelve. -->
    <circle class="fill" cx="8" cy="8" r="6" pathLength="1" transform="rotate(-90 8 8)" />
    {#if mark !== null && !openEnded}
      <line
        class="mark"
        x1="8"
        y1="0"
        x2="8"
        y2="4.5"
        transform={`rotate(${fraction(mark, max) * 360} 8 8)`}
      />
    {/if}
  </svg>
</span>

<style>
  @layer components {
    .ring {
      display: inline-block;
      flex: none;
      inline-size: var(--size-control-sm);
      block-size: var(--size-control-sm);
    }

    svg {
      inline-size: 100%;
      block-size: 100%;
    }

    circle {
      fill: none;
      stroke-width: 2.5;
    }

    .track {
      stroke: var(--switch-off);
    }

    .fill {
      stroke: var(--foreground);
      stroke-dasharray: var(--progress-ring-fill) 1;
    }

    .ring[data-open-ended] .fill {
      stroke-dasharray: 0.0625;
      opacity: 0.4;
    }

    .mark {
      stroke: var(--foreground);
      stroke-width: 1.5;
    }
  }
</style>
