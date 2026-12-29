<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, userEvent } from 'storybook/test';
  import Button from '../../atoms/button/Button.svelte';
  import Switch from '../../atoms/switch/Switch.svelte';
  import ControlRow from './ControlRow.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/ControlRow',
    component: ControlRow,
    args: { label: 'Tempo' },
  });
</script>

<Story
  name="Switch with a hint"
  args={{ for: 'tempo-switch', description: 'after first play' }}
  play={async ({ canvas }) => {
    const control = canvas.getByRole('switch', { name: 'Tempo' });
    await expect(control).toHaveAccessibleDescription('after first play');
    await userEvent.click(canvas.getByText('Tempo'));
    await expect(control).toBeChecked();
  }}
>
  {#snippet template({ control: _, ...args })}
    <ControlRow {...args}>
      {#snippet control(describedby)}
        <Switch id="tempo-switch" {...describedby} />
      {/snippet}
    </ControlRow>
  {/snippet}
</Story>

<Story
  name="Button"
  args={{ label: 'Late frame' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByText('Late frame')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Inject' })).toBeEnabled();
  }}
>
  {#snippet template({ control: _, ...args })}
    <ControlRow {...args}>
      {#snippet control()}
        <Button size="sm" variant="outline">Inject</Button>
      {/snippet}
    </ControlRow>
  {/snippet}
</Story>
