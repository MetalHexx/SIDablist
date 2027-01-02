<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import WaitingGlow from './WaitingGlow.svelte';

  const { Story } = defineMeta({
    title: 'Session/WaitingGlow',
    component: WaitingGlow,
    args: { since: performance.now() },
    render: stage,
  });
</script>

<!-- An outline-only glow goes on a surface filled with the swatch. -->
{#snippet stage(args: { since?: number; outline?: boolean })}
  <div class="stage" data-swatch="16" data-filled={args.outline ? '' : undefined}>
    <WaitingGlow since={args.since!} outline={args.outline ?? false} />
    Waiting clip
  </div>
{/snippet}

<Story name="Default" />

<Story name="Outline only" args={{ outline: true }} />

<style>
  @layer components {
    .stage {
      position: relative;
      isolation: isolate;
      inline-size: var(--size-list-max);
      padding: var(--space-3);
      border-radius: var(--radius-md);
      background: var(--card);
      color: var(--card-foreground);
    }

    .stage[data-filled] {
      background: var(--swatch);
      color: var(--swatch-foreground);
    }
  }
</style>
