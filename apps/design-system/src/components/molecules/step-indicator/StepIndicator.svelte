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
      {step}
    </li>
  {/each}
</ol>

<style>
  @layer components {
    /* Equal columns on one line, each with its progress bar above the label. */
    .steps {
      display: grid;
      grid-auto-flow: column;
      grid-auto-columns: minmax(0, 1fr);
      gap: var(--space-2);
      inline-size: 100%;
      max-inline-size: var(--size-field-max);
      list-style: none;
    }

    /* The bar is a border, so forced-colors mode still draws it. */
    .step {
      min-inline-size: 0;
      overflow: hidden;
      padding-block-start: var(--space-2);
      border-block-start: var(--size-step-bar) solid var(--input);
      color: var(--muted-foreground);
      font-size: var(--text-caption);
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .step[data-state='done'] {
      border-color: var(--muted-foreground);
    }

    .step[data-state='current'] {
      border-color: var(--foreground);
      color: var(--foreground);
      font-weight: var(--weight-strong);
    }
  }
</style>
