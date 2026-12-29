<script lang="ts">
  import { untrack } from 'svelte';
  import { createSubscriber } from 'svelte/reactivity';
  import { ProgressBar } from '@live-sid/design-system';

  interface Props {
    /** The source being read. */
    name: string;
    read: number;
    total: number;
  }

  let { name, read, total }: Props = $props();

  /** How often the screen-reader text may change; the visible figures change as often as they arrive. */
  const ANNOUNCE_MS = 2000;

  /** Null while nothing has been found yet: there is nothing to count against. */
  const figures = $derived(
    total === 0 ? null : `${read.toLocaleString('en-US')} / ${total.toLocaleString('en-US')}`,
  );
  const label = $derived(`Reading ${name}`);

  const tick = createSubscriber((update) => {
    const timer = setInterval(update, ANNOUNCE_MS);
    return () => clearInterval(timer);
  });

  // Recomputes on the timer alone: the figures it reads are untracked.
  const announced = $derived.by(() => {
    tick();
    return untrack(() => (figures === null ? label : `${label}, ${figures}`));
  });
</script>

<div class="reading">
  <span class="label" aria-hidden="true">{label}</span>
  <ProgressBar value={read} max={total} {label} />
  {#if figures !== null}
    <span class="figures" aria-hidden="true">{figures}</span>
  {/if}
  <span class="visually-hidden" role="status">{announced}</span>
</div>

<style>
  @layer components {
    .reading {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      min-inline-size: 0;
      font-size: var(--text-small);
      color: var(--muted-foreground);
    }

    .label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .figures {
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
  }
</style>
