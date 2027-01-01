<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import type { Live } from '../../../utils/live.js';
  import ProgressRing from './ProgressRing.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/ProgressRing',
    component: ProgressRing,
    args: { value: 50, max: 100, label: 'Scan progress' },
  });

  let painter: ((next: number) => void) | undefined;
  const live: Live<number> = (paint) => {
    painter = paint;
    return () => {
      painter = undefined;
    };
  };
</script>

<Story
  name="Empty"
  args={{ value: 0 }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Scan progress' })).toHaveAttribute(
      'aria-valuenow',
      '0',
    );
  }}
/>

<Story
  name="Half way"
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Scan progress' })).toHaveAttribute(
      'aria-valuenow',
      '50',
    );
  }}
/>

<Story
  name="With a mark"
  args={{ mark: 75 }}
  play={async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('.mark')).toBeInTheDocument();
  }}
/>

<Story
  name="Open-ended"
  args={{ openEnded: true, mark: 75 }}
  play={async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Scan progress' })).not.toHaveAttribute(
      'aria-valuenow',
    );
    await expect(canvasElement.querySelector('.mark')).toBeNull();
  }}
/>

<Story
  name="Painted live"
  args={{ value: 1, max: 4 }}
  play={async ({ canvas }) => {
    const ring = canvas.getByRole('progressbar', { name: 'Scan progress' });
    await expect(ring).toHaveAttribute('aria-valuenow', '25');
    painter?.(3);
    await expect(ring).toHaveAttribute('aria-valuenow', '75');
    painter?.(9);
    await expect(ring).toHaveAttribute('aria-valuenow', '100');
  }}
>
  {#snippet template(args)}
    <ProgressRing {...args} {live} />
  {/snippet}
</Story>
