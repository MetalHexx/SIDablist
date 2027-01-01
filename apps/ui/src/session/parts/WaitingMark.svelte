<script lang="ts">
  import { Icon } from '@live-sid/design-system';
  import { countFrom } from './flash.js';

  interface Props {
    /** `performance.now()` of the launch being waited on, read each time the blink starts. */
    since: number;
  }

  let { since }: Props = $props();
</script>

<!-- Decorative: whatever shows it says in words that the clip is waiting. -->
<span class="mark" onanimationstart={(event) => countFrom(event.currentTarget, since)}>
  <Icon name="play" />
</span>

<style>
  @layer components {
    .mark {
      display: inline-flex;
      flex: none;
      animation: blink var(--motion-flash) step-end infinite;
    }

    @media (prefers-reduced-motion: reduce) {
      .mark {
        animation: none;
      }
    }

    /* Not `opacity`, which would give every blinking mark a compositing layer of its own. */
    @keyframes blink {
      50% {
        fill-opacity: 0.25;
        stroke-opacity: 0.25;
      }
    }
  }
</style>
