<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import SideNav from './SideNav.svelte';

  const { Story } = defineMeta({
    title: 'Organisms/SideNav',
    component: SideNav,
    args: {
      label: 'Settings sections',
      items: [
        { id: 'general', label: 'General' },
        { id: 'advanced', label: 'Advanced' },
        { id: 'about', label: 'About' },
      ],
      current: 'general',
      onselect: fn(),
    },
  });
</script>

<Story
  name="Default"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('navigation', { name: 'Settings sections' })).toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'General' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(canvas.getByRole('button', { name: 'Advanced' })).not.toHaveAttribute(
      'aria-current',
    );

    await userEvent.click(canvas.getByRole('button', { name: 'About' }));
    await expect(args.onselect).toHaveBeenLastCalledWith('about');
  }}
/>

<Story
  name="Keyboard"
  args={{ current: 'advanced' }}
  play={async ({ canvas, args }) => {
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'General' })).toHaveFocus();
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    await expect(args.onselect).toHaveBeenLastCalledWith('advanced');
    await userEvent.tab();
    await userEvent.keyboard(' ');
    await expect(args.onselect).toHaveBeenLastCalledWith('about');
  }}
/>
