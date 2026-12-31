<script lang="ts">
  import type { Snippet } from 'svelte';
  import ResizeGrip from '../../atoms/resize-grip/ResizeGrip.svelte';
  import PanelFoldedBar from '../../molecules/panel-folded-bar/PanelFoldedBar.svelte';
  import PanelHeader, { type PanelEdge } from '../../molecules/panel-header/PanelHeader.svelte';

  interface Props {
    /** The window edge the panel is docked to; its resize grip sits on the opposite, inner side. */
    edge: PanelEdge;
    title: string;
    open: boolean;
    /** The open size along the docked axis: width for left and right, height for bottom. */
    size: number;
    min: number;
    max: number;
    ontoggle: () => void;
    /** Called with the clamped size while dragging (`final` false) and when the drag or key press ends. */
    onresize?: (size: number, final: boolean) => void;
    /** Controls in the header, beside the title. */
    tools?: Snippet | undefined;
    /** Controls in the header, placed before the fold button. */
    actions?: Snippet | undefined;
    /** Stays mounted while the panel is folded, only hidden. */
    children?: Snippet;
  }

  let { edge, title, open, size, min, max, ontoggle, onresize, tools, actions, children }: Props =
    $props();

  const clamp = (n: number) => Math.min(max, Math.max(min, n));

  // The grip reports a position that grows toward the right or bottom. A right or bottom panel
  // grows the other way, so it is handed the mirrored value and mirrors what comes back.
  const mirrored = $derived(edge !== 'left');
  const gripValue = $derived(mirrored ? min + max - clamp(size) : clamp(size));

  function resize(next: number, final: boolean) {
    onresize?.(clamp(mirrored ? min + max - next : next), final);
  }
</script>

<section
  class="panel"
  data-edge={edge}
  data-open={open ? '' : undefined}
  aria-label={title}
  style:--panel-size={open ? `${clamp(size)}px` : undefined}
>
  {#if !open}
    <PanelFoldedBar {title} {edge} onopen={ontoggle} />
  {/if}
  <div class="body" hidden={!open}>
    {#if open}
      <PanelHeader {title} {edge} {open} {ontoggle} {tools} {actions} />
    {/if}
    <div class="content">
      {@render children?.()}
    </div>
  </div>
  {#if open}
    <div class="grip">
      <ResizeGrip
        orientation={edge === 'bottom' ? 'horizontal' : 'vertical'}
        value={gripValue}
        {min}
        {max}
        label={`Resize ${title}`}
        onresize={resize}
      />
    </div>
  {/if}
</section>

<style>
  @layer components {
    .panel {
      display: flex;
      min-inline-size: 0;
      min-block-size: 0;
      background: var(--card);
    }

    .panel[data-edge='left'],
    .panel[data-edge='right'] {
      flex-direction: row;
      block-size: 100%;
    }

    .panel[data-edge='bottom'] {
      flex-direction: column;
      inline-size: 100%;
    }

    .panel[data-edge='left'][data-open],
    .panel[data-edge='right'][data-open] {
      inline-size: var(--panel-size);
    }

    .panel[data-edge='bottom'][data-open] {
      block-size: var(--panel-size);
    }

    .body {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-inline-size: 0;
      min-block-size: 0;
    }

    /* Child combinators throughout: a panel may hold another panel docked to a different edge. */
    .panel[data-edge='left'] > .body {
      border-inline-end: var(--size-line) solid var(--border);
    }

    .panel[data-edge='right'] > .body {
      border-inline-start: var(--size-line) solid var(--border);
    }

    .panel[data-edge='bottom'] > .body {
      border-block-start: var(--size-line) solid var(--border);
    }

    .content {
      flex: 1;
      min-inline-size: 0;
      min-block-size: 0;
      overflow: auto;
    }

    /* The grip takes no layout space: it lies over the panel's border line, at its full grab width. */
    .grip {
      position: relative;
      z-index: 1;
      display: flex;
      flex: none;
    }

    .panel[data-edge='left'] > .grip,
    .panel[data-edge='right'] > .grip {
      margin-inline: calc(var(--size-grip) / -2);
    }

    .panel[data-edge='bottom'] > .grip {
      margin-block: calc(var(--size-grip) / -2);
    }

    .panel[data-edge='left'] > .grip {
      order: 1;
    }

    .panel[data-edge='right'] > .grip,
    .panel[data-edge='bottom'] > .grip {
      order: -1;
    }
  }
</style>
