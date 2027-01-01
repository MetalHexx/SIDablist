<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { wireTooltipRegion, type RegionTip } from './region.js';

  /**
   * One tooltip for every trigger inside a crowded region, so that hundreds of controls can have
   * tips without hundreds of hidden elements. A trigger is the closest element with `data-tip` (the
   * text), `data-tip-keys` (optional, drawn muted after it) and `data-tip-cut` (optional: show only
   * when the element's text is cut short). A focused element that is no trigger offers the cut text
   * inside it.
   *
   * It sets no `aria-describedby`: every trigger brings its own accessible name. Everywhere but in a
   * crowded region, `Tooltip` stays the choice.
   */
  interface Props {
    children: Snippet;
  }

  let { children }: Props = $props();

  let content = $state.raw<RegionTip>({ text: '' });

  const wire: Attachment<HTMLElement> = (tip) => {
    const region = tip.previousElementSibling;
    if (region instanceof HTMLElement) {
      return wireTooltipRegion(region, tip, (next) => (content = next));
    }
  };
</script>

<div class="region">
  {@render children()}
</div>
<div class="tooltip" role="tooltip" popover="hint" {@attach wire}>
  {content.text}
  {#if content.keys}<span class="keys">{content.keys}</span>{/if}
</div>

<style>
  @layer components {
    .region {
      display: contents;
    }

    .tooltip {
      position-area: block-end;
      position-try-fallbacks: flip-block;
      inset: auto;
      margin: var(--space-2);
      inline-size: max-content;
      max-inline-size: var(--size-field-max);
      padding: var(--space-1) var(--space-3);
      border: var(--size-line) solid var(--border);
      border-radius: var(--radius-md);
      background: var(--popover);
      color: var(--popover-foreground);
      box-shadow: var(--shadow-md);
      font-size: var(--text-small);
      pointer-events: none;
    }

    .keys {
      margin-inline-start: var(--space-2);
      color: var(--muted-foreground);
    }
  }
</style>
