<script lang="ts">
  import { countFrom } from './flash.js';

  interface Props {
    /** `performance.now()` of the launch being waited on, read each time the flash starts. */
    since: number;
    /** The outline only, in the swatch's text color, for a surface already filled with the swatch. */
    outline?: boolean;
  }

  let { since, outline = false }: Props = $props();
</script>

<!-- Lies behind its parent's content: the parent is positioned, isolates (`isolation: isolate`) and
     wears a `data-swatch`. -->
<span
  class="glow"
  data-outline={outline ? '' : undefined}
  onanimationstart={(event) => countFrom(event.currentTarget, since)}
  aria-hidden="true"
></span>

<style>
  @layer components {
    .glow {
      position: absolute;
      inset: 0;
      z-index: -1;
      border: var(--size-accent-line) solid var(--swatch);
      border-radius: inherit;
      background: var(--swatch-tint-strong);
      pointer-events: none;
      animation: flash var(--motion-flash) step-end infinite;
    }

    .glow[data-outline] {
      border-color: var(--swatch-foreground);
      background: none;
    }

    @media (prefers-reduced-motion: reduce) {
      .glow {
        border-style: dashed;
        background: none;
        animation: none;
      }
    }

    /* Not opacity: Chromium gives an element with an opacity animation a layer of its own, and what
       lies over it more of them, and eight waiting clips then cost a frame its time. */
    @keyframes flash {
      50% {
        visibility: hidden;
      }
    }
  }
</style>
