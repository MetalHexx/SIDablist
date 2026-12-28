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

  const figures = $derived(`${read.toLocaleString('en-US')} / ${total.toLocaleString('en-US')}`);
  const label = $derived(`Reading ${name}`);

  const tick = createSubscriber((update) => {
    const timer = setInterval(update, ANNOUNCE_MS);
    return () => clearInterval(timer);
  });

  // Recomputes on the timer alone: the figures it reads are untracked.
  const announced = $derived.by(() => {
    tick();
    return untrack(() => `${label}, ${figures}`);
  });
</script>

<div class="reading">
  <span class="label" aria-hidden="true">{label}</span>
  <ProgressBar value={read} max={total} {label} size="sm" />
  <span class="figures" aria-hidden="true">{figures}</span>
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
      font-family: var(--font-mono);
      white-space: nowrap;
    }
  }
</style>
