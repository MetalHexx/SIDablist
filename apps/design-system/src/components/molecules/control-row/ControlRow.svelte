<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    label: string;
    /**
     * The id of the control, which the `control` snippet must put on the element, so the label names
     * it and a press on the label reaches it. Leave it out for a control that names itself.
     */
    for?: string;
    /** A short hint after the label. */
    description?: string;
    /** The control at the row's end. Receives the `aria-describedby` to spread onto it. */
    control: Snippet<[{ 'aria-describedby': string | undefined }]>;
  }

  let { label, for: controlId, description, control }: Props = $props();

  const uid = $props.id();
  const descriptionId = `${uid}-description`;
</script>

<div class="row">
  <span class="name">
    {#if controlId}
      <label for={controlId}>{label}</label>
    {:else}
      <span>{label}</span>
    {/if}
    {#if description}
      <span id={descriptionId} class="description">{description}</span>
    {/if}
  </span>
  {@render control({ 'aria-describedby': description ? descriptionId : undefined })}
</div>

<style>
  @layer components {
    .row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-6);
      min-block-size: var(--size-stat-row);
      border-block-end: var(--size-line) solid var(--border);
      font-size: var(--text-body);
      color: var(--foreground);
    }

    .row:first-child {
      border-block-start: var(--size-line) solid var(--border);
    }

    .name {
      display: flex;
      align-items: baseline;
      gap: var(--space-3);
      min-inline-size: 0;
    }

    .description {
      color: var(--muted-foreground);
      font-size: var(--text-small);
    }
  }
</style>
