<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    top?: Snippet;
    left?: Snippet;
    right?: Snippet;
    bottom?: Snippet;
    main: Snippet;
  }

  let { top, left, right, bottom, main }: Props = $props();
</script>

<div class="shell">
  <div class="top">{@render top?.()}</div>
  <div class="left">{@render left?.()}</div>
  <main class="main">{@render main()}</main>
  <div class="right">{@render right?.()}</div>
  <div class="bottom">{@render bottom?.()}</div>
</div>

<style>
  @layer components {
    /* The panels size themselves; the middle takes what is left and never asks for more. */
    .shell {
      display: grid;
      grid-template:
        'top top top' auto
        'left main right' minmax(0, 1fr)
        'left bottom right' auto / auto minmax(0, 1fr) auto;
      inline-size: 100%;
      block-size: 100%;
      min-inline-size: 0;
      min-block-size: 0;
    }

    .top {
      grid-area: top;
    }

    .left {
      grid-area: left;
      min-block-size: 0;
    }

    .right {
      grid-area: right;
      min-block-size: 0;
    }

    .bottom {
      grid-area: bottom;
      min-inline-size: 0;
    }

    .main {
      grid-area: main;
      container: main / size;
      min-inline-size: 0;
      min-block-size: 0;
      overflow: hidden;
      background: var(--view);
    }
  }
</style>
