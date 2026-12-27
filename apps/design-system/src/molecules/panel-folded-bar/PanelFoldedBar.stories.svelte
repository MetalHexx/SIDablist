<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import PanelFoldedBar from './PanelFoldedBar.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/PanelFoldedBar',
    component: PanelFoldedBar,
    args: { title: 'Browser', edge: 'left', onopen: fn() },
  });
</script>

{#snippet frame(args: ComponentProps<typeof PanelFoldedBar>)}
  <div class="frame" data-edge={args.edge}>
    <PanelFoldedBar {...args} />
  </div>
{/snippet}

<Story
  name="Left"
  template={frame}
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Open Browser' }));
    await expect(args.onopen).toHaveBeenCalledTimes(1);
  }}
/>

<Story name="Right" args={{ title: 'Inspector', edge: 'right' }} template={frame} />

<Story
  name="Bottom"
  args={{ title: 'Console', edge: 'bottom' }}
  template={frame}
  play={async ({ canvas, args }) => {
    const bar = canvas.getByRole('button', { name: 'Open Console' });
    await userEvent.click(bar, { pointerEventsCheck: 0 });
    await expect(args.onopen).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Keyboard"
  template={frame}
  play={async ({ canvas, args }) => {
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Open Browser' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    await expect(args.onopen).toHaveBeenCalledTimes(2);
  }}
/>

<style>
  @layer components {
    .frame {
      display: flex;
      block-size: var(--size-list-min);
    }

    .frame[data-edge='bottom'] {
      align-items: flex-end;
    }
  }
</style>
