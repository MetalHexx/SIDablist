<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    children: Snippet;
  }

  let { children }: Props = $props();
</script>

<h3 class="heading">{@render children()}</h3>

<style>
  @layer components {
    .heading {
      font-size: var(--text-caption);
      font-weight: var(--weight-strong);
      letter-spacing: var(--tracking-caps);
      text-transform: uppercase;
      color: var(--muted-foreground);
    }
  }
</style>
