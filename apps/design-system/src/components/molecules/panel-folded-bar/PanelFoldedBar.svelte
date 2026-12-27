<script lang="ts">
  import Icon, { type IconName } from '../../atoms/icon/Icon.svelte';
  import type { PanelEdge } from '../panel-header/PanelHeader.svelte';

  interface Props {
    title: string;
    edge: PanelEdge;
    onopen: () => void;
  }

  let { title, edge, onopen }: Props = $props();

  const OPENING: Record<PanelEdge, IconName> = {
    left: 'chevron-right',
    right: 'chevron-left',
    bottom: 'chevron-up',
  };
</script>

<button class="bar" type="button" data-edge={edge} aria-label={`Open ${title}`} onclick={onopen}>
  <Icon name={OPENING[edge]} />
  <span class="title">{title}</span>
</button>

<style>
  @layer components {
    .bar {
      display: flex;
      align-items: center;
      justify-content: flex-start;
      gap: var(--space-3);
      background: var(--card);
      color: var(--muted-foreground);
      font-size: var(--text-small);
      font-weight: var(--weight-strong);
      letter-spacing: var(--tracking-caps);
      text-transform: uppercase;
      white-space: nowrap;
      transition:
        background-color var(--motion-fast),
        color var(--motion-fast);
    }

    .bar:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }

    .bar[data-edge='bottom'] {
      inline-size: 100%;
      block-size: var(--size-fold-bar);
      padding-inline: var(--space-4);
      border-block-start: var(--size-line) solid var(--border);
    }

    .bar[data-edge='left'],
    .bar[data-edge='right'] {
      flex-direction: column;
      block-size: 100%;
      inline-size: var(--size-fold-bar);
      padding-block: var(--space-4);
    }

    .bar[data-edge='left'] {
      border-inline-end: var(--size-line) solid var(--border);
    }

    .bar[data-edge='right'] {
      border-inline-start: var(--size-line) solid var(--border);
    }

    .bar[data-edge='left'] .title,
    .bar[data-edge='right'] .title {
      writing-mode: vertical-rl;
    }
  }
</style>
