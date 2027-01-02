<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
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

  // Setting the attribute straight on the element keeps a burst of activity from re-rendering
  // anything. The template still declares `data-flash` so the compiler sees the style that matches it.
  let seen: number | undefined;
  /**
   * The one animation of the flash, wound back for each change. A new one per change of a stream
   * stays in the page until it is collected, and every style recalculation walks all of them: within
   * a minute a busy page draws a quarter of its frames.
   */
  let flash: Animation | undefined;

  const flasher: Attachment<HTMLElement> = (light) => {
    const current = activity;
    if (seen !== undefined && seen !== current) {
      if (flash === undefined || flash.playState === 'idle') {
        light.dataset['flash'] = '';
        [flash] = light.getAnimations();
      } else {
        flash.currentTime = 0;
        flash.play();
      }
    }
    seen = current;
  };
</script>

<button
  class="out"
  type="button"
  {onclick}
  data-warning={warning ? '' : undefined}
  data-lit={activity > 0 ? '' : undefined}
>
  <span class="light" data-flash={undefined} {@attach flasher}>
    <Lamp state={warning ? 'warning' : 'ok'} label={warning ? `${label}: warning` : label} />
  </span>
  <span aria-hidden="true">OUT</span>
</button>

<style>
  @layer components {
    .out {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      block-size: var(--size-control);
      padding-inline: var(--space-3) var(--space-4);
      border: var(--size-line) solid var(--input);
      border-radius: var(--radius-md);
      background: var(--field);
      box-shadow: var(--shadow-xs);
      color: var(--muted-foreground);
      font-family: var(--font-mono);
      font-size: var(--text-caption);
      font-weight: var(--weight-strong);
      letter-spacing: var(--tracking-caps);
      transition:
        background-color var(--motion-fast),
        border-color var(--motion-fast),
        color var(--motion-fast);
    }

    .out:hover {
      background: var(--accent);
    }

    .out[data-warning] {
      border-color: var(--warning);
      background: var(--warning-tint);
      color: var(--foreground);
    }

    .light {
      display: inline-flex;
      opacity: 0.35;
    }

    .light[data-flash] {
      animation: flash calc(var(--motion-base) * 2) ease-out;
    }

    .out[data-warning] .light {
      opacity: 1;
    }

    @keyframes flash {
      from {
        opacity: 1;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .light[data-flash] {
        animation: none;
      }

      .out[data-lit] .light {
        opacity: 1;
      }
    }
  }
</style>
