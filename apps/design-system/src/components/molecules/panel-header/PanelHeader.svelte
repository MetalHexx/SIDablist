<script module lang="ts">
  export type PanelEdge = 'left' | 'right' | 'bottom';
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import IconButton from '../../atoms/icon-button/IconButton.svelte';
  import type { IconName } from '../../atoms/icon/Icon.svelte';

  interface Props {
    title: string;
    /** The window edge the panel is docked to; folding slides it toward that edge. */
    edge: PanelEdge;
    open: boolean;
    ontoggle: () => void;
    /** Controls placed before the fold button. */
    actions?: Snippet | undefined;
  }

  let { title, edge, open, ontoggle, actions }: Props = $props();

  const TOWARD_EDGE: Record<PanelEdge, IconName> = {
    left: 'chevron-left',
    right: 'chevron-right',
    bottom: 'chevron-down',
  };
  const AWAY_FROM_EDGE: Record<PanelEdge, IconName> = {
    left: 'chevron-right',
    right: 'chevron-left',
    bottom: 'chevron-up',
  };
</script>

{#snippet fold()}
  <IconButton
    label={open ? `Fold ${title}` : `Unfold ${title}`}
    icon={open ? TOWARD_EDGE[edge] : AWAY_FROM_EDGE[edge]}
    size="icon"
    onclick={ontoggle}
  />
{/snippet}

<!-- The fold button stays at the docked edge, where the folded bar was clicked. -->
<div class="header" data-edge={edge}>
  {#if edge !== 'right'}
    {@render fold()}
  {/if}
  <h2 class="title">{title}</h2>
  <div class="controls">
    {@render actions?.()}
    {#if edge === 'right'}
      {@render fold()}
    {/if}
  </div>
</div>

<style>
  @layer components {
    .header {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      block-size: var(--size-panel-head);
      border-block-end: var(--size-line) solid var(--border);
    }

    .header[data-edge='left'] {
      padding-inline: 0 var(--space-1);
    }

    .header[data-edge='right'] {
      padding-inline: var(--space-4) 0;
    }

    .header[data-edge='bottom'] {
      padding-inline: var(--space-1);
    }

    .title {
      min-inline-size: 0;
      overflow: hidden;
      font-size: var(--text-small);
      font-weight: var(--weight-strong);
      letter-spacing: var(--tracking-caps);
      text-overflow: ellipsis;
      text-transform: uppercase;
      white-space: nowrap;
      color: var(--muted-foreground);
    }

    .controls {
      display: flex;
      margin-inline-start: auto;
      align-items: center;
      gap: var(--space-1);
    }
  }
</style>
