<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import Readout from './Readout.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Readout',
    component: Readout,
  });
</script>

<Story name="Number" args={{ value: 12.4, label: 'Jitter' }} />

<Story name="With unit" args={{ value: 0.8, unit: 'ms', label: 'Jitter' }} />
