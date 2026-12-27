<script module lang="ts">
  export type BadgeVariant =
    'default' | 'secondary' | 'outline' | 'ok' | 'warning' | 'destructive' | 'missing';
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    variant?: BadgeVariant;
    children?: Snippet;
  }

  let { variant = 'default', children }: Props = $props();

  const hasDot = $derived(variant === 'ok' || variant === 'warning' || variant === 'missing');
</script>

<span class="badge" data-variant={variant}>
  {#if hasDot}<span class="dot" aria-hidden="true"></span>{/if}
  {@render children?.()}
</span>

<style>
  @layer components {
    .badge {
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
      flex: none;
      block-size: var(--size-badge);
      padding-inline: var(--space-2);
      border: var(--size-line) solid transparent;
      border-radius: var(--radius-md);
      font-size: var(--text-caption);
      font-weight: var(--weight-medium);
      white-space: nowrap;
    }

    .badge[data-variant='default'] {
      background: var(--primary);
      color: var(--primary-foreground);
    }

    .badge[data-variant='secondary'] {
      background: var(--secondary);
      color: var(--secondary-foreground);
    }

    .badge[data-variant='destructive'] {
      background: var(--destructive);
      color: var(--destructive-foreground);
    }

    .badge[data-variant='outline'],
    .badge[data-variant='ok'],
    .badge[data-variant='warning'] {
      border-color: var(--border);
      color: var(--foreground);
    }

    .badge[data-variant='missing'] {
      border-style: dashed;
      border-color: var(--border);
      color: var(--muted-foreground);
    }

    .dot {
      inline-size: var(--size-dot);
      block-size: var(--size-dot);
      border-radius: 50%;
      background: currentcolor;
      flex: none;
    }

    .badge[data-variant='ok'] .dot {
      background: var(--ok);
    }

    .badge[data-variant='warning'] .dot {
      background: var(--warning);
    }

    .badge[data-variant='missing'] .dot {
      background: transparent;
      box-shadow: inset 0 0 0 var(--size-line) currentcolor;
    }
  }
</style>
