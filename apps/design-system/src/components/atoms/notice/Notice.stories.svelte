<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import Notice from './Notice.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Notice',
    component: Notice,
  });
</script>

<Story
  name="Default"
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('status')).toHaveTextContent(
      'No file has every word. Showing files with some of them.',
    );
  }}
>
  {#snippet template()}
    <Notice>No file has every word. Showing files with some of them.</Notice>
  {/snippet}
</Story>
