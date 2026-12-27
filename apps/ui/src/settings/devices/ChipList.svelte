<script lang="ts">
  import type { ChipModel } from '@live-sid/core';
  import { Button, FormRow, Icon, IconButton, SegmentedControl } from '@live-sid/design-system';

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

  const uid = $props.id();

  function setModel(index: number, value: string) {
    const model = MODELS.find((candidate) => candidate === value);
    if (model !== undefined) onchange(chips.map((chip, i) => (i === index ? model : chip)));
  }
</script>

<!-- One form row per SID, so each lines up with the rows around it. -->
{#each chips as chip, index (index)}
  <FormRow label={`SID ${index + 1}`} for={`${uid}-${index}`}>
    {#snippet control()}
      <div id={`${uid}-${index}`} class="chip">
        <SegmentedControl
          label={`SID ${index + 1} model`}
          options={MODEL_OPTIONS}
          value={chip}
          onchange={(value) => setModel(index, value)}
        />
        {#if chips.length > MIN_CHIPS}
          <IconButton
            label={`Remove SID ${index + 1}`}
            icon="minus"
            onclick={() => onchange(chips.filter((_, i) => i !== index))}
          />
        {/if}
      </div>
      {#if index === chips.length - 1 && chips.length < MAX_CHIPS}
        <div class="add">
          <Button variant="ghost" onclick={() => onchange([...chips, '6581'])}>
            <Icon name="plus" />
            Add SID
          </Button>
        </div>
      {/if}
    {/snippet}
  </FormRow>
{/each}

<style>
  @layer components {
    .chip {
      display: flex;
      align-items: center;
      gap: var(--space-2);
    }

    /* A ghost button's padding would indent it past the controls above. */
    .add {
      margin-inline-start: calc(-1 * var(--space-4));
    }
  }
</style>
