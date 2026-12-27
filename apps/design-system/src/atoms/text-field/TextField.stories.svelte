<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import TextField from './TextField.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/TextField',
    component: TextField,
    args: { 'aria-label': 'Device name', oninput: fn() },
  });
</script>

<Story
  name="Empty"
  args={{ placeholder: 'Device name' }}
  play={async ({ canvas, args }) => {
    const field = canvas.getByRole('textbox', { name: 'Device name' });
    await userEvent.type(field, 'Hardsid');
    await expect(field).toHaveValue('Hardsid');
    await expect(args.oninput).toHaveBeenCalled();
  }}
/>

<Story
  name="Filled"
  args={{ value: 'SIDStation' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('textbox')).toHaveValue('SIDStation');
  }}
/>

<Story
  name="Disabled"
  args={{ value: 'SIDStation', disabled: true }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('textbox')).toBeDisabled();
  }}
/>

<Story
  name="Invalid"
  args={{ value: '???', invalid: true }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('textbox')).toBeInvalid();
  }}
/>
