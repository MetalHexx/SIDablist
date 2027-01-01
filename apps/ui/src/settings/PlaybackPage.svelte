<script lang="ts">
  import type { TempoHold } from '@live-sid/core';
  import { FormRow, SegmentedControl } from '@live-sid/design-system';

  interface Props {
    /** What Sync holds. */
    sync: TempoHold;
    onsync: (sync: TempoHold) => void;
  }

  let { sync, onsync }: Props = $props();

  const SYNC_OPTIONS: readonly { value: TempoHold; label: string }[] = [
    { value: 'beat', label: 'Beat' },
    { value: 'tempo', label: 'Tempo' },
  ];

  function chooseSync(value: string) {
    const next = SYNC_OPTIONS.find((option) => option.value === value);
    if (next !== undefined) onsync(next.value);
  }
</script>

<div class="rows">
  <FormRow label="Sync">
    {#snippet control()}
      <SegmentedControl label="Sync" options={SYNC_OPTIONS} value={sync} onchange={chooseSync} />
    {/snippet}
  </FormRow>
</div>

<style>
  @layer components {
    .rows {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      padding-block-start: var(--space-5);
    }
  }
</style>
