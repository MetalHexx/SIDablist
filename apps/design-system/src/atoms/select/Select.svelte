<script module lang="ts">
  export interface SelectOption {
    value: string;
    label: string;
  }
</script>

<script lang="ts">
  interface Props {
    options: readonly SelectOption[];
    value?: string;
    id?: string;
    disabled?: boolean;
    'aria-label'?: string;
    'aria-labelledby'?: string;
    /** Called with the chosen option's value. */
    onchange?: (value: string) => void;
  }

  let { options, value = $bindable(), onchange, ...rest }: Props = $props();
</script>

<select
  {...rest}
  bind:value
  class="select"
  onchange={(event) => onchange?.(event.currentTarget.value)}
>
  {#each options as option (option.value)}
    <option value={option.value}>{option.label}</option>
  {/each}
</select>

<style>
  @layer components {
    .select {
      inline-size: 100%;
      max-inline-size: var(--size-field-max);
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

    .select:focus-visible {
      border-color: var(--ring);
    }

    .select:disabled {
      opacity: 0.5;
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

      .select::picker-icon {
        color: var(--muted-foreground);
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

      .select option::checkmark {
        order: 1;
        margin-inline-start: auto;
        color: var(--muted-foreground);
      }
    }
  }
</style>
