<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import Switch from '../../atoms/switch/Switch.svelte';
  import TextField from '../../atoms/text-field/TextField.svelte';
  import FormRow from './FormRow.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/FormRow',
    component: FormRow,
    args: { label: 'Name', for: 'name' },
  });
</script>

<Story
  name="With description"
  args={{ description: 'Shown in the window title.' }}
  play={async ({ canvas }) => {
    const field = canvas.getByRole('textbox', { name: 'Name' });
    await expect(field).toHaveAccessibleDescription('Shown in the window title.');
  }}
>
  {#snippet template(args)}
    <FormRow {...args}>
      {#snippet control(aria)}
        <TextField id="name" {...aria} />
      {/snippet}
    </FormRow>
  {/snippet}
</Story>

<Story
  name="Without description"
  args={{ label: 'Busy UI', for: 'busy' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('switch', { name: 'Busy UI' })).toBeInTheDocument();
  }}
>
  {#snippet template(args)}
    <FormRow {...args}>
      {#snippet control()}
        <Switch id="busy" />
      {/snippet}
    </FormRow>
  {/snippet}
</Story>
