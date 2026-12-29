<script lang="ts" generics="Item extends { id: string }">
  import type { Snippet } from 'svelte';

  interface Props {
    items: readonly Item[];
    /** Names the list. */
    label: string;
    /**
     * The row's content, one element per column of a grid: leading, content, meta, trailing. Controls
     * in it are ordinary tab stops; the list has no selection.
     */
    row: Snippet<[Item]>;
  }

  let { items, label, row }: Props = $props();
</script>

<ul class="list" aria-label={label}>
  {#each items as item (item.id)}
    <li class="row">{@render row(item)}</li>
  {/each}
</ul>

<style>
  @layer components {
    .list {
      margin: 0;
      padding: 0;
      overflow: hidden;
      list-style: none;
      border: var(--size-line) solid var(--border);
      border-radius: var(--radius-lg);
    }

    .row {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto auto;
      align-items: center;
      column-gap: var(--space-4);
      min-block-size: var(--size-row);
      padding-inline: var(--space-5) var(--space-3);
    }

    .row:not(:first-child) {
      border-block-start: var(--size-line) solid var(--border);
    }
  }
</style>
