<script module lang="ts">
  export type ButtonVariant = 'default' | 'secondary' | 'outline' | 'ghost' | 'destructive';
  export type ButtonSize = 'default' | 'sm' | 'icon';
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';

  interface Props extends Omit<HTMLButtonAttributes, 'children' | 'class'> {
    variant?: ButtonVariant;
    size?: ButtonSize;
    /** Makes it a toggle button: sets `aria-pressed`. */
    pressed?: boolean;
    children?: Snippet;
  }

  let {
    variant = 'default',
    size = 'default',
    type = 'button',
    pressed,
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
    .button[aria-pressed='true'][data-variant] {
      background: var(--accent);
      color: var(--accent-foreground);
    }

    .button[aria-pressed='true'][data-variant] {
      border-color: var(--input);
    }

    .button[data-variant='destructive'] {
      background: var(--destructive);
      color: var(--destructive-foreground);
    }

    .button[data-variant='destructive']:hover:not(:disabled) {
      opacity: 0.9;
    }
  }
</style>
