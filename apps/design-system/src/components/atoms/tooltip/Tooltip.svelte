<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { wireTooltip } from './wire.js';

  interface Props {
    text: string;
    /** The id of the trigger element, when it is rendered elsewhere. */
    for?: string;
    /** The trigger, when rendered here: spread `describedby` onto the element that should be described. */
    children?: Snippet<[{ 'aria-describedby': string }]>;
  }

  let { text, for: triggerId, children }: Props = $props();

  const uid = $props.id();
  const tipId = `${uid}-tip`;
  const wrapperId = `${uid}-trigger`;

  const wire: Attachment<HTMLElement> = (tip) => {
    const trigger = triggerId ? document.getElementById(triggerId) : tip.previousElementSibling;
    if (trigger instanceof HTMLElement) return wireTooltip(tip, trigger, { describe: !!triggerId });
  };
</script>

{#if children}
  <span id={wrapperId} class="trigger">
    {@render children({ 'aria-describedby': tipId })}
  </span>
{/if}
<div id={tipId} class="tooltip" role="tooltip" popover="hint" {@attach wire}>{text}</div>

<style>
  @layer components {
    .trigger {
      display: inline-flex;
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
  }
</style>
