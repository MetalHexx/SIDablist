<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import Badge from './Badge.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Badge',
    component: Badge,
  });
</script>

<Story name="Default" args={{ variant: 'default' }}>
  {#snippet template(args)}
    <Badge {...args}>Default</Badge>
  {/snippet}
</Story>

<Story name="Secondary" args={{ variant: 'secondary' }}>
  {#snippet template(args)}
    <Badge {...args}>Secondary</Badge>
  {/snippet}
</Story>

<Story name="Outline" args={{ variant: 'outline' }}>
  {#snippet template(args)}
    <Badge {...args}>Outline</Badge>
  {/snippet}
</Story>

<Story name="Ok" args={{ variant: 'ok' }}>
  {#snippet template(args)}
    <Badge {...args}>Connected</Badge>
  {/snippet}
</Story>

<Story name="Warning" args={{ variant: 'warning' }}>
  {#snippet template(args)}
    <Badge {...args}>Late</Badge>
  {/snippet}
</Story>

<Story name="Destructive" args={{ variant: 'destructive' }}>
  {#snippet template(args)}
    <Badge {...args}>Failed</Badge>
  {/snippet}
</Story>

<Story name="Missing" args={{ variant: 'missing' }}>
  {#snippet template(args)}
    <Badge {...args}>Missing</Badge>
  {/snippet}
</Story>
