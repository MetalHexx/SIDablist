<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import Select from './Select.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Select',
    component: Select,
    args: {
      'aria-label': 'Theme',
      options: [
        { value: 'dark', label: 'Dark' },
        { value: 'light', label: 'Light' },
        { value: 'system', label: 'System' },
      ],
      onchange: fn(),
    },
  });
</script>

<Story
  name="Default"
  args={{ value: 'dark' }}
  play={async ({ canvas, args }) => {
    const select = canvas.getByRole('combobox', { name: 'Theme' });
    await expect(select).toHaveValue('dark');
    await userEvent.selectOptions(select, 'light');
    await expect(select).toHaveValue('light');
    await expect(args.onchange).toHaveBeenLastCalledWith('light');
  }}
/>

<Story
  name="Keyboard focus"
  args={{ value: 'light' }}
  play={async ({ canvas }) => {
    await userEvent.tab();
    const select = canvas.getByRole('combobox', { name: 'Theme' });
    await expect(select).toHaveFocus();
    await expect(canvas.getAllByRole('option')).toHaveLength(3);
    await expect(canvas.getByRole('option', { name: 'Light', selected: true })).toBeInTheDocument();
  }}
/>

<Story
  name="Disabled"
  args={{ value: 'dark', disabled: true }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('combobox')).toBeDisabled();
  }}
/>
