<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import type { ComponentProps } from 'svelte';
  import { expect, fn, userEvent, waitFor } from 'storybook/test';
  import { TRACK_NAME_MAX } from '@live-sid/core/set';
  import { TooltipRegion } from '@live-sid/design-system';
  import TrackHeader from './TrackHeader.svelte';

  const { Story } = defineMeta({
    title: 'Session/Track header',
    component: TrackHeader,
    args: {
      name: 'Track 1',
      color: 14,
      renaming: false,
      control: 'track.fold',
      platform: 'windows',
      onfold: fn(),
      onrenamestart: fn(),
      onrename: fn(),
    },
  });
</script>

<script lang="ts">
  let ended = $state(false);
</script>

<!-- As the app has it: renaming is over once the header says so. -->
{#snippet stage(args: ComponentProps<typeof TrackHeader>)}
  <TooltipRegion>
    <div class="stage">
      <TrackHeader
        {...args}
        renaming={args.renaming && !ended}
        onrename={(name) => {
          args.onrename(name);
          ended = true;
        }}
      />
    </div>
    {#if args.renaming}
      <button type="button">Elsewhere</button>
    {/if}
  </TooltipRegion>
{/snippet}

<Story
  template={stage}
  name="Plain"
  play={async ({ canvas, args }) => {
    const user = userEvent.setup();
    const fold = canvas.getByRole('button', { name: 'Fold' });
    const name = canvas.getByText('Track 1');
    await expect(getComputedStyle(name).cursor).toBe('grab');
    await expect(getComputedStyle(fold).cursor).toBe('default');
    await user.click(fold);
    await expect(args.onfold).toHaveBeenCalledTimes(1);
    await user.dblClick(name);
    await expect(args.onrenamestart).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  template={stage}
  name="Renaming, kept by Enter"
  args={{ renaming: true }}
  play={async ({ canvas, args }) => {
    const user = userEvent.setup();
    const field = canvas.getByRole<HTMLInputElement>('textbox', { name: 'Track name' });
    await waitFor(() => expect(field).toHaveFocus());
    await expect(field).toHaveValue('Track 1');
    await expect(field).toHaveAttribute('maxlength', String(TRACK_NAME_MAX));
    await expect([field.selectionStart, field.selectionEnd]).toEqual([0, 'Track 1'.length]);
    await user.keyboard('Openers{Enter}');
    await waitFor(() => expect(canvas.queryByRole('textbox')).toBeNull());
    await expect(args.onrename).toHaveBeenCalledTimes(1);
    await expect(args.onrename).toHaveBeenCalledWith('Openers');
  }}
/>

<Story
  template={stage}
  name="Renaming, kept by leaving"
  args={{ renaming: true }}
  play={async ({ canvas, args }) => {
    const user = userEvent.setup();
    const field = canvas.getByRole('textbox', { name: 'Track name' });
    await waitFor(() => expect(field).toHaveFocus());
    await user.keyboard('Closers');
    await user.click(canvas.getByRole('button', { name: 'Elsewhere' }));
    await waitFor(() => expect(canvas.queryByRole('textbox')).toBeNull());
    await expect(args.onrename).toHaveBeenCalledTimes(1);
    await expect(args.onrename).toHaveBeenCalledWith('Closers');
  }}
/>

<Story
  template={stage}
  name="Renaming, given up by Escape"
  args={{ renaming: true }}
  play={async ({ canvas, args }) => {
    const user = userEvent.setup();
    const field = canvas.getByRole('textbox', { name: 'Track name' });
    await waitFor(() => expect(field).toHaveFocus());
    await user.keyboard('Openers{Escape}');
    await waitFor(() => expect(canvas.queryByRole('textbox')).toBeNull());
    await expect(args.onrename).toHaveBeenCalledTimes(1);
    await expect(args.onrename).toHaveBeenCalledWith(null);
  }}
/>

<!-- As it looks while renaming: nothing is typed, so the field stays. -->
<Story template={stage} name="Renaming" args={{ renaming: true }} />

<Story
  template={stage}
  name="Long name"
  args={{ name: 'Closers, long ones and leftovers' }}
  play={async ({ canvas, canvasElement }) => {
    const tooltip = canvasElement.querySelector('[role="tooltip"]')!;
    await userEvent.hover(canvas.getByText('Closers, long ones and leftovers'));
    await waitFor(() => expect(tooltip).toBeVisible(), { timeout: 2000 });
    await expect(tooltip).toHaveTextContent('Closers, long ones and leftovers');
  }}
/>

<style>
  @layer components {
    .stage {
      inline-size: var(--size-list-min);
    }
  }
</style>
