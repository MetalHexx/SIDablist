<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    children: Snippet;
  }

  let { children }: Props = $props();
</script>

<div class="card">{@render children()}</div>

<style>
  @layer components {
    .card {
      min-inline-size: 0;
      padding: var(--space-4);
      border: var(--size-line) solid var(--border);
      border-radius: var(--radius-lg);
      background: var(--background);
    }
  }
</style>
