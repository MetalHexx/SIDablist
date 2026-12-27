<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import ShellTopBar from './ShellTopBar.svelte';

  const { Story } = defineMeta({
    title: 'Shell/ShellTopBar',
    component: ShellTopBar,
    args: {
      view: 'session',
      platform: 'windows',
      frame: 'custom',
      activity: 0,
      warning: false,
      onview: fn(),
      onacknowledge: fn(),
      onsettings: fn(),
    },
  });
</script>

<Story
  name="Session View"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('radiogroup', { name: 'View' })).toBeInTheDocument();
    await expect(canvas.getByRole('radio', { name: 'Session View' })).toBeChecked();
    await userEvent.click(canvas.getByRole('radio', { name: 'DJ View' }));
    await expect(args.onview).toHaveBeenCalledWith('dj');
    await userEvent.click(canvas.getByRole('button', { name: 'Settings' }));
    await expect(args.onsettings).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Arrangement View"
  args={{ view: 'arrangement' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('radio', { name: 'Arrangement View' })).toBeChecked();
    await expect(canvas.getByRole('radio', { name: 'Session View' })).not.toBeChecked();
  }}
/>

<Story
  name="DJ View"
  args={{ view: 'dj' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('radio', { name: 'DJ View' })).toBeChecked();
  }}
/>

<Story
  name="Late frame warning"
  args={{ warning: true }}
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Output: warning' }));
    await expect(args.onacknowledge).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Native frame"
  args={{ frame: 'native' }}
  play={async ({ canvasElement }) => {
    const bar = canvasElement.querySelector('[data-window-controls]');
    await expect(bar?.getAttribute('data-window-controls')).toBe('none');
  }}
/>

<Story
  name="Custom frame on macOS"
  args={{ platform: 'mac' }}
  play={async ({ canvas, canvasElement }) => {
    const bar = canvasElement.querySelector('[data-window-controls]');
    await expect(bar?.getAttribute('data-window-controls')).toBe('overlay');
    await expect(canvas.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
  }}
/>
