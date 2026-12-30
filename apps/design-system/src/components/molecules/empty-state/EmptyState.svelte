<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon, { type IconName } from '../../atoms/icon/Icon.svelte';

  interface Props {
    icon: IconName;
    title: string;
    description?: string | undefined;
    /** The call to action, usually a Button. */
    action?: Snippet;
  }

  let { icon, title, description, action }: Props = $props();
</script>

<div class="empty">
  <span class="glyph"><Icon name={icon} /></span>
  <p class="title">{title}</p>
  {#if description}
    <p class="description">{description}</p>
  {/if}
  {#if action}
    <div class="action">{@render action()}</div>
  {/if}
</div>

<style>
  @layer components {
    .empty {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: var(--space-2);
      inline-size: 100%;
      block-size: 100%;
      min-inline-size: 0;
      min-block-size: 0;
      padding: var(--space-6);
      text-align: center;
    }

    .glyph {
      display: grid;
      place-items: center;
      inline-size: var(--size-empty-glyph);
      block-size: var(--size-empty-glyph);
      margin-block-end: var(--space-2);
      border-radius: var(--radius-pill);
      background: var(--muted);
      color: var(--foreground);

      --icon-size: var(--size-icon-lg);
    }

    .title {
      font-size: var(--text-title);
      font-weight: var(--weight-medium);
      color: var(--foreground);
    }

    .description {
      font-size: var(--text-body);
      color: var(--muted-foreground);
    }

    .action {
      margin-block-start: var(--space-3);
    }
  }
</style>
