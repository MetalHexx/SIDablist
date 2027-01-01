<script lang="ts">
  import { untrack } from 'svelte';
  import { Icon } from '@live-sid/design-system';

  interface Props {
    /** `performance.now()` of the launch being waited on, read once, when the mark mounts. */
    since: number;
  }

  let { since }: Props = $props();

  // Taken once: a delay that moved with a render would make the blink jump.
  const delay = untrack(() => `${since - performance.now()}ms`);
</script>

<!-- Decorative: whatever shows it says in words that the clip is waiting. -->
<span class="mark" style:--waiting-mark-delay={delay}>
  <Icon name="play" />
</span>

<style>
  @property --waiting-mark-delay {
    syntax: '*';
    inherits: false;
  }

  @layer components {
    .mark {
      display: inline-flex;
      flex: none;
      animation: blink var(--motion-flash) step-end infinite;
      animation-delay: var(--waiting-mark-delay);
    }

    @media (prefers-reduced-motion: reduce) {
      .mark {
        animation: none;
      }
    }

    @keyframes blink {
      50% {
        opacity: 0.25;
      }
    }
  }
</style>
