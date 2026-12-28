<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import Readout from '../../atoms/readout/Readout.svelte';
  import Switch from '../../atoms/switch/Switch.svelte';
  import TextField from '../../atoms/text-field/TextField.svelte';
  import SegmentedControl from '../segmented-control/SegmentedControl.svelte';
  import FormRow from './FormRow.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/FormRow',
    component: FormRow,
    args: { label: 'Name' },
  });

  const DENSITIES = [
    { value: 'compact', label: 'Compact' },
    { value: 'roomy', label: 'Roomy' },
  ];
</script>

<Story
  name="With description"
  args={{ for: 'name', description: 'Shown in the window title.' }}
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
  args={{ label: 'Notifications', for: 'notifications' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('switch', { name: 'Notifications' })).toBeInTheDocument();
  }}
>
  {#snippet template(args)}
    <FormRow {...args}>
      {#snippet control()}
        <Switch id="notifications" />
      {/snippet}
    </FormRow>
  {/snippet}
</Story>

<Story
  name="Read-only value"
  args={{ label: 'Version', for: 'version' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('status', { name: 'Version' })).toHaveTextContent('1.4.2');
  }}
>
  {#snippet template(args)}
    <FormRow {...args}>
      {#snippet control()}
        <Readout id="version" value="1.4.2" />
      {/snippet}
    </FormRow>
  {/snippet}
</Story>

<Story
  name="Control that names itself"
  args={{ label: 'Density' }}
  play={async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole('radiogroup', { name: 'Density' })).toBeInTheDocument();
    await expect(canvasElement.querySelector('label')).not.toHaveAttribute('for');
  }}
>
  {#snippet template(args)}
    <FormRow {...args}>
      {#snippet control()}
        <SegmentedControl label="Density" options={DENSITIES} value="compact" />
      {/snippet}
    </FormRow>
  {/snippet}
</Story>
