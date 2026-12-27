<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import Label from './Label.svelte';
  import TextField from '../text-field/TextField.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Label',
    component: Label,
  });
</script>

<Story
  name="Names a field"
  play={async ({ canvas }) => {
    await expect(canvas.getByLabelText('Device name')).toBe(canvas.getByRole('textbox'));
  }}
>
  {#snippet template()}
    <Label for="device-name">Device name</Label>
    <TextField id="device-name" />
  {/snippet}
</Story>
