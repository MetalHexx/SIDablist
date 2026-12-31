<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, userEvent } from 'storybook/test';
  import Notice from './Notice.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Notice',
    component: Notice,
  });
</script>

<script lang="ts">
  let open = $state(false);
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

<Story
  name="Opened later"
  play={async ({ canvas }) => {
    const line = canvas.getByRole('status');
    await expect(line.textContent).toBe('');
    await expect(line.getBoundingClientRect().height).toBe(0);
    await userEvent.click(canvas.getByRole('button', { name: 'Open the notice' }));
    // The same element, so the text is a change to a region that was already there.
    await expect(canvas.getByRole('status')).toBe(line);
    await expect(line).toHaveTextContent('Some of them.');
    await expect(line).toBeVisible();
  }}
>
  {#snippet template()}
    <button onclick={() => (open = true)}>Open the notice</button>
    <Notice {open}>Some of them.</Notice>
  {/snippet}
</Story>
