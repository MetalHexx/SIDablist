<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import type { ComponentProps } from 'svelte';
  import { expect } from 'storybook/test';
  import FoldedTrack from './FoldedTrack.svelte';

  const { Story } = defineMeta({
    title: 'Session/Folded track',
    component: FoldedTrack,
    args: {
      name: 'Track 1',
      color: 14,
      loaded: null,
      since: null,
      ending: false,
      light: null,
      control: 'track/1/fold',
    },
  });
</script>

<!-- The room the grid gives a folded track. -->
{#snippet stage(args: ComponentProps<typeof FoldedTrack>)}
  <div class="stage">
    <FoldedTrack {...args} />
  </div>
{/snippet}

<Story
  template={stage}
  name="Nothing"
  play={async ({ canvas }) => {
    await expect(canvas.getByText('Track 1')).toBeVisible();
    await expect(canvas.queryByRole('img')).toBeNull();
    await expect(canvas.queryByRole('button')).toBeNull();
  }}
/>

<Story
  template={stage}
  name="Playing"
  args={{ loaded: 'playing' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'Playing' })).toBeVisible();
  }}
/>

<Story
  template={stage}
  name="Paused"
  args={{ loaded: 'paused' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'Paused' })).toBeVisible();
  }}
/>

<Story
  template={stage}
  name="Waiting"
  args={{ since: performance.now() }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'Waiting' })).toBeInTheDocument();
  }}
/>

<Story
  template={stage}
  name="About to be taken over"
  args={{ loaded: 'playing', ending: true }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'About to stop' })).toBeVisible();
  }}
/>

<!-- A dimmed strip is faint on purpose, and only while a row is pointed at: contrast is not asked of it. -->
<Story
  template={stage}
  name="Dimmed"
  args={{ light: 'dim' }}
  parameters={{ a11y: { config: { rules: [{ id: 'color-contrast', enabled: false }] } } }}
/>

<style>
  @layer components {
    .stage {
      block-size: calc(var(--size-cell-row) * 6);
    }
  }
</style>
