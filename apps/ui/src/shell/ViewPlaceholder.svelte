<script lang="ts">
  import { VIEW_LABELS, type ViewId } from '@live-sid/core';

  interface Props {
    view: ViewId;
    /** Inactive views stay mounted and are only hidden. */
    active: boolean;
  }

  let { view, active }: Props = $props();
</script>

<section class="view" aria-label={VIEW_LABELS[view]} data-view={view} hidden={!active}>
  <p class="name">{VIEW_LABELS[view]}</p>
</section>

<style>
  @layer components {
    .view {
      display: grid;
      place-items: center;
      block-size: 100%;
    }

    .name {
      color: var(--view-muted-foreground);
      font-size: var(--text-title);
    }
  }
</style>
