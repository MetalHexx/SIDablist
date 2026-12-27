<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, within } from 'storybook/test';
  import IconButton from '../../atoms/icon-button/IconButton.svelte';
  import PanelHeader from './PanelHeader.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/PanelHeader',
    component: PanelHeader,
    args: { title: 'Browser', edge: 'left', open: true, ontoggle: fn() },
  });

  /** Where the fold button sits against the title: `before` it or `after` it. */
  function foldSide(canvas: ReturnType<typeof within>, title: string): 'before' | 'after' {
    const button = canvas.getByRole('button', { name: `Fold ${title}` }).getBoundingClientRect();
    const heading = canvas.getByRole('heading', { name: title }).getBoundingClientRect();
    return button.right <= heading.left ? 'before' : 'after';
  }
</script>

<Story
  name="Left"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('heading', { name: 'Browser' })).toBeInTheDocument();
    await expect(foldSide(canvas, 'Browser')).toBe('before');
    await userEvent.click(canvas.getByRole('button', { name: 'Fold Browser' }));
    await expect(args.ontoggle).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Right"
  args={{ title: 'Inspector', edge: 'right' }}
  play={async ({ canvas }) => {
    await expect(foldSide(canvas, 'Inspector')).toBe('after');
  }}
/>

<Story
  name="Bottom"
  args={{ title: 'Console', edge: 'bottom' }}
  play={async ({ canvas }) => {
    await expect(foldSide(canvas, 'Console')).toBe('before');
  }}
/>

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
