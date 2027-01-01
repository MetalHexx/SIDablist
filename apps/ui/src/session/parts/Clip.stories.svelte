<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import type { ComponentProps } from 'svelte';
  import { expect, fn, userEvent, waitFor } from 'storybook/test';
  import type { TuneFacts } from '@live-sid/core';
  import type { ClipFace } from '@live-sid/core/session';
  import { TooltipRegion, type Live } from '@live-sid/design-system';
  import Clip from './Clip.svelte';

  const REPEATS: TuneFacts = { lengthFrames: 9000, repeatFrame: 900, frameMs: 20, bpm: 125 };

  const IDLE: ClipFace = {
    loaded: null,
    waiting: false,
    ending: false,
    scanning: false,
    noBeat: false,
    problem: null,
    facts: REPEATS,
    press: 'launch',
    enabled: true,
  };
  const PLAYING: ClipFace = { ...IDLE, loaded: 'playing', press: 'pause' };

  const HALFWAY: Live<number> = (paint) => {
    paint(4500);
    return () => {};
  };

  const { Story } = defineMeta({
    title: 'Session/Clip',
    component: Clip,
    args: {
      name: 'Commando',
      color: 14,
      face: IDLE,
      ending: false,
      light: null,
      since: null,
      controls: { play: 'slot.play', restart: 'slot.restart' },
      platform: 'windows',
      position: HALFWAY,
      onplay: fn(),
      onrestart: fn(),
    },
  });
</script>

<script lang="ts">
  let redrawn = $state(false);
</script>

<!-- The box the grid gives a clip. -->
{#snippet stage(args: ComponentProps<typeof Clip>)}
  <TooltipRegion>
    <div class="stage">
      <Clip {...args} />
    </div>
  </TooltipRegion>
{/snippet}

<Story
  template={stage}
  name="Idle"
  play={async ({ canvas, args }) => {
    const user = userEvent.setup();
    const launch = canvas.getByRole('button', { name: 'Launch' });
    await expect(canvas.queryByRole('button', { name: 'Back to start' })).toBeNull();
    await user.click(launch);
    await expect(args.onplay).toHaveBeenLastCalledWith(false);
    await user.keyboard('{Shift>}');
    await user.click(launch);
    await user.keyboard('{/Shift}');
    await expect(args.onplay).toHaveBeenLastCalledWith(true);
  }}
/>

<Story
  template={stage}
  name="Playing"
  args={{ face: PLAYING }}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('button', { name: 'Pause' })).toBeEnabled();
    const bar = canvas.getByRole('progressbar', { name: 'Commando progress' });
    await expect(bar).toHaveAttribute('value', '4500');
    await userEvent.click(canvas.getByRole('button', { name: 'Back to start' }));
    await expect(args.onrestart).toHaveBeenCalledTimes(1);
    await expect(args.onplay).not.toHaveBeenCalled();
  }}
/>

<Story
  name="Paused"
  args={{ face: { ...IDLE, loaded: 'paused', press: 'resume' } }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Play' })).toBeEnabled();
    await expect(canvas.getByRole('button', { name: 'Back to start' })).toBeEnabled();
    // The app builds a face anew with every snapshot, and a paused clip reports no position after.
    await userEvent.click(canvas.getByRole('button', { name: 'Draw again' }));
    const bar = canvas.getByRole('progressbar', { name: 'Commando progress' });
    await expect(bar).toHaveAttribute('value', '4500');
  }}
>
  {#snippet template(args)}
    {@render stage({
      ...(args as ComponentProps<typeof Clip>),
      face: redrawn ? { ...args.face! } : args.face!,
    })}
    <button type="button" onclick={() => (redrawn = true)}>Draw again</button>
  {/snippet}
</Story>

<Story
  template={stage}
  name="Waiting"
  args={{ face: { ...IDLE, waiting: true, press: 'cancel' }, since: performance.now() }}
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Cancel launch' }));
    await expect(args.onplay).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  template={stage}
  name="Playing and launched again"
  args={{ face: { ...PLAYING, waiting: true, press: 'cancel' }, since: performance.now() }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Cancel launch' })).toBeEnabled();
    await expect(canvas.getByRole('button', { name: 'Back to start' })).toBeEnabled();
  }}
