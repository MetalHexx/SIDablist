<script lang="ts">
  import Lamp from '../../atoms/lamp/Lamp.svelte';
  import Readout from '../../atoms/readout/Readout.svelte';

  interface Props {
    label: string;
    value: string | number;
    unit?: string;
    tone?: 'default' | 'warning';
  }

  let { label, value, unit, tone = 'default' }: Props = $props();
</script>

<div class="row">
  <span class="label">{label}</span>
  <span class="value">
    {#if tone === 'warning'}
      <Lamp state="warning" label="Warning" />
    {/if}
    <Readout {value} {unit} {label} />
  </span>
</div>

<style>
  @layer components {
    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-4);
      block-size: var(--size-stat-row);
      border-block-end: var(--size-line) solid var(--border);
    }

    .row:first-child {
      border-block-start: var(--size-line) solid var(--border);
    }

    .label {
      color: var(--muted-foreground);
      font-size: var(--text-body);
    }

    .value {
      display: inline-flex;
      align-items: center;
      gap: var(--space-3);
    }
  }
</style>
