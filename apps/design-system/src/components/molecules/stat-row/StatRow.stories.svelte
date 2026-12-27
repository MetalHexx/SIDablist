<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import StatRow from './StatRow.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/StatRow',
    component: StatRow,
    args: { label: 'Buffer', value: 42, unit: 'ms' },
  });
</script>

<Story
  name="Default"
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('status', { name: 'Buffer' })).toHaveTextContent('42ms');
    await expect(canvas.queryByText('Warning')).toBeNull();
  }}
/>

<Story
  name="Warning"
  args={{ tone: 'warning', value: 480 }}
  play={async ({ canvas }) => {
    await expect(canvas.getByText('Warning')).toBeInTheDocument();
    await expect(canvas.getByRole('status', { name: 'Buffer' })).toHaveTextContent('480ms');
  }}
/>

<Story name="Warning (light)" globals={{ theme: 'light' }} args={{ tone: 'warning' }} />
