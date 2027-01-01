<script lang="ts">
  import { untrack } from 'svelte';
  import { keyLabel, type Platform } from '@live-sid/core';
  import { TRACK_NAME_MAX } from '@live-sid/core/set';
  import { IconButton, TextField } from '@live-sid/design-system';

  interface Props {
    name: string;
    /** A swatch place. */
    color: number;
    renaming: boolean;
    /** The fold button's permanent name. */
    control: string;
    platform: Platform;
    onfold: () => void;
    onrenamestart: () => void;
    /** The renaming is over: the name to keep, or null when it was given up. */
    onrename: (name: string | null) => void;
  }

  let { name, color, renaming, control, platform, onfold, onrenamestart, onrename }: Props =
    $props();

  // The name as renaming began: a change to it meanwhile does not overwrite what is being typed.
  let draft = $derived(renaming ? untrack(() => name) : '');
  /** This renaming has reported its end: the field can still lose focus afterwards. */
  let over = false;

  /** Takes the field as it mounts, which starts a renaming. */
  function start(field: ReturnType<typeof TextField> | null | undefined): void {
    if (!field) return;
    over = false;
    field.focus();
  }

  function finish(kept: string | null): void {
    if (over) return;
    over = true;
    onrename(kept);
  }

  function onkeydown(event: KeyboardEvent): void {
    // Enter and Escape also end an input method's composition, which is not the end of renaming.
    if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    event.preventDefault();
    event.stopPropagation();
    finish(event.key === 'Enter' ? draft : null);
  }
</script>

<!-- The selected ring and the resize grip are the grid's. -->
<div class="header" data-swatch={color}>
  {#if renaming}
    <!-- A field that goes because renaming ended loses focus too, which keeps nothing. -->
    <span class="rename" onfocusout={() => renaming && finish(draft)}>
      <TextField
        bind:this={() => undefined, start}
        bind:value={draft}
        maxlength={TRACK_NAME_MAX}
        aria-label="Track name"
        {onkeydown}
      />
    </span>
  {:else}
    <span
      class="name"
      role="presentation"
      data-tip={name}
      data-tip-cut
      ondblclick={() => onrenamestart()}
    >
      {name}
    </span>
    <span class="fold">
      <IconButton
        variant="plain"
        size="icon-sm"
        fill="both"
        tabindex={-1}
        label="Fold"
        icon="chevron-left"
        data-control={control}
        data-tip="Fold"
        data-tip-keys={keyLabel('track.fold', platform)}
        onclick={() => onfold()}
      />
    </span>
  {/if}
</div>

<style>
  @layer components {
    .header {
      display: flex;
      align-items: center;
      gap: var(--space-1);
      inline-size: 100%;
      block-size: var(--size-panel-head);
      min-inline-size: 0;

      /* The end is the grid's resize grip. */
      padding-inline: var(--space-3) var(--size-grip);
      border-inline-end: var(--size-line) solid var(--border);
      background: var(--swatch);
      color: var(--swatch-foreground);
      cursor: grab;
    }

    .header:has(.rename) {
      padding-inline-start: var(--space-1);
    }

    .name {
      flex: 1;
      min-inline-size: 0;
      overflow: hidden;
      font-size: var(--text-label);
      font-weight: var(--weight-strong);
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .fold {
      --icon-size: var(--size-icon-sm);

      display: flex;
      flex: none;
      inline-size: calc(var(--size-control-sm) - var(--space-1));
      block-size: var(--space-7);
      margin-inline-end: calc(-1 * var(--space-0));
      opacity: 0.6;
    }

    .fold:hover {
      opacity: 1;
    }

    .rename {
      --field-height: var(--size-control-sm);
      --field-max-inline-size: none;
      --field-padding-start: var(--space-1);

      /* No outline outside the field, which the header has no room for: its border shows focus. */
      --size-ring: initial;

      display: flex;
      flex: 1;
      min-inline-size: 0;
      border-radius: var(--radius-md);

      /* The field is nearly clear, and its text is the theme's, which does not read on a swatch. */
      background: var(--swatch-tint);
      color: var(--foreground);
    }
  }
</style>
