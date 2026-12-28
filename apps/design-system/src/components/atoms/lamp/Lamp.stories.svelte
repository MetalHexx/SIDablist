<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import Lamp from './Lamp.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Lamp',
    component: Lamp,
  });
</script>

<Story name="Off" args={{ state: 'off', label: 'Off' }} />

<Story name="Ok" args={{ state: 'ok', label: 'Ready' }} />

<Story
  name="Playing"
  args={{ state: 'playing', label: 'Playing' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByText('Playing')).toBeInTheDocument();
  }}
/>

<Story name="Warning" args={{ state: 'warning', label: 'Late' }} />

<Story name="Missing" args={{ state: 'missing', label: 'Missing' }} />

<Story name="Destructive" args={{ state: 'destructive', label: 'Failed' }} />

<Story name="Pulsing" args={{ state: 'playing', label: 'Playing', pulse: true }} />
