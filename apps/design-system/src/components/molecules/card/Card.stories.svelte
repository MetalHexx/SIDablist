<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import Card from './Card.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/Card',
    component: Card,
  });
</script>

<Story
  name="Default"
  play={async ({ canvas }) => {
    await expect(canvas.getByText('Player controls')).toBeVisible();
  }}
>
  {#snippet template()}
    <Card>
      <p>Player controls</p>
    </Card>
  {/snippet}
</Story>
