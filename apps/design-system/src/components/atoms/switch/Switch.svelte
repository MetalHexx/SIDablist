<script lang="ts">
  interface Props {
    checked?: boolean;
    disabled?: boolean;
    /** The accessible name, when no visible label exists. */
    label?: string;
    /** The id of the element that names the switch. */
    labelledby?: string;
    id?: string;
    /** The id of the text that says more about the switch. */
    'aria-describedby'?: string | undefined;
    onchange?: (checked: boolean) => void;
    /** Any `data-*` attribute is set on the switch. */
    [attribute: `data-${string}`]: unknown;
  }

  let {
    checked = $bindable(false),
    disabled = false,
    label,
    labelledby,
    id,
    'aria-describedby': describedby,
    onchange,
    ...data
  }: Props = $props();

  function toggle() {
    checked = !checked;
    onchange?.(checked);
  }
</script>

<button
  {...data}
  {id}
  {disabled}
  class="switch"
  type="button"
  role="switch"
  aria-checked={checked}
  aria-label={label}
  aria-labelledby={labelledby}
  aria-describedby={describedby}
  onclick={toggle}
></button>

<style>
  @layer components {
    .switch {
      position: relative;
      flex: none;
      inline-size: var(--size-switch-w);
      block-size: var(--size-switch-h);
      border: var(--size-line) solid transparent;
      border-radius: var(--radius-pill);
      background: var(--switch-off);
      box-shadow: var(--shadow-xs);
      transition: background-color var(--motion-base);
    }

    .switch::after {
      content: '';
      position: absolute;
      inset-block-start: 50%;
      inset-inline-start: var(--size-line);
      inline-size: calc(var(--size-switch-h) - var(--space-1));
      block-size: calc(var(--size-switch-h) - var(--space-1));
      border-radius: 50%;
      background: var(--switch-thumb);
      transform: translateY(-50%);
      transition:
        transform var(--motion-base),
        background-color var(--motion-base);
    }

    .switch[aria-checked='true'] {
      background: var(--primary);
    }

    .switch[aria-checked='true']::after {
      background: var(--switch-thumb-on);
      transform: translate(calc(var(--size-switch-w) - var(--size-switch-h)), -50%);
    }

    .switch:disabled {
      opacity: 0.5;
    }
  }
</style>