/>

<Story
  template={stage}
  name="About to be taken over"
  args={{ face: { ...PLAYING, ending: true }, ending: true }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'About to stop' })).toBeVisible();
  }}
/>

<Story
  template={stage}
  name="Being scanned"
  args={{ name: 'Sanxion', face: { ...IDLE, scanning: true, facts: null } }}
  play={async ({ canvas }) => {
    const bar = canvas.getByRole('progressbar', { name: 'Sanxion progress' });
    await expect(bar).not.toHaveAttribute('value');
  }}
/>

<!-- A dark swatch, on whose tint the muted name still reads. -->
<Story
  template={stage}
  name="Cannot play"
  args={{
    color: 65,
    face: { ...IDLE, problem: 'The device cannot play this tune', enabled: false },
  }}
  play={async ({ canvas, args }) => {
    const launch = canvas.getByRole('button', { name: 'Launch' });
    await expect(launch).toBeDisabled();
    await userEvent.click(launch);
    await expect(args.onplay).not.toHaveBeenCalled();
    await expect(
      canvas.getByRole('img', { name: 'The device cannot play this tune' }),
    ).toBeVisible();
  }}
/>

<Story
  template={stage}
  name="No beat"
  args={{ name: 'Driller', face: { ...IDLE, noBeat: true, facts: { ...REPEATS, bpm: null } } }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'No beat' })).toBeVisible();
  }}
/>

<Story
  template={stage}
  name="No known end"
  args={{
    name: 'Knucklebusters',
    face: { ...IDLE, facts: { ...REPEATS, lengthFrames: null, repeatFrame: null } },
  }}
  play={async ({ canvas }) => {
    const bar = canvas.getByRole('progressbar', { name: 'Knucklebusters progress' });
    await expect(bar).not.toHaveAttribute('value');
  }}
/>

<Story
  template={stage}
  name="Ends"
  args={{ face: { ...IDLE, facts: { ...REPEATS, repeatFrame: null } } }}
  play={async ({ canvas }) => {
    const bar = canvas.getByRole('progressbar', { name: 'Commando progress' });
    await expect(bar).toHaveAttribute('value', '0');
  }}
/>

<Story template={stage} name="Lit" args={{ light: 'lit' }} />

<Story template={stage} name="Lit while playing" args={{ face: PLAYING, light: 'lit' }} />

<!-- A dimmed clip is faint on purpose, and only while a row is pointed at: contrast is not asked of it. -->
<Story
  template={stage}
  name="Dimmed"
  args={{ name: 'Wizball', color: 10, light: 'dim' }}
  parameters={{ a11y: { config: { rules: [{ id: 'color-contrast', enabled: false }] } } }}
/>

<Story
  name="Long name"
  args={{ name: 'Rambo: First Blood Part II' }}
  play={async ({ canvas, canvasElement }) => {
    const tooltip = canvasElement.querySelector('[role="tooltip"]')!;
    await userEvent.hover(canvas.getByText('Rambo: First Blood Part II'));
    await waitFor(() => expect(tooltip).toBeVisible(), { timeout: 2000 });
    await expect(tooltip).toHaveTextContent('Rambo: First Blood Part II');
  }}
>
  {#snippet template(args)}
    <div class="narrow">{@render stage(args as ComponentProps<typeof Clip>)}</div>
  {/snippet}
</Story>

<Story template={stage} name="Playing on a light place" args={{ face: PLAYING, color: 4 }} />

<Story template={stage} name="Playing on a dark place" args={{ face: PLAYING, color: 60 }} />

<style>
  @layer components {
    .stage {
      inline-size: var(--size-settings-nav);
      block-size: calc(var(--size-cell-row) - var(--space-cell));
    }

    .narrow .stage {
      inline-size: var(--size-progress-w);
    }
  }
</style>
