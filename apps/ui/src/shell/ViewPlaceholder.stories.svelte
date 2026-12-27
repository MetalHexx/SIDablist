<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import ViewPlaceholder from './ViewPlaceholder.svelte';

  const { Story } = defineMeta({
    title: 'Shell/ViewPlaceholder',
    component: ViewPlaceholder,
    args: { view: 'session', active: true },
  });
</script>

<Story
  name="Active"
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('region', { name: 'Session View' })).toBeVisible();
  }}
/>

<Story
  name="Inactive stays mounted"
  args={{ view: 'dj', active: false }}
  play={async ({ canvasElement }) => {
    const view = canvasElement.querySelector('[data-view="dj"]');
    await expect(view).not.toBeNull();
    await expect(view).not.toBeVisible();
  }}
/>
