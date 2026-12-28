<script lang="ts">
  import { Icon } from '@live-sid/design-system';
  import { formatCount } from './format.js';

  interface Props {
    /** The grouping's label, then each node's label down to the selection. */
    labels: readonly string[];
    /** How many tunes the selection holds; nothing is said while it is not known. */
    count: number | null;
  }

  let { labels, count }: Props = $props();
</script>

<div class="breadcrumb">
  <nav aria-label="Selection">
    <ol>
      {#each labels as label, position (position)}
        <li aria-current={position === labels.length - 1 ? 'location' : undefined}>
          {#if position > 0}<Icon name="chevron-right" />{/if}
          <span class="label">{label}</span>
        </li>
      {/each}
    </ol>
  </nav>
  {#if count !== null}
    <span class="count">{formatCount(count)} {count === 1 ? 'tune' : 'tunes'}</span>
  {/if}
</div>

<style>
  @layer components {
    .breadcrumb {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-4);
      min-inline-size: 0;
      block-size: var(--size-panel-head);
      padding-inline: var(--space-4);
      border-block-end: var(--size-line) solid var(--border);
      font-size: var(--text-body);
    }

    nav {
      min-inline-size: 0;
    }

    ol {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      min-inline-size: 0;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      min-inline-size: 0;
      color: var(--muted-foreground);
    }

    li[aria-current] {
      color: var(--foreground);
      font-weight: var(--weight-medium);
    }

    .label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .count {
      flex: none;
      color: var(--muted-foreground);
      font-size: var(--text-small);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
  }
</style>
