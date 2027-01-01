<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, waitFor } from 'storybook/test';
  import IconButton from './IconButton.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/IconButton',
    component: IconButton,
    args: { label: 'Settings', icon: 'gear', onclick: fn() },
  });
</script>

<Story
  name="Ghost"
  args={{ variant: 'ghost' }}
  play={async ({ canvas, args }) => {
    const button = canvas.getByRole('button', { name: 'Settings' });
    await userEvent.click(button);
    await expect(args.onclick).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="With tooltip"
  args={{ tooltip: 'Open settings' }}
  play={async ({ canvas, canvasElement }) => {
    const button = canvas.getByRole('button', { name: 'Settings' });
    await expect(button).toHaveAccessibleDescription('Open settings');
    await userEvent.tab();
    await expect(button).toHaveFocus();
    const tip = canvasElement.querySelector<HTMLElement>('[role="tooltip"]')!;
    await waitFor(() => expect(tip).toBeVisible());
  }}
/>

<Story name="Primary" args={{ variant: 'default', icon: 'chevron-right', label: 'Next' }} />

<Story name="Secondary" args={{ variant: 'secondary', icon: 'chevron-left', label: 'Previous' }} />

<Story name="Outline" args={{ variant: 'outline', icon: 'plus', label: 'Add' }} />

<Story name="Destructive" args={{ variant: 'destructive', icon: 'close', label: 'Remove' }} />

<Story
  name="Passes attributes on"
  args={{ 'data-cell': 'a1', tabindex: -1 }}
  play={async ({ canvas }) => {
    const button = canvas.getByRole('button', { name: 'Settings' });
    await expect(button).toHaveAttribute('data-cell', 'a1');
    await expect(button).toHaveAttribute('tabindex', '-1');
  }}
/>
