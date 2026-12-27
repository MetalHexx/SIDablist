<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    selected?: boolean;
    disabled?: boolean;
    /** Whether the select button is the list's tab stop (`tabindex` 0) or reached by arrows (-1). */
    focusable: boolean;
    /** The select button, so the list can move focus to it. */
    buttonRef?: HTMLButtonElement | null;
    /** Controls before the select button, as siblings of it. */
    leading?: Snippet;
    /** Controls after the select button, as siblings of it, such as a switch. */
    trailing?: Snippet;
    /** The select button's content. */
    children: Snippet;
    onselect: () => void;
  }

  let {
    selected = false,
    disabled = false,
    focusable,
    buttonRef = $bindable(null),
    leading,
    trailing,
    children,
    onselect,
  }: Props = $props();
</script>

<li class="row" data-selected={selected ? '' : undefined}>
  {@render leading?.()}
  <button
    {@attach (button) => {
      buttonRef = button;
      return () => {
        buttonRef = null;
      };
    }}
    class="select"
    type="button"
    {disabled}
    tabindex={focusable ? 0 : -1}
    aria-current={selected ? 'true' : undefined}
    onclick={onselect}
  >
    {@render children()}
  </button>
  {@render trailing?.()}
</li>

<style>
  @layer components {
    .row {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      min-block-size: var(--size-row);
      padding-inline: var(--space-4);
      border-block-end: var(--size-line) solid var(--border);
      transition: background-color var(--motion-fast);
    }

    .row:hover,
    .row[data-selected] {
      background: var(--accent);
    }

    .select {
      display: flex;
      flex: 1;
      flex-direction: column;
      align-items: flex-start;
      justify-content: center;
      align-self: stretch;
      min-inline-size: 0;
      color: var(--foreground);
      text-align: start;
    }

    .select:disabled {
      opacity: 0.5;
    }
  }
</style>
