<script lang="ts">
  interface Props {
    steps: readonly string[];
    /** The index of the step in progress; `null` when none is. */
    current: number | null;
  }

  let { steps, current }: Props = $props();

  function stateOf(index: number): 'done' | 'current' | 'upcoming' {
    if (current === null || index > current) return 'upcoming';
    return index === current ? 'current' : 'done';
  }
</script>

<ol class="steps">
  {#each steps as step, index (step)}
    <li
      class="step"
      data-state={stateOf(index)}
      aria-current={index === current ? 'step' : undefined}
    >
      <span class="marker">{index + 1}</span>
      {step}
    </li>
  {/each}
</ol>

<style>
  @layer components {
    .steps {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-5);
      list-style: none;
    }

    .step {
      display: inline-flex;
      align-items: center;
      gap: var(--space-2);
      color: var(--muted-foreground);
      font-size: var(--text-body);
    }

    .step[data-state='current'] {
      color: var(--foreground);
      font-weight: var(--weight-strong);
    }

    .marker {
      display: inline-grid;
      place-items: center;
      inline-size: var(--size-badge);
      block-size: var(--size-badge);
      border: var(--size-line) solid var(--input);
      border-radius: 50%;
      font-size: var(--text-caption);
      font-variant-numeric: tabular-nums;
    }

    .step[data-state='done'] .marker {
      background: var(--secondary);
      color: var(--secondary-foreground);
    }

    .step[data-state='current'] .marker {
      border-color: var(--primary);
      background: var(--primary);
      color: var(--primary-foreground);
    }
  }
</style>
