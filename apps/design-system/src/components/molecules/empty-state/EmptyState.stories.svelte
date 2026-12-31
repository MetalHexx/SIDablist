<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import Button from '../../atoms/button/Button.svelte';
  import EmptyState from './EmptyState.svelte';

  const onaction = fn();

  const { Story } = defineMeta({
    title: 'Molecules/EmptyState',
    component: EmptyState,
    args: {
      icon: 'folder-off',
      title: 'No folders yet',
      description: 'Add a folder to start building your library.',
    },
  });
</script>

<Story
  name="Without an action"
  play={async ({ canvas }) => {
    await expect(canvas.getByText('No folders yet')).toBeVisible();
    await expect(canvas.getByText('Add a folder to start building your library.')).toBeVisible();
    await expect(canvas.queryByRole('button')).toBeNull();
  }}
/>

<Story
  name="Without a description"
  play={async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText('No folders yet')).toBeVisible();
    await expect(canvasElement.querySelectorAll('p')).toHaveLength(1);
  }}
>
  {#snippet template()}
    <EmptyState icon="search" title="No folders yet" />
  {/snippet}
</Story>

<Story
  name="With an action"
  play={async ({ canvas }) => {
    await userEvent.tab();
    const add = canvas.getByRole('button', { name: 'Add folder' });
    await expect(add).toHaveFocus();
    await userEvent.click(add);
    await expect(onaction).toHaveBeenCalledTimes(1);
  }}
>
  {#snippet template(args)}
    <EmptyState {...args}>
      {#snippet action()}
        <Button onclick={onaction}>Add folder</Button>
      {/snippet}
    </EmptyState>
  {/snippet}
</Story>
