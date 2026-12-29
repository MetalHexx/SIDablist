<script lang="ts">
  import Icon from '../../atoms/icon/Icon.svelte';

  interface Props {
    /** The trail, outermost first; the last is the current location. */
    labels: readonly string[];
    /** The trail's accessible name. */
    label?: string;
    /** A short note at the row's end, such as a count. */
    meta?: string | undefined;
  }

  let { labels, label = 'Breadcrumb', meta }: Props = $props();
</script>

<div class="breadcrumb">
  <nav aria-label={label}>
    <ol>
      {#each labels as step, position (position)}
        <li aria-current={position === labels.length - 1 ? 'location' : undefined}>
          {#if position > 0}<Icon name="chevron-right" />{/if}
          <span class="step">{step}</span>
        </li>
      {/each}
    </ol>
  </nav>
  {#if meta}
    <span class="meta">{meta}</span>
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
      block-size: var(--size-list-head);
      padding-inline: var(--space-5);
      border-block-end: var(--size-line) solid var(--border);
      font-size: var(--text-body);

      --icon-size: var(--size-icon-sm);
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
    }

    .step {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .meta {
      flex: none;
      color: var(--muted-foreground);
      font-size: var(--text-small);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
  }
</style>
