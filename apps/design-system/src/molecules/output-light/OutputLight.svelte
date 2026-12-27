<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import Button from '../../atoms/button/Button.svelte';
  import Lamp from '../../atoms/lamp/Lamp.svelte';

  interface Props {
    /** A counter: every change flashes the light once, so a stream can feed it without re-rendering its parent. */
    activity: number;
    /** Holds the light steady in the warning color until the parent clears it, usually on click. */
    warning?: boolean;
    /** Names the output the light stands for. */
    label: string;
    onclick?: (event: MouseEvent) => void;
  }

  let { activity, warning = false, label, onclick }: Props = $props();

  // Alternating between two identical animations restarts the flash on every change. Setting the
  // attribute straight on the element keeps a burst of activity from re-rendering anything. The
  // template still declares `data-flash` so the compiler sees the styles that match it.
  let seen: number | undefined;

  const flasher: Attachment<HTMLElement> = (light) => {
    const current = activity;
    if (seen !== undefined && seen !== current) {
      light.dataset['flash'] = light.dataset['flash'] === 'a' ? 'b' : 'a';
    }
    seen = current;
  };
</script>

<Button variant="ghost" size="icon" {onclick}>
  <span
    class="light"
    data-flash={undefined}
    {@attach flasher}
    data-warning={warning ? '' : undefined}
    data-lit={activity > 0 ? '' : undefined}
  >
    <Lamp state={warning ? 'warning' : 'ok'} label={warning ? `${label}: warning` : label} />
  </span>
</Button>

<style>
  @layer components {
    .light {
      display: inline-flex;
      opacity: 0.35;
    }

    .light[data-flash='a'] {
      animation: flash-a calc(var(--motion-base) * 2) ease-out;
    }

    .light[data-flash='b'] {
      animation: flash-b calc(var(--motion-base) * 2) ease-out;
    }

    .light[data-warning] {
      opacity: 1;
    }

    @keyframes flash-a {
      from {
        opacity: 1;
      }
    }

    @keyframes flash-b {
      from {
        opacity: 1;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .light[data-flash] {
        animation: none;
      }

      .light[data-lit] {
        opacity: 1;
      }
    }
  }
</style>
