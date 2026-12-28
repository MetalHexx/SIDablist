<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import ReadingStatus from './ReadingStatus.svelte';

  const { Story } = defineMeta({
    title: 'Browser/ReadingStatus',
    component: ReadingStatus,
    args: { name: 'HVSC', read: 34210, total: 61722 },
  });
</script>

<Story
  name="Reading"
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('status')).toHaveTextContent('Reading HVSC, 34,210 / 61,722');
    await expect(canvas.getByRole('progressbar', { name: 'Reading HVSC' })).toHaveAttribute(
      'value',
      '34210',
    );
  }}
/>
