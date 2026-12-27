<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    list: Snippet;
    /** The selected item's detail; without it `emptyDetail` shows. */
    detail?: Snippet;
    emptyDetail?: Snippet;
  }

  let { list, detail, emptyDetail }: Props = $props();
</script>

<div class="host">
  <div class="layout">
    <div class="list">{@render list()}</div>
    <div class="detail">
      {#if detail}
        {@render detail()}
      {:else}
        {@render emptyDetail?.()}
      {/if}
    </div>
  </div>
</div>

<style>
  @layer components {
    .host {
      container-type: inline-size;
      inline-size: 100%;
      block-size: 100%;
      min-block-size: 0;
    }

    .layout {
      display: grid;

      /* The list gives up width first, so the detail keeps its own while there is room for both. */
      grid-template-columns:
        minmax(var(--size-list-min), var(--size-list-max))
        minmax(min(var(--size-detail-min), 100% - var(--size-list-min)), 1fr);
      block-size: 100%;
    }

    .list,
    .detail {
      min-inline-size: 0;
      min-block-size: 0;
      overflow: auto;
    }

    .list {
      border-inline-end: var(--size-line) solid var(--border);
    }

    @container (width < 480px) {
      .layout {
        grid-template-columns: minmax(0, 1fr);

        /* A long list scrolls in its share; left at its own height it would leave the detail none. */
        grid-template-rows: fit-content(40%) minmax(0, 1fr);
      }

      .list {
        border-inline-end: 0;
        border-block-end: var(--size-line) solid var(--border);
      }
    }
  }
</style>
