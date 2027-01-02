<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import Switch from './Switch.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Switch',
    component: Switch,
    args: { label: 'Notifications', onchange: fn() },
  });
</script>

<Story
  name="Off"
  args={{ checked: false }}
  play={async ({ canvas, args }) => {
    const toggle = canvas.getByRole('switch', { name: 'Notifications' });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(args.onchange).toHaveBeenLastCalledWith(true);
  }}
/>

<Story
  name="On"
  args={{ checked: true }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  }}
/>

<Story
  name="Space and Enter toggle"
  args={{ checked: false }}
  play={async ({ canvas, args }) => {
    const toggle = canvas.getByRole('switch');
    await userEvent.tab();
    await expect(toggle).toHaveFocus();
    await userEvent.keyboard(' ');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await userEvent.keyboard('{Enter}');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(args.onchange).toHaveBeenCalledTimes(2);
  }}
/>

<Story
  name="Passes data attributes"
  args={{ 'data-tip': 'Send notifications' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('switch')).toHaveAttribute('data-tip', 'Send notifications');
  }}
/>

<Story
  name="Disabled"
  args={{ checked: false, disabled: true }}
  play={async ({ canvas, args }) => {
    const toggle = canvas.getByRole('switch');
    await expect(toggle).toBeDisabled();
    await userEvent.click(toggle);
    await expect(args.onchange).not.toHaveBeenCalled();
  }}
/>
