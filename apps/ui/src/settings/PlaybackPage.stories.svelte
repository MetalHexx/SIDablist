<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import PlaybackPage from './PlaybackPage.svelte';

  const { Story } = defineMeta({
    title: 'Settings/PlaybackPage',
    component: PlaybackPage,
    args: { sync: 'beat', onsync: fn() },
  });
</script>

<Story
  name="Sync holds the beat"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('radiogroup', { name: 'Sync' })).toBeVisible();
    await expect(canvas.getByRole('radio', { name: 'Beat' })).toBeChecked();
    await userEvent.click(canvas.getByRole('radio', { name: 'Tempo' }));
    await expect(args.onsync).toHaveBeenLastCalledWith('tempo');
  }}
/>

<Story
  name="Sync holds the tempo"
  args={{ sync: 'tempo' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('radio', { name: 'Tempo' })).toBeChecked();
  }}
/>
