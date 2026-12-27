<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import NavItem from './NavItem.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/NavItem',
    component: NavItem,
    args: { label: 'Audio', onclick: fn() },
  });
</script>

<Story
  name="Default"
  play={async ({ canvas, args }) => {
    const item = canvas.getByRole('button', { name: 'Audio' });
    await expect(item).not.toHaveAttribute('aria-current');
    await userEvent.click(item);
    await expect(args.onclick).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Current"
  args={{ current: true }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Audio' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  }}
/>

<Story name="Current (light)" globals={{ theme: 'light' }} args={{ current: true }} />

<Story
  name="Focus"
  play={async ({ canvas }) => {
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Audio' })).toHaveFocus();
  }}
/>
