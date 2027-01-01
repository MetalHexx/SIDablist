<script lang="ts">
  import { untrack } from 'svelte';

  interface Props {
    /** `performance.now()` of the launch being waited on, read once, when the glow mounts. */
    since: number;
    /** The outline only, in the swatch's text color, for a surface already filled with the swatch. */
    outline?: boolean;
  }

  let { since, outline = false }: Props = $props();

  // Taken once: a delay that moved with a render would make the flash jump.
  const delay = untrack(() => `${since - performance.now()}ms`);
</script>

<!-- Lies behind its parent's content: the parent is positioned, isolates (`isolation: isolate`) and
     wears a `data-swatch`. -->
<span
  class="glow"
  data-outline={outline ? '' : undefined}
  style:--waiting-glow-delay={delay}
  aria-hidden="true"
></span>

<style>
  @property --waiting-glow-delay {
    syntax: '*';
    inherits: false;
  }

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
      animation-delay: var(--waiting-glow-delay);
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

    @keyframes flash {
      50% {
        opacity: 0;
      }
    }
  }
</style>
