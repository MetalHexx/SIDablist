<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import IconButton from '../../atoms/icon-button/IconButton.svelte';
  import PanelHeader from './PanelHeader.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/PanelHeader',
    component: PanelHeader,
    args: { title: 'Browser', edge: 'left', open: true, ontoggle: fn() },
  });
</script>

<Story
  name="Left"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('heading', { name: 'Browser' })).toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Fold Browser' }));
    await expect(args.ontoggle).toHaveBeenCalledTimes(1);
  }}
/>

<Story name="Right" args={{ title: 'Inspector', edge: 'right' }} />

<Story
  name="Bottom, closed"
  args={{ title: 'Console', edge: 'bottom', open: false }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Unfold Console' })).toBeInTheDocument();
  }}
/>

<Story
  name="With actions"
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Add' })).toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'Fold Browser' })).toBeInTheDocument();
  }}
>
  {#snippet template(args)}
    <PanelHeader {...args}>
      {#snippet actions()}
        <IconButton label="Add" icon="plus" />
      {/snippet}
    </PanelHeader>
  {/snippet}
</Story>
