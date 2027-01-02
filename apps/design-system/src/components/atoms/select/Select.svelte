<script module lang="ts">
  export interface SelectOption {
    value: string;
    label: string;
    /** Cannot be chosen from the list; it may still be the current value. */
    disabled?: boolean;
  }
</script>

<script lang="ts">
  import Icon from '../icon/Icon.svelte';

  interface Props {
    options: readonly SelectOption[];
    value?: string;
    id?: string;
    disabled?: boolean;
    'aria-label'?: string;
    'aria-labelledby'?: string;
    size?: 'default' | 'sm';
    /** `unset`: nothing is chosen yet. `missing`: what was chosen is not there. */
    tone?: 'default' | 'unset' | 'missing';
    /** `-1` where something around it is the one tab stop. */
    tabindex?: number;
    /** Called with the chosen option's value. */
    onchange?: (value: string) => void;
    /** Any `data-*` attribute is set on the `<select>`. */
    [attribute: `data-${string}`]: unknown;
  }

  let {
    options,
    value = $bindable(),
    size = 'default',
    tone = 'default',
    onchange,
    ...rest
  }: Props = $props();
</script>

<!-- One shape for every tone: a replaced <select> would drop its focus. -->
<span class="wrap" data-size={size} data-tone={tone}>
  <span class="warning" hidden={tone !== 'missing'}><Icon name="warning" /></span>
  <select
    {...rest}
    bind:value
    class="select"
    onchange={(event) => onchange?.(event.currentTarget.value)}
  >
    {#each options as option (option.value)}
      <option value={option.value} disabled={option.disabled}>{option.label}</option>
    {/each}
  </select>
</span>

<style>
  @layer components {
    .wrap {
      position: relative;
      display: flex;
      inline-size: 100%;
      max-inline-size: var(--size-field-max);
    }

    .select {
      inline-size: 100%;
      min-inline-size: 0;
      block-size: var(--size-control);
      padding-inline: var(--space-3);
      background: var(--field);
      color: var(--foreground);
      border: var(--size-line) solid var(--input);
      border-radius: var(--radius-md);
      box-shadow: var(--shadow-xs);
      font-size: var(--text-control);
      transition:
        border-color var(--motion-fast),
        box-shadow var(--motion-fast);
    }

    .warning {
      position: absolute;
      inset-block: 0;
      inset-inline-start: var(--space-3);
      display: flex;
      align-items: center;
      color: var(--missing);
      pointer-events: none;

      --icon-size: var(--size-icon-sm);
    }

    .select:disabled,
    .warning:has(+ .select:disabled) {
      opacity: 0.5;
    }

    /* The least height too: a customizable select has one of its own, above this size. */
    .wrap[data-size='sm'] > .select {
      block-size: var(--size-control-sm);
      min-block-size: var(--size-control-sm);
    }

    .wrap[data-tone='unset'] > .select {
      border-style: dashed;
      color: var(--muted-foreground);
    }

    .wrap[data-tone='missing'] > .select {
      padding-inline-start: calc(var(--space-3) + var(--size-icon-sm) + var(--space-2));
      border-style: dashed;
      border-color: var(--missing);
    }

    /* After the tones, so a focused select shows the ring color whatever its tone. */
    .wrap > .select:focus-visible {
      border-color: var(--ring);
    }

    @supports (appearance: base-select) {
      .select,
      .select::picker(select) {
        appearance: base-select;
      }

      .select {
        display: flex;
        align-items: center;
        gap: var(--space-2);
      }

      /* A chevron, as every other opener has, in place of the browser's triangle. */
      .select::picker-icon {
        content: '';
        flex: none;
        inline-size: var(--space-1);
        block-size: var(--space-1);
        margin-inline-end: var(--space-0);
        border: solid var(--muted-foreground);
        border-width: 0 var(--size-line) var(--size-line) 0;
        translate: 0 -25%;
        rotate: 45deg;
      }

      .select::picker(select) {
        margin-block: var(--space-1);
        padding: var(--space-1);
        background: var(--popover);
        color: var(--popover-foreground);
        border: var(--size-line) solid var(--border);
        border-radius: var(--radius-md);
        box-shadow: var(--shadow-md);
      }

      .select option {
        min-block-size: var(--size-control-sm);
        padding-inline: var(--space-3) var(--space-4);
        border-radius: var(--radius-sm);
        font-size: var(--text-control);
      }

      .select option:hover,
      .select option:focus-visible {
        background: var(--accent);
        color: var(--accent-foreground);
        outline: none;
      }

      .select option:checked {
        font-weight: var(--weight-medium);
      }

      .select option:disabled,
      .select option:disabled:hover {
        background: transparent;
        color: var(--dimmed-foreground);
      }

      .select option::checkmark {
        order: 1;
        margin-inline-start: auto;
        color: var(--muted-foreground);
      }
    }
  }
</style>
