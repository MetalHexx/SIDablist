<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import Badge from './Badge.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Badge',
    component: Badge,
  });
</script>

{#snippet all()}
  <div>
    <Badge variant="default">Default</Badge>
    <Badge variant="secondary">Secondary</Badge>
    <Badge variant="outline">Outline</Badge>
    <Badge variant="ok">Connected</Badge>
    <Badge variant="warning">Late</Badge>
    <Badge variant="destructive">Failed</Badge>
    <Badge variant="missing">Missing</Badge>
  </div>
{/snippet}

<Story name="Variants" template={all} />

<Story name="Variants (light)" globals={{ theme: 'light' }} template={all} />
