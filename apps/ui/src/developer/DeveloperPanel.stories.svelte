<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import DeveloperPanel from './DeveloperPanel.svelte';

  const TIMING = {
    jitterMs: 0.42,
    worstGapMs: 3.5,
    lateFrames: 0,
    driftMs: 0.12,
    released: 480,
    launches: 0,
    worstLaunchMs: 0,
    worstLaunchFrames: 0,
    cores: 0.2,
  };

  const { Story } = defineMeta({
    title: 'Developer/DeveloperPanel',
    component: DeveloperPanel,
    args: {
      player: {
        title: 'Nothing selected',
        subtitle: '',
        status: 'stopped',
        statusText: 'Stopped',
        elapsedMs: null,
        canPlay: false,
        onplay: fn(),
        onstop: fn(),
      },
      timing: null,
      busy: false,
      playing: false,
      onbusy: fn(),
      oninject: fn(),
    },
  });
</script>

<Story
  name="Sections"
  play={async ({ canvas }) => {
    for (const heading of ['Player', 'Timing', 'Stress']) {
      await expect(canvas.getByRole('heading', { name: heading })).toBeInTheDocument();
    }
    await expect(canvas.getByText('Late frame')).toBeInTheDocument();
  }}
/>

<Story
  name="No timing"
  play={async ({ canvas }) => {
    for (const name of ['Jitter', 'Worst gap', 'Late frames', 'Drift']) {
      await expect(canvas.getByRole('status', { name })).toHaveTextContent('—');
    }
  }}
/>

<Story
  name="Live timing"
  args={{ timing: TIMING, playing: true }}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('status', { name: 'Jitter' })).toHaveTextContent('0.42ms');
    await expect(canvas.getByRole('status', { name: 'Worst gap' })).toHaveTextContent('3.50ms');
    await expect(canvas.getByRole('status', { name: 'Late frames' })).toHaveTextContent('0');
    await expect(canvas.getByRole('status', { name: 'Drift' })).toHaveTextContent('0.12ms');
    await expect(canvas.queryByText('Warning')).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: 'Inject late frame' }));
    await expect(args.oninject).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Late frames"
  args={{ timing: { ...TIMING, lateFrames: 3 }, playing: true }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('status', { name: 'Late frames' })).toHaveTextContent('3');
    await expect(canvas.getByText('Warning')).toBeInTheDocument();
  }}
/>

<Story
  name="Busy on"
  args={{ timing: TIMING, busy: true }}
  play={async ({ canvas, args }) => {
    const busy = canvas.getByRole('switch', { name: 'Busy UI' });
    await expect(busy).toBeChecked();
    await userEvent.click(busy);
    await expect(args.onbusy).toHaveBeenCalledWith(false);
  }}
/>

<Story
  name="Inject disabled"
  args={{ timing: TIMING }}
  play={async ({ canvas, args }) => {
    const inject = canvas.getByRole('button', { name: 'Inject late frame' });
    await expect(inject).toBeDisabled();
    await expect(args.oninject).not.toHaveBeenCalled();
  }}
/>
