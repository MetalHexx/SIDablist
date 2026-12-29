<script lang="ts">
  import type { Snippet } from 'svelte';
  import { PANEL_LIMITS } from '@live-sid/core';
  import { Button, EmptyState, Icon, Panel } from '@live-sid/design-system';

  interface Props {
    /** Whether any source has been added; with none, the Browser shows its empty state. */
    hasSources: boolean;
    /** The Browse panel is open (not folded to its bar). */
    browseOpen: boolean;
    browseSize: number;
    ontogglebrowse: () => void;
    onresizebrowse: (size: number, final: boolean) => void;
    onaddfolder: () => void;
    /** The Browse panel's content. */
    tree?: Snippet;
    /** The table area beside the Browse panel. */
    table?: Snippet;
  }

  let {
    hasSources,
    browseOpen,
    browseSize,
    ontogglebrowse,
    onresizebrowse,
    onaddfolder,
    tree,
    table,
  }: Props = $props();
</script>

{#if hasSources}
  <div class="body">
    <Panel
      edge="left"
      title="Browse"
      open={browseOpen}
      size={browseSize}
      min={PANEL_LIMITS.browse.min}
      max={PANEL_LIMITS.browse.max}
      ontoggle={ontogglebrowse}
      onresize={onresizebrowse}
    >
      {@render tree?.()}
    </Panel>
    <div class="table">
      {@render table?.()}
    </div>
  </div>
{:else}
  <EmptyState
    icon="folder"
    title="No folders yet"
    description="Add the folder your SID files live in."
  >
    {#snippet action()}
      <Button onclick={onaddfolder}>
        <Icon name="plus" />
        Add a folder
      </Button>
    {/snippet}
  </EmptyState>
{/if}

<style>
  @layer components {
    .body {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      block-size: 100%;
      min-block-size: 0;
    }

    .table {
      min-inline-size: 0;
      min-block-size: 0;
      overflow: auto;
    }
  }
</style>
