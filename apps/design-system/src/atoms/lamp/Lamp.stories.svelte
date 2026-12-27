<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import Lamp from './Lamp.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Lamp',
    component: Lamp,
  });
</script>

{#snippet all()}
  <div>
    <Lamp state="off" label="Off" />
    <Lamp state="ok" label="Ready" />
    <Lamp state="playing" label="Playing" />
    <Lamp state="warning" label="Late" />
    <Lamp state="missing" label="Missing" />
    <Lamp state="destructive" label="Failed" />
  </div>
{/snippet}

<Story
  name="States"
  template={all}
  play={async ({ canvas }) => {
    await expect(canvas.getByText('Playing')).toBeInTheDocument();
  }}
/>

<Story name="States (light)" globals={{ theme: 'light' }} template={all} />

<Story name="Pulsing" args={{ state: 'playing', label: 'Playing', pulse: true }} />
