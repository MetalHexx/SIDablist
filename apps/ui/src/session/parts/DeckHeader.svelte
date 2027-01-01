<script lang="ts">
  import { keyLabel, type Platform } from '@live-sid/core';
  import { IconButton } from '@live-sid/design-system';

  interface Props {
    /** The deck's own, which it keeps wherever it moves. */
    number: number;
    /** The add button's permanent name. */
    control: string;
    platform: Platform;
    onaddtrack: () => void;
  }

  let { number, control, platform, onaddtrack }: Props = $props();
</script>

<!-- The selected ring is the grid's. -->
<div class="header">
  <span class="name">Deck {number}</span>
  <span class="add">
    <IconButton
      variant="plain"
      size="icon-sm"
      fill="both"
      tabindex={-1}
      label="Add track"
      icon="plus"
      data-control={control}
      data-tip="Add track"
      data-tip-keys={keyLabel('track.add', platform)}
      onclick={() => onaddtrack()}
    />
  </span>
</div>

<style>
  @layer components {
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-1);
      inline-size: 100%;
      block-size: var(--size-fold-bar);
      min-inline-size: 0;
      padding-inline: var(--space-3) var(--space-0);
      background: var(--muted);
      color: var(--foreground);
      cursor: grab;
    }

    .name {
      min-inline-size: 0;
      overflow: hidden;
      font-size: var(--text-label);
      font-weight: var(--weight-strong);
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .add {
      --icon-size: var(--size-icon-sm);

      display: flex;
      flex: none;
      inline-size: var(--size-control-sm);
      block-size: var(--space-7);
      color: var(--muted-foreground);
    }
  }
</style>
