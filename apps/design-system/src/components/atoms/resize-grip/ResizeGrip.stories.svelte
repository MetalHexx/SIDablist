<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fireEvent, fn, userEvent } from 'storybook/test';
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
    await expect(args.onresize).toHaveBeenLastCalledWith(210, true, { alt: false });
    await userEvent.keyboard('{ArrowLeft}');
    await expect(args.onresize).toHaveBeenLastCalledWith(190, true, { alt: false });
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
    await expect(args.onresize).toHaveBeenLastCalledWith(210, true, { alt: false });
    await userEvent.keyboard('{ArrowUp}');
    await expect(args.onresize).toHaveBeenLastCalledWith(190, true, { alt: false });
  }}
/>

<Story
  name="Limits"
  args={{ value: 295 }}
  template={frame}
  play={async ({ args }) => {
    await userEvent.tab();
    await userEvent.keyboard('{ArrowRight}');
    await expect(args.onresize).toHaveBeenLastCalledWith(300, true, { alt: false });
    await userEvent.keyboard('{Home}');
    await expect(args.onresize).toHaveBeenLastCalledWith(120, true, { alt: false });
    await userEvent.keyboard('{End}');
    await expect(args.onresize).toHaveBeenLastCalledWith(300, true, { alt: false });
  }}
/>

<Story
  name="Double-click restores"
  args={{ onrestore: fn() }}
  template={frame}
  play={async ({ canvas, args }) => {
    await userEvent.dblClick(canvas.getByRole('separator', { name: 'Browser width' }));
    await expect(args.onrestore).toHaveBeenCalledTimes(1);
    await expect(args.onresize).not.toHaveBeenCalled();
  }}
/>

<Story
  name="Alt is passed on"
  template={frame}
  play={async ({ canvas, args }) => {
    const grip = canvas.getByRole('separator', { name: 'Browser width' });
    await userEvent.tab();
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
    await expect(args.onresize).toHaveBeenLastCalledWith(210, true, { alt: true });

    await fireEvent.pointerDown(grip, { button: 0, clientX: 0 });
    await fireEvent.pointerMove(grip, { clientX: 30, altKey: true });
    await expect(args.onresize).toHaveBeenLastCalledWith(230, false, { alt: true });
    await fireEvent.pointerUp(grip, { clientX: 30, altKey: true });
    await expect(args.onresize).toHaveBeenLastCalledWith(230, true, { alt: true });
  }}
/>

<Story
  name="Escape cancels"
  args={{ oncancel: fn() }}
  template={frame}
  play={async ({ canvas, args }) => {
    const grip = canvas.getByRole('separator', { name: 'Browser width' });
    const heard = fn();
    window.addEventListener('keydown', heard);
    try {
      await fireEvent.pointerDown(grip, { button: 0, clientX: 0 });
      await fireEvent.pointerMove(grip, { clientX: 30 });
      await userEvent.keyboard('{Escape}');
      await expect(args.oncancel).toHaveBeenCalledTimes(1);
      await expect(heard).not.toHaveBeenCalled();
      await fireEvent.pointerUp(grip, { clientX: 30 });
      await expect(args.onresize).toHaveBeenCalledTimes(1);
      await expect(args.onresize).toHaveBeenLastCalledWith(230, false, { alt: false });

      // With no drag under way, Escape is not the grip's to take.
      await userEvent.keyboard('{Escape}');
      await expect(heard).toHaveBeenCalledTimes(1);

      await fireEvent.pointerDown(grip, { button: 0, clientX: 0 });
      await fireEvent.pointerCancel(grip);
      await expect(args.oncancel).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener('keydown', heard);
    }
  }}
/>

<Story
  name="Passes data attributes"
  args={{ 'data-tip': 'Drag to resize' }}
  template={frame}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('separator')).toHaveAttribute('data-tip', 'Drag to resize');
  }}
/>

<Story
  name="Pointer only"
  args={{ focusable: false }}
  template={frame}
  play={async ({ canvas, args }) => {
    const grip = canvas.getByRole('separator', { name: 'Browser width' });
    await userEvent.tab();
    await expect(grip).not.toHaveFocus();
    await expect(grip).not.toHaveAttribute('tabindex');

    await fireEvent.pointerDown(grip, { button: 0, clientX: 0 });
    await fireEvent.pointerMove(grip, { clientX: -30 });
    await fireEvent.pointerUp(grip, { clientX: -30 });
    await expect(args.onresize).toHaveBeenLastCalledWith(170, true, { alt: false });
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
