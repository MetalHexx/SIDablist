<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import Icon from '../../atoms/icon/Icon.svelte';
  import IconButton from '../../atoms/icon-button/IconButton.svelte';
  import ItemList from './ItemList.svelte';

  interface Folder {
    id: string;
    name: string;
    count: string;
  }

  const FOLDERS: Folder[] = [
    { id: 'music', name: 'Music', count: '1,204 tunes' },
    { id: 'demos', name: 'Demos', count: '86 tunes' },
    { id: 'games', name: 'Games', count: '412 tunes' },
  ];

  const onremove = fn();

  const { Story } = defineMeta({
    title: 'Organisms/ItemList',
    component: ItemList,
  });
</script>

{#snippet text(folder: Folder)}
  <Icon name="folder" />
  <span>{folder.name}</span>
  <span>{folder.count}</span>
{/snippet}

<Story
  name="Default"
  play={async ({ canvas }) => {
    const list = canvas.getByRole('list', { name: 'Folders' });
    await expect(list).toBeInTheDocument();
    await expect(canvas.getAllByRole('listitem')).toHaveLength(3);
    await expect(canvas.queryByRole('button')).toBeNull();
  }}
>
  {#snippet template()}
    <ItemList items={FOLDERS} label="Folders" row={text} />
  {/snippet}
</Story>

<Story
  name="Rows with a trailing button"
  play={async ({ canvas }) => {
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Remove Music' })).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Remove Demos' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(onremove).toHaveBeenLastCalledWith('demos');
  }}
>
  {#snippet template()}
    <ItemList items={FOLDERS} label="Folders">
      {#snippet row(folder)}
        {@render text(folder)}
        <IconButton
          label={`Remove ${folder.name}`}
          icon="trash"
          onclick={() => onremove(folder.id)}
        />
      {/snippet}
    </ItemList>
  {/snippet}
</Story>
