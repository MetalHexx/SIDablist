<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import Button from './Button.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Button',
    component: Button,
    args: { onclick: fn() },
  });
</script>

<Story
  name="Default"
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }));
    await expect(args.onclick).toHaveBeenCalledTimes(1);
  }}
>
  {#snippet template(args)}
    <Button {...args}>Save</Button>
  {/snippet}
</Story>

<Story name="Secondary" args={{ variant: 'secondary' }}>
  {#snippet template(args)}
    <Button {...args}>Secondary</Button>
  {/snippet}
</Story>

<Story name="Outline" args={{ variant: 'outline' }}>
  {#snippet template(args)}
    <Button {...args}>Outline</Button>
  {/snippet}
</Story>

<Story name="Ghost" args={{ variant: 'ghost' }}>
  {#snippet template(args)}
    <Button {...args}>Ghost</Button>
  {/snippet}
</Story>

<Story name="Destructive" args={{ variant: 'destructive' }}>
  {#snippet template(args)}
    <Button {...args}>Delete</Button>
  {/snippet}
</Story>

<Story name="Small" args={{ size: 'sm', variant: 'outline' }}>
  {#snippet template(args)}
    <Button {...args}>Small</Button>
  {/snippet}
</Story>

<Story
  name="Disabled"
  args={{ disabled: true }}
  play={async ({ canvas, args }) => {
    const button = canvas.getByRole('button', { name: 'Disabled' });
    await expect(button).toBeDisabled();
    await userEvent.click(button);
    await expect(args.onclick).not.toHaveBeenCalled();
  }}
>
  {#snippet template(args)}
    <Button {...args}>Disabled</Button>
  {/snippet}
</Story>

<Story
  name="Pressed"
  args={{ pressed: true, variant: 'outline' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Loop' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }}
>
  {#snippet template(args)}
    <Button {...args}>Loop</Button>
  {/snippet}
</Story>

<Story
  name="Focus ring"
  play={async ({ canvas }) => {
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Focus' })).toHaveFocus();
  }}
>
  {#snippet template(args)}
    <Button {...args}>Focus</Button>
  {/snippet}
</Story>
