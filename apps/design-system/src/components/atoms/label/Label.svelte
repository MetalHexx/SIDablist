<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** The id of the control this label names. */
    for?: string | undefined;
    children?: Snippet;
  }

  let { for: htmlFor, children }: Props = $props();
</script>

<label class="label" for={htmlFor}>{@render children?.()}</label>

<style>
  @layer components {
    .label {
      font-size: var(--text-body);
      font-weight: var(--weight-medium);
      color: var(--foreground);
    }
  }
</style>
