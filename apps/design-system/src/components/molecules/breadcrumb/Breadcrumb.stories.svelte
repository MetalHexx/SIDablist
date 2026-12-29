<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, within } from 'storybook/test';
  import Breadcrumb from './Breadcrumb.svelte';

  const { Story } = defineMeta({
    title: 'Molecules/Breadcrumb',
    component: Breadcrumb,
    args: { labels: ['Covers', 'Depeche Mode'], label: 'Selection', meta: '1,234 tunes' },
  });
</script>

<Story
  name="Nested trail with a note"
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
  name="One step, no note"
  args={{ labels: ['Composers'], meta: undefined }}
  play={async ({ canvas }) => {
    await expect(canvas.getAllByRole('listitem')).toHaveLength(1);
    await expect(canvas.getByRole('navigation', { name: 'Selection' })).toBeInTheDocument();
  }}
/>
