<script lang="ts">
  import { untrack, type ComponentProps } from 'svelte';
  import { Breadcrumb, EmptyState, Notice } from '@live-sid/design-system';
  import TuneTable from './TuneTable.svelte';
  import type { CollectionView } from './collection-view.svelte.js';
  import { formatMatches, formatTunes } from './format.js';

  interface Props extends ComponentProps<typeof TuneTable> {
    /** Where the table stands, from the grouping down. */
    trail: readonly string[];
    /** The tunes in the table, or null while not known. */
    count: number | null;
    /** The search the table shows, or null while browsing. */
    found: CollectionView['found'];
    /** The search typed last could not be run, so the table is still the one from before it. */
    searchFailed: boolean;
  }

  let { trail, count, found, searchFailed, ...tableProps }: Props = $props();

  let table = $state<ReturnType<typeof TuneTable>>();

  /** Focuses the table's first row, when there is one. */
  export function enter(): void {
    table?.enter();
  }

  /** Focuses the row the table was last on, when there is one. */
  export function resume(): void {
    table?.resume();
  }

  const landed = $derived(found?.text ?? null);
  // Read once for each search: a long read moves the total on, and that is not said again.
  const announcement = $derived.by(() =>
    landed === null ? '' : untrack(() => formatMatches(found?.total ?? 0)),
  );
</script>

<div class="pane">
  <Breadcrumb
    label="Selection"
    labels={trail}
    meta={count === null ? undefined : formatTunes(count)}
  />
  <Notice open={searchFailed}>The search could not be run. Change the text to try again.</Notice>
  <Notice open={!searchFailed && found?.partial === true}>
    No tune has every word. Showing tunes with some of them.
  </Notice>
  <div class="body">
    {#if found?.total === 0}
      <EmptyState icon="search" title={`Nothing matches “${found.text}”`} />
    {:else}
      <TuneTable bind:this={table} {...tableProps} />
    {/if}
  </div>
  <!-- A new node for each search, so two that find as many are both said. -->
  <span class="visually-hidden" role="status">
    {#key landed}<span>{announcement}</span>{/key}
  </span>
</div>

<style>
  @layer components {
    .pane {
      display: flex;
      flex-direction: column;
      block-size: 100%;
      min-block-size: 0;
    }

    /* A long search with no space in it wraps in the empty state. */
    .body {
      flex: 1;
      min-block-size: 0;
      overflow-wrap: anywhere;
    }
  }
</style>
