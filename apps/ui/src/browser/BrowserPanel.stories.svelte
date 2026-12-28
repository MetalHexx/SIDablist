<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import BrowserPanel from './BrowserPanel.svelte';

  const { Story } = defineMeta({
    title: 'Browser/BrowserPanel',
    component: BrowserPanel,
    args: {
      hasSources: true,
      browseOpen: true,
      browseSize: 268,
      ontogglebrowse: fn(),
      onresizebrowse: fn(),
      onaddfolder: fn(),
    },
  });
</script>

{#snippet stage(args: ComponentProps<typeof BrowserPanel>)}
  <div class="stage">
    <BrowserPanel {...args}>
      {#snippet tree()}
        <p class="pad">Tree</p>
      {/snippet}
      {#snippet table()}
        <p class="pad">Table</p>
      {/snippet}
    </BrowserPanel>
  </div>
{/snippet}

<Story
  name="Empty"
  args={{ hasSources: false }}
  template={stage}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByText('No folders yet')).toBeInTheDocument();
    await expect(canvas.queryByRole('region', { name: 'Browse' })).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: 'Add a folder' }));
    await expect(args.onaddfolder).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Browse open"
  template={stage}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByText('Table')).toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Fold Browse' }));
    await expect(args.ontogglebrowse).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Browse folded"
  args={{ browseOpen: false }}
  template={stage}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByText('Table')).toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Open Browse' }));
    await expect(args.ontogglebrowse).toHaveBeenCalledTimes(1);
  }}
/>

<style>
  @layer components {
    .stage {
      inline-size: var(--size-dialog-w);
      block-size: var(--size-dialog-h);
    }

    .pad {
      padding: var(--space-4);
    }
  }
</style>
