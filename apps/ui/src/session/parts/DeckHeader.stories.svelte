<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import type { ComponentProps } from 'svelte';
  import { expect, fn, userEvent } from 'storybook/test';
  import { TooltipRegion } from '@live-sid/design-system';
  import DeckHeader from './DeckHeader.svelte';

  const { Story } = defineMeta({
    title: 'Session/Deck header',
    component: DeckHeader,
    args: { number: 1, control: 'deck.add-track', platform: 'windows', onaddtrack: fn() },
  });
</script>

{#snippet stage(args: ComponentProps<typeof DeckHeader>)}
  <TooltipRegion>
    <div class="stage">
      <DeckHeader {...args} />
    </div>
  </TooltipRegion>
{/snippet}

<Story
  template={stage}
  name="Deck header"
  play={async ({ canvas, args }) => {
    const add = canvas.getByRole('button', { name: 'Add track' });
    await expect(getComputedStyle(canvas.getByText('Deck 1')).cursor).toBe('grab');
    await expect(getComputedStyle(add).cursor).toBe('default');
    await userEvent.click(add);
    await expect(args.onaddtrack).toHaveBeenCalledTimes(1);
  }}
/>

<style>
  @layer components {
    .stage {
      inline-size: var(--size-list-min);
    }
  }
</style>
