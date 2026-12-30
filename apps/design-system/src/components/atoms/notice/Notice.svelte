<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    children: Snippet;
  }

  let { children }: Props = $props();
</script>

<p class="notice" role="status">{@render children()}</p>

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
  }
</style>
