<script lang="ts">
  import type { Snippet } from 'svelte';
  import Label from '../../atoms/label/Label.svelte';

  interface Props {
    label: string;
    /** The id of the control, which the `control` snippet must put on the element. */
    for: string;
    description?: string;
    /** Receives the `aria-describedby` to spread onto the control. */
    control: Snippet<[{ 'aria-describedby': string | undefined }]>;
  }

  let { label, for: controlId, description, control }: Props = $props();

  const uid = $props.id();
  const descriptionId = `${uid}-description`;
</script>

<div class="row">
  <div class="name">
    <Label for={controlId}>{label}</Label>
  </div>
  <div class="field">
    {@render control({ 'aria-describedby': description ? descriptionId : undefined })}
    {#if description}
      <p id={descriptionId} class="description">{description}</p>
    {/if}
  </div>
</div>

<style>
  @layer components {
    .row {
      display: grid;
      grid-template-columns: var(--size-form-label) minmax(0, 1fr);
      align-items: start;
      gap: var(--space-3) var(--space-5);
      max-inline-size: var(--size-form-max);
    }

    .name {
      padding-block-start: var(--space-2);
    }

    .field {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--space-2);
      min-inline-size: 0;
    }

    .description {
      color: var(--muted-foreground);
      font-size: var(--text-small);
    }
  }
</style>
