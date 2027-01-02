<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    start?: Snippet;
    center?: Snippet;
    end?: Snippet;
    /**
     * `overlay`: the bar is the window's drag region and leaves room for the window controls drawn
     * over it. `none`: the operating system draws its own frame, so the bar sets neither.
     */
    windowControls?: 'overlay' | 'none';
  }

  let { start, center, end, windowControls = 'overlay' }: Props = $props();
</script>

<div class="bar" data-window-controls={windowControls}>
  <div class="start">{@render start?.()}</div>
  <div class="center">{@render center?.()}</div>
  <div class="end">{@render end?.()}</div>
</div>

<style>
  @layer components {
    .bar {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      gap: var(--space-4);
      block-size: var(--size-titlebar);
      padding-inline: var(--space-3);
      border-block-end: var(--size-line) solid var(--border);
      background: var(--titlebar);
    }

    /* With nothing to centre, the end keeps its whole width and the start has the rest. */
    .bar:has(> .center:empty) {
      grid-template-columns: minmax(0, 1fr) auto max-content;
    }

    /* The window controls take the strip outside `titlebar-area`; outside a desktop shell the env()
       fallbacks leave the bar unpadded. `--size-traffic-inset` is what macOS's traffic lights need. */
    .bar[data-window-controls='overlay'] {
      padding-inline: max(env(titlebar-area-x, 0%), var(--size-traffic-inset))
        calc(100% - env(titlebar-area-x, 0%) - env(titlebar-area-width, 100%));
      -webkit-app-region: drag;
    }

    /* Each slot hugs its content, so the controls are no-drag and everything between them drags. */
    .start,
    .center,
    .end {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      min-inline-size: 0;
    }

    .bar[data-window-controls='overlay'] :is(.start, .center, .end) {
      -webkit-app-region: no-drag;
    }

    .start {
      justify-self: start;
    }

    .center {
      justify-self: center;
    }

    .end {
      justify-self: end;
    }
  }
</style>
