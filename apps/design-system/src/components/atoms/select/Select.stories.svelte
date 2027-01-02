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

<script lang="ts">
  let chosen = $state('midnight');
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

<Story
  name="Small"
  args={{ value: 'dark', size: 'sm', 'data-place': 'toolbar' }}
  play={async ({ canvas }) => {
    const select = canvas.getByRole('combobox', { name: 'Theme' });
    await expect(select).toHaveValue('dark');
    await expect(select).toHaveAttribute('data-place', 'toolbar');
  }}
/>

<Story
  name="With a disabled option"
  args={{
    value: 'sepia',
    options: [
      { value: 'dark', label: 'Dark' },
      { value: 'sepia', label: 'Sepia', disabled: true },
    ],
  }}
  play={async ({ canvas }) => {
    const select = canvas.getByRole('combobox', { name: 'Theme' });
    await expect(select).toHaveValue('sepia');
    await expect(select).toHaveDisplayValue('Sepia');
    await expect(canvas.getByRole('option', { name: 'Sepia' })).toBeDisabled();
  }}
/>

<Story
  name="Unset"
  args={{
    value: '',
    tone: 'unset',
    options: [
      { value: '', label: 'Choose a theme' },
      { value: 'dark', label: 'Dark' },
    ],
  }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('combobox', { name: 'Theme' })).toHaveDisplayValue(
      'Choose a theme',
    );
  }}
/>

<Story
  name="Missing"
  args={{
    options: [
      { value: 'midnight', label: 'Midnight (missing)', disabled: true },
      { value: 'dark', label: 'Dark' },
    ],
  }}
  play={async ({ canvas, canvasElement }) => {
    const select = canvas.getByRole('combobox', { name: 'Theme' });
    const mark = canvasElement.querySelector('.icon');
    await expect(select).toHaveDisplayValue('Midnight (missing)');
    await expect(mark).toBeVisible();

    select.focus();
    await userEvent.selectOptions(select, 'dark');
    await expect(mark).not.toBeVisible();
    // The same element, so the change of tone cannot have dropped its focus.
    await expect(canvas.getByRole('combobox', { name: 'Theme' })).toBe(select);
    await expect(select).toHaveFocus();
  }}
>
  {#snippet template(args)}
    <Select
      {...args}
      value={chosen}
      tone={chosen === 'midnight' ? 'missing' : 'default'}
      onchange={(value) => (chosen = value)}
    />
  {/snippet}
</Story>
