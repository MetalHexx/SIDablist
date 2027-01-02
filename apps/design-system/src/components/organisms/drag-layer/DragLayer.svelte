<script lang="ts">
  import type { Attachment } from 'svelte/attachments';

  /**
   * Draws what is being carried, over the whole window. Mount it for as long as a drag runs: it
   * takes the pointer from everything beneath it, and so decides the cursor.
   */
  interface Props {
    /** The pointer, in window coordinates. */
    x: number;
    y: number;
    /** What releasing would do. */
    effect?: 'move' | 'copy' | 'refused';
    /** What is carried, on one line. */
    label: string;
    /** How many more are carried with it. */
    more?: number | undefined;
    /** A swatch place to wear. */
    swatch?: number | null;
  }

  let { x, y, effect = 'move', label, more, swatch = null }: Props = $props();

  // The top layer, so that no z-index is needed.
  const show: Attachment<HTMLElement> = (node) => node.showPopover();
</script>

<div {@attach show} class="layer" popover="manual" aria-hidden="true" data-effect={effect}>
  <div
    class="ghost"
    data-swatch={swatch ?? undefined}
    style:--drag-x="{x}px"
    style:--drag-y="{y}px"
  >
    <span class="label">{label}</span>
    {#if more}<span class="more">+{more}</span>{/if}
  </div>
</div>

<style>
  /* They move every frame of a drag: not inherited, so that only the ghost is restyled. */
  @property --drag-x {
    syntax: '<length>';
    inherits: false;
    initial-value: 0;
  }

  @property --drag-y {
    syntax: '<length>';
    inherits: false;
    initial-value: 0;
  }

  @layer components {
    /* The whole window, without the box the browser gives a popover. */
    .layer {
      inset: 0;
      inline-size: 100%;
      block-size: 100%;
      max-inline-size: none;
      max-block-size: none;
      margin: 0;
      padding: 0;
      overflow: clip;
      border: 0;
      background: transparent;
      cursor: grabbing;
    }

    .layer[data-effect='copy'] {
      cursor: copy;
    }

    .layer[data-effect='refused'] {
      cursor: not-allowed;
    }

    .ghost {
      position: absolute;
      inset-block-start: calc(var(--drag-y) + var(--space-3));
      inset-inline-start: calc(var(--drag-x) + var(--space-3));
      display: flex;
      align-items: center;
      gap: var(--space-3);

      /* Or it would be squeezed as it nears the window's edge. */
      inline-size: max-content;
      max-inline-size: var(--size-field-max);
      block-size: var(--size-control);
      padding-inline: var(--space-3);
      border: var(--size-line) solid var(--border);
      border-radius: var(--radius-md);
      background: var(--popover);
      color: var(--popover-foreground);
      box-shadow: var(--shadow-md);
      font-size: var(--text-control);
      white-space: nowrap;
    }

    .ghost[data-swatch] {
      background: var(--swatch);
      color: var(--swatch-foreground);
    }

    .layer[data-effect='refused'] .ghost {
      opacity: 0.5;
    }

    .label {
      min-inline-size: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .more {
      flex: none;
      font-weight: var(--weight-strong);
    }
  }
</style>
