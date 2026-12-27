<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import SelectableList from '../../organisms/selectable-list/SelectableList.svelte';
  import ListAndDetail from './ListAndDetail.svelte';

  const { Story } = defineMeta({ title: 'Templates/ListAndDetail', component: ListAndDetail });

  const ITEMS = [
    { id: 'a', name: 'Item one' },
    { id: 'b', name: 'Item two' },
  ];

  const MANY = Array.from({ length: 30 }, (_, i) => ({ id: `${i}`, name: `Item ${i + 1}` }));
</script>

{#snippet items(selected: string | null)}
  <SelectableList items={ITEMS} {selected} label="Items">
    {#snippet row(item)}
      {item.name}
    {/snippet}
  </SelectableList>
{/snippet}

{#snippet detail()}
  <section class="detail" aria-label="Item details">
    <p>Details</p>
  </section>
{/snippet}

<Story
  name="Side by side"
  play={async ({ canvas }) => {
    const list = canvas.getByRole('list', { name: 'Items' }).getBoundingClientRect();
    const detail = canvas.getByRole('region', { name: 'Item details' }).getBoundingClientRect();
    await expect(detail.left).toBeGreaterThanOrEqual(list.right);
    await expect(detail.top).toBeLessThan(list.bottom);
  }}
>
  {#snippet template()}
    <div class="stage">
      <ListAndDetail {detail}>
        {#snippet list()}
          {@render items('a')}
        {/snippet}
      </ListAndDetail>
    </div>
  {/snippet}
</Story>

<Story
  name="Stacked at the compact size"
  play={async ({ canvas }) => {
    const list = canvas.getByRole('list', { name: 'Items' }).getBoundingClientRect();
    const detail = canvas.getByRole('region', { name: 'Item details' }).getBoundingClientRect();
    await expect(detail.top).toBeGreaterThanOrEqual(list.bottom);
  }}
>
  {#snippet template()}
    <div class="stage" data-compact>
      <ListAndDetail {detail}>
        {#snippet list()}
          {@render items('a')}
        {/snippet}
      </ListAndDetail>
    </div>
  {/snippet}
</Story>

<Story
  name="Stacked with a long list"
  play={async ({ canvas }) => {
    const layout = canvas.getByRole('list', { name: 'Items' }).closest('.layout') as HTMLElement;
    const [list, slot] = [...layout.children] as HTMLElement[];
    // The list scrolls inside its share; the detail always gets the larger one.
    await expect(slot.clientHeight).toBeGreaterThan(list.clientHeight);
    await expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
  }}
>
  {#snippet template()}
    <div class="stage" data-compact>
      <ListAndDetail {detail}>
        {#snippet list()}
          <SelectableList items={MANY} selected="0" label="Items">
            {#snippet row(item)}
              {item.name}
            {/snippet}
          </SelectableList>
        {/snippet}
      </ListAndDetail>
    </div>
  {/snippet}
</Story>

<Story
  name="Nothing selected"
  play={async ({ canvas }) => {
    await expect(canvas.getByText('Select an item')).toBeInTheDocument();
    await expect(canvas.queryByRole('region', { name: 'Item details' })).toBeNull();
  }}
>
  {#snippet template()}
    <div class="stage">
      <ListAndDetail>
        {#snippet list()}
          {@render items(null)}
        {/snippet}
        {#snippet emptyDetail()}
          <p class="empty">Select an item</p>
        {/snippet}
      </ListAndDetail>
    </div>
  {/snippet}
</Story>

<style>
  @layer components {
    .stage {
      inline-size: var(--size-dialog-w);
      block-size: var(--size-list-max);
      border: var(--size-line) solid var(--border);
    }

    .stage[data-compact] {
      inline-size: var(--size-list-max);
    }

    .detail,
    .empty {
      padding: var(--space-5);
    }
  }
</style>
