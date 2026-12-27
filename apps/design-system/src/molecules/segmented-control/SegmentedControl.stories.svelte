<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import SegmentedControl from './SegmentedControl.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/SegmentedControl',
    component: SegmentedControl,
    args: {
      label: 'View',
      options: [
        { value: 'list', label: 'List' },
        { value: 'grid', label: 'Grid' },
        { value: 'tree', label: 'Tree' },
      ],
      value: 'list',
      onchange: fn(),
    },
  });
</script>

<Story
  name="Default"
  play={async ({ canvas, args }) => {
    const group = canvas.getByRole('radiogroup', { name: 'View' });
    await expect(group).toBeInTheDocument();
    await expect(canvas.getByRole('radio', { name: 'List' })).toBeChecked();
    await expect(canvas.getByRole('radio', { name: 'Grid' })).toHaveAttribute('tabindex', '-1');

    await userEvent.click(canvas.getByRole('radio', { name: 'Grid' }));
    await expect(canvas.getByRole('radio', { name: 'Grid' })).toBeChecked();
    await expect(args.onchange).toHaveBeenLastCalledWith('grid');
  }}
/>

<Story
  name="Arrow keys"
  play={async ({ canvas, args }) => {
    await userEvent.tab();
    await expect(canvas.getByRole('radio', { name: 'List' })).toHaveFocus();

    await userEvent.keyboard('{ArrowRight}');
    await expect(canvas.getByRole('radio', { name: 'Grid' })).toHaveFocus();
    await expect(canvas.getByRole('radio', { name: 'Grid' })).toBeChecked();
    await expect(args.onchange).toHaveBeenLastCalledWith('grid');

    await userEvent.keyboard('{ArrowDown}');
    await expect(canvas.getByRole('radio', { name: 'Tree' })).toBeChecked();

    await userEvent.keyboard('{ArrowRight}');
    await expect(canvas.getByRole('radio', { name: 'List' })).toHaveFocus();
    await expect(canvas.getByRole('radio', { name: 'List' })).toBeChecked();

    await userEvent.keyboard('{ArrowLeft}');
    await expect(canvas.getByRole('radio', { name: 'Tree' })).toHaveFocus();
  }}
/>

<Story
  name="Home and End"
  args={{ value: 'grid' }}
  play={async ({ canvas }) => {
    await userEvent.tab();
    await expect(canvas.getByRole('radio', { name: 'Grid' })).toHaveFocus();

    await userEvent.keyboard('{End}');
    await expect(canvas.getByRole('radio', { name: 'Tree' })).toBeChecked();

    await userEvent.keyboard('{Home}');
    await expect(canvas.getByRole('radio', { name: 'List' })).toBeChecked();
    await expect(canvas.getByRole('radio', { name: 'List' })).toHaveFocus();
  }}
/>

<Story
  name="Small"
  args={{ size: 'sm', value: 'tree' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('radio', { name: 'Tree' })).toBeChecked();
  }}
/>

<Story name="Small (light)" globals={{ theme: 'light' }} args={{ size: 'sm' }} />
