<script lang="ts">
  interface Props {
    value: string | number;
    unit?: string | undefined;
    /** Names the value for assistive technology. */
    label?: string;
    /** Lets a `Label` name the value instead. */
    id?: string;
  }

  let { value, unit, label, id }: Props = $props();
</script>

<output {id} class="readout" aria-live="off" aria-label={label}>
  {value}{#if unit}<span class="unit">{unit}</span>{/if}
</output>

<style>
  @layer components {
    .readout {
      font-family: var(--font-mono);
      font-size: var(--text-body);
      line-height: 1;
      font-variant-numeric: tabular-nums;
      color: var(--foreground);
    }

    .unit {
      margin-inline-start: var(--space-1);
      color: var(--muted-foreground);
    }
  }
</style>
