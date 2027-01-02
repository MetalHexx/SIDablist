<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import Icon, { ICON_PATHS, type IconName } from './Icon.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Icon',
    component: Icon,
    args: { name: 'gear' },
  });

  const names = Object.keys(ICON_PATHS) as IconName[];
</script>

<Story name="Every icon">
  {#snippet template()}
    <div>
      {#each names as name (name)}
        <Icon {name} />
      {/each}
    </div>
  {/snippet}
</Story>

<Story
  name="Named"
  args={{ name: 'gear', label: 'Settings' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'Settings' })).toBeInTheDocument();
  }}
/>

<Story
  name="Decorative"
  args={{ name: 'close' }}
  play={async ({ canvas }) => {
    await expect(canvas.queryByRole('img')).toBeNull();
  }}
/>

<Story
  name="Filled"
  args={{ name: 'play-fill', label: 'Play' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'Play' })).toBeInTheDocument();
  }}
/>
