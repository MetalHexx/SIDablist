<script lang="ts">
  import type { SourceInfo } from '@live-sid/core';
  import { Badge, Icon, IconButton, ItemList, ProgressBar } from '@live-sid/design-system';
  import { formatTunes } from '../../browser/format.js';

  interface Props {
    sources: readonly SourceInfo[];
    onremove: (id: string) => void;
  }

  let { sources, onremove }: Props = $props();

  const count = (value: number) => value.toLocaleString('en-US');
</script>

<ItemList items={sources} label="Folders">
  {#snippet row(source)}
    <span class="glyph">
      <Icon name={source.status === 'offline' ? 'folder-off' : 'folder'} />
    </span>
    <span class="text">
      <span class="name">{source.name}</span>
      <span class="path">{source.path}</span>
    </span>
    <span class="meta">
      {#if source.status === 'reading'}
        <span>Reading</span>
        <ProgressBar value={source.read} max={source.total} label={`Reading ${source.name}`} />
        {#if source.total > 0}
          <span class="figures">{count(source.read)} of {count(source.total)}</span>
        {/if}
      {:else}
        {#if source.status === 'offline'}
          <Badge variant="missing">Offline</Badge>
        {/if}
        <span class="figures">{formatTunes(source.tunes)}</span>
      {/if}
    </span>
    <IconButton label={`Remove ${source.name}`} icon="trash" onclick={() => onremove(source.id)} />
  {/snippet}
</ItemList>

<style>
  @layer components {
    .glyph {
      display: inline-flex;
      color: var(--muted-foreground);
    }

    .text {
      display: flex;
      flex-direction: column;
      min-inline-size: 0;
      padding-block: var(--space-2);
    }

    .name {
      overflow: hidden;
      font-weight: var(--weight-medium);
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .path {
      overflow: hidden;
      color: var(--muted-foreground);
      font-family: var(--font-mono);
      font-size: var(--text-small);
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .meta {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      color: var(--muted-foreground);
      font-size: var(--text-small);
      white-space: nowrap;
    }

    .figures {
      font-variant-numeric: tabular-nums;
    }
  }
</style>
