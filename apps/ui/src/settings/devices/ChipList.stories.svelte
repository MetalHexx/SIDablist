<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import ChipList from './ChipList.svelte';

  const { Story } = defineMeta({
    title: 'Settings/ChipList',
    component: ChipList,
    args: { chips: ['6581'], onchange: fn() },
  });
</script>

<Story
  name="One chip"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('button', { name: 'Remove chip 1' })).toBeDisabled();
    await expect(canvas.getByRole('radio', { name: '6581' })).toBeChecked();
    await userEvent.click(canvas.getByRole('button', { name: 'Add chip' }));
    await expect(args.onchange).toHaveBeenLastCalledWith(['6581', '6581']);
  }}
/>

<Story
  name="Two chips"
  args={{ chips: ['6581', '8580'] }}
  play={async ({ canvas, args }) => {
    const second = canvas.getByRole('radiogroup', { name: 'Chip 2 model' });
    await expect(second.querySelector('[aria-checked="true"]')).toHaveTextContent('8580');
    await userEvent.click(canvas.getByRole('button', { name: 'Remove chip 1' }));
    await expect(args.onchange).toHaveBeenLastCalledWith(['8580']);
    await userEvent.click(canvas.getAllByRole('radio', { name: '8580' })[0]);
    await expect(args.onchange).toHaveBeenLastCalledWith(['8580', '8580']);
  }}
/>

<Story
  name="Three chips"
  args={{ chips: ['6581', '8580', '6581'] }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Add chip' })).toBeDisabled();
    await expect(canvas.getByRole('button', { name: 'Remove chip 3' })).toBeEnabled();
  }}
/>
