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
    await expect(canvas.getByRole('region', { name: 'Session' })).toBeVisible();
  }}
/>

{#snippet filled()}
  <ViewPlaceholder view="session" active>
    <button type="button">The view</button>
  </ViewPlaceholder>
{/snippet}

<Story
  name="With a view"
  template={filled}
  play={async ({ canvas }) => {
    const view = canvas.getByRole('region', { name: 'Session' });
    await expect(canvas.getByRole('button', { name: 'The view' })).toBeVisible();
    // The view takes the place of its name.
    await expect(view).not.toHaveTextContent('Session');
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
