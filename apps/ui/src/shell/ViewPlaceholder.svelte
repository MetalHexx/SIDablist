<script lang="ts">
  import type { Snippet } from 'svelte';
  import { VIEW_LABELS, type ViewId } from '@live-sid/core';

  interface Props {
    view: ViewId;
    /** Inactive views stay mounted and are only hidden. */
    active: boolean;
    /** The view itself; without it the view's name stands in. */
    children?: Snippet;
  }

  let { view, active, children }: Props = $props();
</script>

<section class="view" aria-label={VIEW_LABELS[view]} data-view={view} hidden={!active}>
  {#if children}
    {@render children()}
  {:else}
    <p class="name">{VIEW_LABELS[view]}</p>
  {/if}
</section>

<style>
  @layer components {
    .view {
      display: grid;
      grid-template: minmax(0, 1fr) / minmax(0, 1fr);
      block-size: 100%;
    }

    .name {
      place-self: center;
      color: var(--view-muted-foreground);
      font-size: var(--text-title);
    }
  }
</style>
