<script lang="ts">
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { fraction } from '../../../utils/fraction.js';
  import type { Live } from '../../../utils/live.js';

  interface Props {
    /** Null while the work is under way and the amount done is unknown. */
    value: number | null;
    max: number;
    /** The accessible name. */
    label: string;
    /** `fill` takes the width it is given. */
    size?: 'default' | 'sm' | 'fill';
    /** `inherit` draws in the surrounding text color, for a bar on a colored surface. */
    tone?: 'default' | 'inherit';
    /** A point across the bar, 0 to `max`. */
    mark?: number | null;
    /** There is no known end: faint dashes, no fill and no mark. */
    openEnded?: boolean;
    /** Moves the bar, 0 to `max`, without a render. */
    live?: Live<number> | undefined;
  }

  let {
    value,
    max,
    label,
    size = 'default',
    tone = 'default',
    mark = null,
    openEnded = false,
    live,
  }: Props = $props();

  // Derived, so the subscription is redone only when the source itself changes.
  const source = $derived(live);

  /** Where the mark sits, 0 to 1; null while there is none. */
  const marked = $derived(mark === null || openEnded ? null : fraction(mark, max));

  // The whole percent the native progress was last given; null while it holds no value.
  let written: number | null = null;

  /**
   * How this bar paints a value. The fill moves every time. The native value is written when `exact`,
   * and otherwise only as its whole percent changes, so assistive technology is not told every frame.
   */
  function painter(bar: HTMLElement) {
    const native = bar.querySelector('progress')!;
    const fill = bar.querySelector<HTMLElement>('.fill')!;

    return (next: number | null, exact: boolean) => {
      const share = next === null || openEnded ? null : fraction(next, max);
      fill.style.setProperty('--progress-bar-fill', String(share ?? 0));
      bar.toggleAttribute('data-under-way', next === null && !openEnded);

      const percent = share === null ? null : Math.round(share * 100);
      if (!exact && percent === written) return;
      written = percent;
      if (next === null || openEnded) native.removeAttribute('value');
      else native.value = next;
    };
  }

  /** Paints the props, again whenever one of them changes. */
  const show: Attachment<HTMLElement> = (bar) => {
    painter(bar)(value, true);
  };

  /** Follows `live`, painting `value` first so that nothing of an earlier source stays. */
  const follow: Attachment<HTMLElement> = (bar) => {
    const subscribe = source;
    if (!subscribe) return;
    return untrack(() => {
      const paint = painter(bar);
      paint(value, true);
      return subscribe((next) => paint(next, false));
    });
  };
</script>

<!-- Screen readers do not reliably announce a changing <progress>; a composition announces progress
     through its own polite status text, so the bar carries no aria-live. -->
<span
  class="bar"
  data-size={size}
  data-tone={tone}
  data-open-ended={openEnded ? '' : undefined}
  data-under-way={value === null && !openEnded ? '' : undefined}
  data-marked={marked === null ? undefined : ''}
  style:--progress-bar-mark={marked}
  {@attach show}
  {@attach follow}
>
  <progress class="visually-hidden" {max} aria-label={label}></progress>
  <span class="track"><span class="fill"></span></span>
  {#if marked !== null}
    <span class="mark"></span>
  {/if}
</span>

<style>
  /* Not inherited, so a paint restyles the fill alone. */
  @property --progress-bar-fill {
    syntax: '<number>';
    inherits: false;
    initial-value: 0;
  }

  @layer components {
    .bar {
      position: relative;
      display: inline-block;
      flex: none;
      inline-size: var(--size-progress-w);
      block-size: var(--size-progress);
      color: var(--foreground);
    }

    .bar[data-size='sm'] {
      inline-size: var(--size-progress-w-sm);
    }

    .bar[data-size='fill'] {
      flex-shrink: 1;
      inline-size: 100%;
      min-inline-size: 0;
    }

    .bar[data-tone='inherit'] {
      color: inherit;
    }

    .track {
      position: absolute;
      inset: 0;
      overflow: hidden;
      border-radius: var(--radius-pill);
      background: var(--switch-off);
    }

    .bar[data-tone='inherit'] > .track {
      background: var(--groove);
    }

    /* Cut either side of the mark, so that the surface behind edges it: the fill's color, which is
       the mark's, reads on that surface whatever it is. A clip path rather than a mask, which is
       drawn into a layer of its own and blended, for every marked bar of a grid as it scrolls. */
    .bar[data-marked] > .track {
      --gap-start: calc(
        var(--progress-bar-mark) * (100% - var(--size-accent-line)) - var(--size-line)
      );
      --gap-end: calc(var(--gap-start) + var(--size-accent-line) + 2 * var(--size-line));

      clip-path: polygon(
        evenodd,
        0 0,
        100% 0,
        100% 100%,
        0 100%,
        0 0,
        var(--gap-start) 0,
        var(--gap-start) 100%,
        var(--gap-end) 100%,
        var(--gap-end) 0,
        var(--gap-start) 0
      );
    }

    /* Grown by its width, from out of sight behind the track's start so that the end that shows is
       round. Never by a transform: one that moves every frame has Chromium recomposite the whole
       window each time, which takes 13 ms of a frame with a grid of clips drawn. */
    .fill {
      display: block;
      block-size: 100%;
      margin-inline-start: calc(-1 * var(--size-progress));
      inline-size: calc(var(--progress-bar-fill) * 100% + var(--size-progress));
      border-radius: var(--radius-pill);
      background: currentcolor;
    }

    .bar[data-under-way] > .track > .fill {
      margin-inline-start: 0;
      inline-size: 25%;
      animation: under-way var(--motion-pulse) linear infinite;
    }

    .bar[data-open-ended] > .track > .fill {
      border-radius: 0;
      background: repeating-linear-gradient(
        to right,
        currentcolor 0 var(--space-cell),
        transparent var(--space-cell) var(--space-3)
      );
      opacity: 0.4;
      margin-inline-start: 0;
      inline-size: auto;
    }

    /* Taller than the bar, and standing in the track's cut. */
    .mark {
      position: absolute;
      inset-block: calc(-1 * (var(--space-0) + var(--size-line)));
      inset-inline-start: calc(var(--progress-bar-mark) * (100% - var(--size-accent-line)));
      inline-size: var(--size-accent-line);
      border-radius: var(--radius-pill);
      background: currentcolor;
    }

    @media (prefers-reduced-motion: reduce) {
      .bar[data-under-way] > .track > .fill {
        animation: none;
      }
    }

    @keyframes under-way {
      from {
        transform: translateX(-100%);
      }

      to {
        transform: translateX(400%);
      }
    }
  }
</style>
