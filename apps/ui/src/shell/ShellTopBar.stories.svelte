<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import type { ComponentProps } from 'svelte';
  import { expect, fn, userEvent } from 'storybook/test';
  import TempoBar from '../session/TempoBar.svelte';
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
  name="Session"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('radiogroup', { name: 'View' })).toBeInTheDocument();
    await expect(canvas.getByRole('radio', { name: 'Session' })).toBeChecked();
    await userEvent.click(canvas.getByRole('radio', { name: 'DJ' }));
    await expect(args.onview).toHaveBeenCalledWith('dj');
    await userEvent.click(canvas.getByRole('button', { name: 'Settings' }));
    await expect(args.onsettings).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Arrangement"
  args={{ view: 'arrangement' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('radio', { name: 'Arrangement' })).toBeChecked();
    await expect(canvas.getByRole('radio', { name: 'Session' })).not.toBeChecked();
  }}
/>

<Story
  name="DJ"
  args={{ view: 'dj' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('radio', { name: 'DJ' })).toBeChecked();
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

<!-- Too narrow for everything: the tempo group gives way. -->
{#snippet narrow(args: ComponentProps<typeof ShellTopBar>)}
  <div class="stage" style:--stage-width="640px">
    <ShellTopBar {...args}>
      {#snippet tempo()}
        <TempoBar
          platform={args.platform}
          control={(control) => control}
          state={(control) => ({
            enabled: true,
            on: false,
            value: control === 'bpm' ? 120 : 2,
            range: { min: 40, max: 250, step: 0.1 },
          })}
          onuse={() => {}}
        />
      {/snippet}
    </ShellTopBar>
  </div>
{/snippet}

<Story
  name="Tempo and transport, narrow"
  template={narrow}
  play={async ({ canvas }) => {
    const toolbar = canvas.getByRole('toolbar', { name: 'Tempo and transport' });
    const clip = toolbar.closest('.tempo')!.getBoundingClientRect();
    const views = canvas.getByRole('radiogroup', { name: 'View' }).getBoundingClientRect();
    const settings = canvas.getByRole('button', { name: 'Settings' }).getBoundingClientRect();
    const bar = toolbar.closest('[data-window-controls]')!.getBoundingClientRect();
    await expect(toolbar.getBoundingClientRect().right).toBeGreaterThan(clip.right);
    await expect(clip.right).toBeLessThanOrEqual(views.left);
    await expect(settings.right).toBeLessThanOrEqual(bar.right);
  }}
/>

<style>
  @layer components {
    .stage {
      inline-size: var(--stage-width);
    }
  }
</style>
