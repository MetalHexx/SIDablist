<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import type { ComponentProps } from 'svelte';
  import { expect, fn, userEvent } from 'storybook/test';
  import { TooltipRegion } from '@live-sid/design-system';
  import RowLaunch from './RowLaunch.svelte';

  const { Story } = defineMeta({
    title: 'Session/RowLaunch',
    component: RowLaunch,
    args: {
      row: 0,
      enabled: true,
      since: null,
      control: 'row.launch',
      platform: 'windows',
      onlaunch: fn(),
      onpoint: fn(),
    },
    render: stage,
  });
</script>

<!-- The box the grid gives a row's end. -->
{#snippet stage(args: ComponentProps<typeof RowLaunch>)}
  <TooltipRegion>
    <div class="stage">
      <RowLaunch {...args} />
    </div>
  </TooltipRegion>
{/snippet}

<Story
  name="Something to launch"
  play={async ({ canvas, args }) => {
    const user = userEvent.setup();
    const button = canvas.getByRole('button', { name: 'Launch row 1' });
    await user.hover(button);
    await expect(args.onpoint).toHaveBeenLastCalledWith(true);
    await user.click(button);
    await expect(args.onlaunch).toHaveBeenLastCalledWith(false);
    await user.keyboard('{Shift>}');
    await user.click(button);
    await user.keyboard('{/Shift}');
    await expect(args.onlaunch).toHaveBeenLastCalledWith(true);
    await user.unhover(button);
    await expect(args.onpoint).toHaveBeenLastCalledWith(false);
  }}
/>

<Story
  name="Nothing to launch"
  args={{ row: 1, enabled: false }}
  play={async ({ canvas, args }) => {
    const button = canvas.getByRole('button', { name: 'Launch row 2' });
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    button.focus();
    await expect(button).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(button);
    await expect(button).toHaveFocus();
    await expect(args.onlaunch).not.toHaveBeenCalled();
  }}
/>

<Story
  name="Waiting"
  args={{ since: performance.now() }}
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Launch row 1, waiting' }));
    await expect(args.onlaunch).toHaveBeenCalledTimes(1);
  }}
/>

<style>
  @layer components {
    .stage {
      inline-size: calc(var(--size-control-sm) + var(--size-control));
      block-size: calc(var(--size-cell-row) - var(--space-cell));
    }
  }
</style>
