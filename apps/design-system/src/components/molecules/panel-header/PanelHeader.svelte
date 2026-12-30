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
    /** Controls beside the title. They give up width before anything else in the header does. */
    tools?: Snippet | undefined;
    /** Controls placed before the fold button. */
    actions?: Snippet | undefined;
  }

  let { title, edge, open, ontoggle, tools, actions }: Props = $props();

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

<div class="header">
  <h2 class="title">{title}</h2>
  {#if tools}
    <div class="tools">{@render tools()}</div>
  {/if}
  <div class="controls">
    {@render actions?.()}
    <IconButton
      label={open ? `Fold ${title}` : `Unfold ${title}`}
      icon={open ? TOWARD_EDGE[edge] : AWAY_FROM_EDGE[edge]}
      size="icon"
      onclick={ontoggle}
    />
  </div>
</div>

<style>
  @layer components {
    .header {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      block-size: var(--size-panel-head);
      padding-inline: var(--space-4) var(--space-1);
      border-block-end: var(--size-line) solid var(--border);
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

    /* The far larger shrink factor keeps the title whole while the tools still have width to give. */
    .tools {
      display: flex;
      flex: 0 1000 auto;
      align-items: center;
      gap: var(--space-3);
      min-inline-size: 0;
      margin-inline-start: var(--space-3);
    }

    .controls {
      display: flex;
      margin-inline-start: auto;
      align-items: center;
      gap: var(--space-1);
    }
  }
</style>
