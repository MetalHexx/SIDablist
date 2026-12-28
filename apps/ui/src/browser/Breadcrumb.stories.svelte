<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, within } from 'storybook/test';
  import Breadcrumb from './Breadcrumb.svelte';

  const { Story } = defineMeta({
    title: 'Browser/Breadcrumb',
    component: Breadcrumb,
    args: { labels: ['Covers', 'Depeche Mode'], count: 1234 },
  });
</script>

<Story
  name="Nested selection"
  play={async ({ canvas }) => {
    const nav = canvas.getByRole('navigation', { name: 'Selection' });
    await expect(
      within(nav)
        .getAllByRole('listitem')
        .map((item) => item.textContent?.trim()),
    ).toEqual(['Covers', 'Depeche Mode']);
    await expect(within(nav).getByText('Depeche Mode').closest('li')).toHaveAttribute(
      'aria-current',
      'location',
    );
    await expect(canvas.getByText('1,234 tunes')).toBeInTheDocument();
  }}
/>

<Story
  name="Grouping only"
  args={{ labels: ['Composers'], count: 61722 }}
  play={async ({ canvas }) => {
    await expect(canvas.getAllByRole('listitem')).toHaveLength(1);
    await expect(canvas.getByText('61,722 tunes')).toBeInTheDocument();
  }}
/>

<Story
  name="One tune"
  args={{ labels: ['Sources', 'HVSC', 'DEMOS'], count: 1 }}
  play={async ({ canvas }) => {
    await expect(canvas.getByText('1 tune')).toBeInTheDocument();
  }}
/>
