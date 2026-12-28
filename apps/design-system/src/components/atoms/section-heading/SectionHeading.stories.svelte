<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import SectionHeading from './SectionHeading.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/SectionHeading',
    component: SectionHeading,
  });
</script>

<Story
  name="Default"
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('heading', { level: 3, name: 'Timing' })).toBeInTheDocument();
  }}
>
  {#snippet template()}
    <SectionHeading>Timing</SectionHeading>
  {/snippet}
</Story>
