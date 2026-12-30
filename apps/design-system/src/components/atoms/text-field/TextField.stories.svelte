<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import TextField from './TextField.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/TextField',
    component: TextField,
    args: { 'aria-label': 'Display name', oninput: fn() },
  });
</script>

<Story
  name="Empty"
  args={{ placeholder: 'Display name' }}
  play={async ({ canvas, args }) => {
    const field = canvas.getByRole('textbox', { name: 'Display name' });
    await userEvent.type(field, 'Studio A');
    await expect(field).toHaveValue('Studio A');
    await expect(args.oninput).toHaveBeenCalled();
  }}
/>

<Story
  name="Search"
  args={{ type: 'search', maxlength: 4, onkeydown: fn() }}
  play={async ({ canvas, args }) => {
    const field = canvas.getByRole('searchbox', { name: 'Display name' });
    await userEvent.type(field, 'Studio');
    await expect(field).toHaveValue('Stud');
    await expect(args.onkeydown).toHaveBeenCalled();
  }}
/>

<Story
  name="Filled"
  args={{ value: 'Living room' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('textbox')).toHaveValue('Living room');
  }}
/>

<Story
  name="Disabled"
  args={{ value: 'Living room', disabled: true }}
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
