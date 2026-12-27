<script lang="ts">
  import type { ChipModel } from '@live-sid/core';
  import { IconButton, SegmentedControl } from '@live-sid/design-system';

  interface Props {
    /** One to three chips, in socket order. */
    chips: readonly ChipModel[];
    onchange: (chips: readonly ChipModel[]) => void;
  }

  const MODELS: readonly ChipModel[] = ['6581', '8580'];
  const MODEL_OPTIONS = MODELS.map((model) => ({ value: model, label: model }));
  const MIN_CHIPS = 1;
  const MAX_CHIPS = 3;

  let { chips, onchange }: Props = $props();

  function setModel(index: number, value: string) {
    const model = MODELS.find((candidate) => candidate === value);
    if (model !== undefined) onchange(chips.map((chip, i) => (i === index ? model : chip)));
  }
</script>

<div class="chips">
  <ul class="rows">
    {#each chips as chip, index (index)}
      <li class="chip">
        <SegmentedControl
          label={`Chip ${index + 1} model`}
          options={MODEL_OPTIONS}
          value={chip}
          size="sm"
          onchange={(value) => setModel(index, value)}
        />
        <IconButton
          label={`Remove chip ${index + 1}`}
          icon="minus"
          disabled={chips.length <= MIN_CHIPS}
          onclick={() => onchange(chips.filter((_, i) => i !== index))}
        />
      </li>
    {/each}
  </ul>
  <IconButton
    label="Add chip"
    icon="plus"
    disabled={chips.length >= MAX_CHIPS}
    onclick={() => onchange([...chips, '6581'])}
  />
</div>

<style>
  @layer components {
    .chips {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--space-2);
    }

    .rows {
      display: flex;
      flex-direction: column;
      gap: var(--space-2);
    }

    .chip {
      display: flex;
      align-items: center;
      gap: var(--space-2);
    }
  }
</style>
