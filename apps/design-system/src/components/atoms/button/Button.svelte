<script module lang="ts">
  export type ButtonVariant =
    'default' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'toggle' | 'plain';
  export type ButtonSize = 'default' | 'sm' | 'icon' | 'icon-sm';
  export type ButtonFill = 'inline' | 'both';
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLButtonAttributes, 'children' | 'class'> {
    variant?: ButtonVariant;
    size?: ButtonSize;
    /** Makes it a toggle button: sets `aria-pressed`. */
    pressed?: boolean;
    /** On a pressed `toggle`: it is on, but not taking full effect. */
    dimmed?: boolean;
    /** Takes the width it is given (`inline`), or its width and height (`both`). */
    fill?: ButtonFill;
    /** Draws the text in capitals; the text itself, and so the name, keeps its case. */
    caps?: boolean;
    children?: Snippet;
  }

  let {
    variant = 'default',
    size = 'default',
    type = 'button',
    pressed,
    dimmed = false,
    fill,
    caps = false,
    children,
    ...rest
  }: Props = $props();
</script>

<button
  {...rest}
  {type}
  class="button"
  data-variant={variant}
  data-size={size}
  data-dimmed={dimmed || undefined}
  data-fill={fill}
  data-caps={caps || undefined}
  aria-pressed={pressed}
>
  {@render children?.()}
</button>

<style>
  @layer components {
    .button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: var(--space-2);
      block-size: var(--size-control);
      padding-inline: var(--space-4);
      border: var(--size-line) solid transparent;
      border-radius: var(--radius-md);
      font-size: var(--text-control);
      font-weight: var(--weight-medium);
      white-space: nowrap;
      transition:
        background-color var(--motion-fast),
        border-color var(--motion-fast),
        color var(--motion-fast),
        opacity var(--motion-fast);
    }

    .button:disabled {
      opacity: 0.5;
    }

    .button[data-size='sm'] {
      block-size: var(--size-control-sm);
      padding-inline: var(--space-3);
      font-size: var(--text-small);
    }

    .button[data-size='icon'] {
      inline-size: var(--size-control);
      padding: 0;
    }

    .button[data-size='icon-sm'] {
      inline-size: var(--size-control-sm);
      block-size: var(--size-control-sm);
      padding: 0;
    }

    /* After the sizes, which these override. */
    .button[data-fill] {
      min-inline-size: 0;
      inline-size: 100%;
    }

    .button[data-fill='both'] {
      block-size: 100%;
    }

    .button[data-caps] {
      letter-spacing: var(--tracking-caps);
      text-transform: uppercase;
    }

    .button[data-variant='default'] {
      background: var(--primary);
      color: var(--primary-foreground);
      box-shadow: var(--shadow-xs);
    }

    .button[data-variant='default']:hover:not(:disabled) {
      opacity: 0.9;
    }

    .button[data-variant='secondary'] {
      background: var(--secondary);
      color: var(--secondary-foreground);
    }

    .button[data-variant='secondary']:hover:not(:disabled) {
      opacity: 0.8;
    }

    .button[data-variant='outline'] {
      background: var(--field);
      border-color: var(--input);
      color: var(--foreground);
      box-shadow: var(--shadow-xs);
    }

    .button[data-variant='ghost'] {
      color: var(--muted-foreground);
    }

    .button[data-variant='outline']:hover:not(:disabled),
    .button[data-variant='ghost']:hover:not(:disabled),
    .button[aria-pressed='true'][data-variant]:where(:not([data-variant='toggle'])) {
      background: var(--accent);
      color: var(--accent-foreground);
    }

    .button[aria-pressed='true'][data-variant]:where(:not([data-variant='toggle'])) {
      border-color: var(--input);
    }

    .button[data-variant='destructive'] {
      background: var(--destructive);
      color: var(--destructive-foreground);
    }

    .button[data-variant='destructive']:hover:not(:disabled) {
      opacity: 0.9;
    }

    .button[data-variant='toggle'] {
      background: var(--secondary);
      color: var(--muted-foreground);
    }

    .button[data-variant='toggle']:where(:not([aria-pressed='true'])):hover:not(:disabled) {
      color: var(--foreground);
    }

    .button[data-variant='toggle'][aria-pressed='true'] {
      background: var(--primary);
      color: var(--primary-foreground);
      font-weight: var(--weight-strong);
    }

    .button[data-variant='toggle'][aria-pressed='true'][data-dimmed] {
      background: var(--muted-foreground);
    }

    .button[data-variant='plain'] {
      border-radius: var(--radius-sm);
      color: inherit;
    }

    .button[data-variant='plain']:hover:not(:disabled) {
      background: var(--shade);
    }
  }
</style>
