<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect } from 'storybook/test';
  import SelectableList from '../../organisms/selectable-list/SelectableList.svelte';
  import ListAndDetail from './ListAndDetail.svelte';

  const { Story } = defineMeta({ title: 'Templates/ListAndDetail', component: ListAndDetail });

  const DEVICES = [
    { id: 'a', name: 'Commodore 64' },
    { id: 'b', name: 'SIDKick' },
  ];
</script>

{#snippet devices(selected: string | null)}
  <SelectableList items={DEVICES} {selected} label="Devices">
    {#snippet row(item)}
      {item.name}
    {/snippet}
  </SelectableList>
{/snippet}

{#snippet detail()}
  <section class="detail" aria-label="Device details">
    <p>Details</p>
  </section>
{/snippet}

<Story
  name="Side by side"
  play={async ({ canvas }) => {
    const list = canvas.getByRole('list', { name: 'Devices' }).getBoundingClientRect();
    const detail = canvas.getByRole('region', { name: 'Device details' }).getBoundingClientRect();
    await expect(detail.left).toBeGreaterThanOrEqual(list.right);
    await expect(detail.top).toBeLessThan(list.bottom);
  }}
>
  {#snippet template()}
    <div class="stage">
      <ListAndDetail {detail}>
        {#snippet list()}
          {@render devices('a')}
        {/snippet}
      </ListAndDetail>
    </div>
  {/snippet}
</Story>

<Story
  name="Stacked at the compact size"
  play={async ({ canvas }) => {
    const list = canvas.getByRole('list', { name: 'Devices' }).getBoundingClientRect();
    const detail = canvas.getByRole('region', { name: 'Device details' }).getBoundingClientRect();
    await expect(detail.top).toBeGreaterThanOrEqual(list.bottom);
  }}
>
  {#snippet template()}
    <div class="stage" data-compact>
      <ListAndDetail {detail}>
        {#snippet list()}
          {@render devices('a')}
        {/snippet}
      </ListAndDetail>
    </div>
  {/snippet}
</Story>

<Story
  name="Nothing selected"
  play={async ({ canvas }) => {
    await expect(canvas.getByText('Select a device')).toBeInTheDocument();
    await expect(canvas.queryByRole('region', { name: 'Device details' })).toBeNull();
  }}
>
  {#snippet template()}
    <div class="stage">
      <ListAndDetail>
        {#snippet list()}
          {@render devices(null)}
        {/snippet}
        {#snippet emptyDetail()}
          <p class="empty">Select a device</p>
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
