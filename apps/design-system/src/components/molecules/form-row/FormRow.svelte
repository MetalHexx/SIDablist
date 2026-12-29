<script lang="ts">
  import type { Snippet } from 'svelte';
  import Label from '../../atoms/label/Label.svelte';

  interface Props {
    label: string;
    /**
     * The id of the control, which the `control` snippet must put on the element. Only a `button`,
     * `input`, `meter`, `output`, `progress`, `select` or `textarea` can take it. Leave it out for a
     * control that names itself: a group, or a button, whose own text the label would replace.
     */
    for?: string;
    description?: string;
    /**
     * `form` puts the label in a column beside the control, the description beneath the control.
     * `inline` is a list of settings: the label with its description after it at the start of the
     * row, the control at the end, a rule beneath each row.
     */
    layout?: 'form' | 'inline';
    /** Receives the `aria-describedby` to spread onto the control. */
    control: Snippet<[{ 'aria-describedby': string | undefined }]>;
  }

  let { label, for: controlId, description, layout = 'form', control }: Props = $props();

  const uid = $props.id();
  const descriptionId = `${uid}-description`;
  const aria = $derived({ 'aria-describedby': description ? descriptionId : undefined });
</script>

{#if layout === 'inline'}
  <div class="row inline">
    <span class="name inline-name">
      {#if controlId}
        <label for={controlId}>{label}</label>
      {:else}
        <span>{label}</span>
      {/if}
      {#if description}
        <span id={descriptionId} class="description">{description}</span>
      {/if}
    </span>
    {@render control(aria)}
  </div>
{:else}
  <div class="row">
    <div class="name">
      <Label for={controlId}>{label}</Label>
    </div>
    <div class="field">
      {@render control(aria)}
      {#if description}
        <p id={descriptionId} class="description">{description}</p>
      {/if}
    </div>
  </div>
{/if}

<style>
  @layer components {
    .row {
      display: grid;
      grid-template-columns: var(--size-form-label) minmax(0, 1fr);
      align-items: start;
      gap: var(--space-3) var(--space-5);
      max-inline-size: var(--size-form-max);
    }

    /* The label and the first line of the control share one control-height line. */
    .name {
      display: flex;
      align-items: center;
      min-block-size: var(--size-control);
    }

    .field {
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: flex-start;
      gap: var(--space-2);
      min-inline-size: 0;
      min-block-size: var(--size-control);
    }

    .description {
      color: var(--muted-foreground);
      font-size: var(--text-small);
    }

    .row.inline {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-6);
      max-inline-size: none;
      min-block-size: var(--size-stat-row);
      border-block-end: var(--size-line) solid var(--border);
      font-size: var(--text-body);
      color: var(--foreground);
    }

    .row.inline:first-child {
      border-block-start: var(--size-line) solid var(--border);
    }

    .inline-name {
      align-items: baseline;
      gap: var(--space-3);
      min-block-size: 0;
      min-inline-size: 0;
    }
  }
</style>
