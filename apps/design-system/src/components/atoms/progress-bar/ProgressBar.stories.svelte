<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import ProgressBar from './ProgressBar.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/ProgressBar',
    component: ProgressBar,
    args: { value: 40, max: 100, label: 'Scan progress' },
  });
</script>

<Story
  name="Default"
  play={async ({ canvas }) => {
    const bar = canvas.getByRole('progressbar', { name: 'Scan progress' });
    await expect(bar).toHaveProperty('value', 40);
    await expect(bar).toHaveProperty('max', 100);
  }}
/>

<Story
  name="Small"
  args={{ size: 'sm' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Scan progress' })).toHaveProperty(
      'value',
      40,
    );
  }}
/>

<Story
  name="Full"
  args={{ value: 100 }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Scan progress' })).toHaveProperty(
      'value',
      100,
    );
  }}
/>
