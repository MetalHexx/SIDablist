<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    children: Snippet;
    /** Off keeps the line in the page, empty and drawing nothing, so what comes later is announced. */
    open?: boolean;
  }

  let { children, open = true }: Props = $props();
</script>

<p class={['notice', { closed: !open }]} role="status">
  {#if open}{@render children()}{/if}
</p>

<style>
  @layer components {
    .notice {
      flex: none;
      overflow: hidden;
      padding: var(--space-2) var(--space-5);
      border-block-end: var(--size-line) solid var(--border);
      background: var(--muted);
      color: var(--foreground);
      font-size: var(--text-small);
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* No size, and still in the accessibility tree, which `display: none` would take it out of. */
    .closed {
      padding: 0;
      border: 0;
    }
  }
</style>
