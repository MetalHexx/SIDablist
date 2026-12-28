<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import ResizeGrip from './ResizeGrip.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/ResizeGrip',
    component: ResizeGrip,
    args: {
      orientation: 'vertical',
      value: 200,
      min: 120,
      max: 300,
      label: 'Browser width',
      onresize: fn(),
    },
  });
</script>

{#snippet frame(args: ComponentProps<typeof ResizeGrip>)}
  <div class="frame">
    <ResizeGrip {...args} />
  </div>
{/snippet}

<Story
  name="Vertical"
  template={frame}
  play={async ({ canvas, args }) => {
    const grip = canvas.getByRole('separator', { name: 'Browser width' });
    await expect(grip).toHaveAttribute('aria-valuenow', '200');
    await userEvent.tab();
    await expect(grip).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(args.onresize).toHaveBeenLastCalledWith(210, true);
    await userEvent.keyboard('{ArrowLeft}');
    await expect(args.onresize).toHaveBeenLastCalledWith(190, true);
  }}
/>

<Story
  name="Horizontal"
  args={{ orientation: 'horizontal', label: 'Strip height' }}
  template={frame}
  play={async ({ canvas, args }) => {
    await userEvent.tab();
    await expect(canvas.getByRole('separator')).toHaveAttribute('aria-orientation', 'horizontal');
    await userEvent.keyboard('{ArrowDown}');
    await expect(args.onresize).toHaveBeenLastCalledWith(210, true);
    await userEvent.keyboard('{ArrowUp}');
    await expect(args.onresize).toHaveBeenLastCalledWith(190, true);
  }}
/>

<Story
  name="Limits"
  args={{ value: 295 }}
  template={frame}
  play={async ({ args }) => {
    await userEvent.tab();
    await userEvent.keyboard('{ArrowRight}');
    await expect(args.onresize).toHaveBeenLastCalledWith(300, true);
    await userEvent.keyboard('{Home}');
    await expect(args.onresize).toHaveBeenLastCalledWith(120, true);
    await userEvent.keyboard('{End}');
    await expect(args.onresize).toHaveBeenLastCalledWith(300, true);
  }}
/>

<style>
  @layer components {
    .frame {
      display: flex;
      block-size: var(--size-row);
    }
  }
</style>
