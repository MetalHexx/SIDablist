<script lang="ts">
  import Button, {
    type ButtonFill,
    type ButtonSize,
    type ButtonVariant,
  } from '../button/Button.svelte';
  import Icon, { type IconName } from '../icon/Icon.svelte';
  import Tooltip from '../tooltip/Tooltip.svelte';

  interface Props {
    /** The accessible name; a button with only an icon has no other. */
    label: string;
    icon: IconName;
    variant?: ButtonVariant;
    size?: ButtonSize;
    /** Text shown in a tooltip on hover and focus. */
    tooltip?: string;
    disabled?: boolean;
    pressed?: boolean;
    /** On a pressed `toggle`: it is on, but not taking full effect. */
    dimmed?: boolean;
    fill?: ButtonFill;
    tabindex?: number;
    onclick?: (event: MouseEvent) => void;
    /** Any `data-*` attribute is set on the button. */
    [attribute: `data-${string}`]: unknown;
  }

  let { label, icon, variant = 'ghost', size = 'icon', tooltip, ...rest }: Props = $props();

  const id = $props.id();
</script>

<Button {...rest} {id} {variant} {size} aria-label={label}>
  <Icon name={icon} />
</Button>
{#if tooltip}
  <Tooltip for={id} text={tooltip} />
{/if}
