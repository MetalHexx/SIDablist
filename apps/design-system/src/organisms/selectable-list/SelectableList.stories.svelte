<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import Button from '../../atoms/button/Button.svelte';
  import Switch from '../../atoms/switch/Switch.svelte';
  import SelectableList from './SelectableList.svelte';

  interface Item {
    id: string;
    name: string;
    disabled?: boolean;
  }

  const ITEMS: Item[] = [
    { id: 'a', name: 'Item one' },
    { id: 'b', name: 'Item two', disabled: true },
    { id: 'c', name: 'Item three' },
    { id: 'd', name: 'Ultimate 64' },
  ];

  const { Story } = defineMeta({
    title: 'Organisms/SelectableList',
    component: SelectableList,
    args: { onselect: fn() },
  });
</script>

<script lang="ts">
  let selectedByKeys = $state<string | null>(null);
  let selectedSwitches = $state<string | null>('a');
  let off = $state<Record<string, boolean>>({ b: true });

  const withSwitches = $derived(
    ITEMS.map((item) => ({ ...item, disabled: off[item.id] === true })),
  );
</script>

{#snippet row(item: Item)}
  {item.name}
{/snippet}

<Story
  name="Keyboard"
  play={async ({ canvas, args }) => {
    const first = canvas.getByRole('button', { name: 'Item one' });
    await expect(canvas.getByRole('list', { name: 'Items' })).toBeInTheDocument();

    await userEvent.tab();
    await expect(first).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    await expect(canvas.getByRole('button', { name: 'Item three' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    await expect(canvas.getByRole('button', { name: 'Ultimate 64' })).toHaveFocus();
    await userEvent.keyboard('{Home}');
    await expect(first).toHaveFocus();
    await userEvent.keyboard('{End}');
    await expect(canvas.getByRole('button', { name: 'Ultimate 64' })).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    await expect(first).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    await expect(first).toHaveAttribute('aria-current', 'true');
    await expect(args.onselect).toHaveBeenLastCalledWith('a');
    await userEvent.keyboard('{ArrowDown} ');
    await expect(args.onselect).toHaveBeenLastCalledWith('c');
  }}
>
  {#snippet template(args)}
    <SelectableList
      items={ITEMS}
      label="Items"
      onselect={args.onselect}
      bind:selected={selectedByKeys}
      {row}
    />
    <Button variant="secondary">After the list</Button>
  {/snippet}
</Story>

<Story
  name="One tab stop"
  play={async ({ canvas }) => {
    await userEvent.tab();
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'After the list' })).toHaveFocus();
    await userEvent.tab({ shift: true });
    await expect(canvas.getByRole('button', { name: 'Item three' })).toHaveFocus();
    await expect(canvas.getByRole('button', { name: 'Item one' })).toHaveAttribute(
      'tabindex',
      '-1',
    );
  }}
>
  {#snippet template(args)}
    <SelectableList items={ITEMS} label="Items" onselect={args.onselect} {row} />
    <Button variant="secondary">After the list</Button>
  {/snippet}
</Story>

<Story
  name="Disabled items"
  play={async ({ canvas, args }) => {
    const disabled = canvas.getByRole('button', { name: 'Item two' });
    await expect(disabled).toBeDisabled();
    await userEvent.click(disabled);
    await expect(args.onselect).not.toHaveBeenCalled();
  }}
>
  {#snippet template(args)}
    <SelectableList items={ITEMS} label="Items" onselect={args.onselect} {row} />
  {/snippet}
</Story>

<Story
  name="Selected (light)"
  globals={{ theme: 'light' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Item three' })).toHaveAttribute(
      'aria-current',
      'true',
    );
  }}
>
  {#snippet template()}
    <SelectableList items={ITEMS} label="Items" selected="c" {row} />
  {/snippet}
</Story>

<Story
  name="Rows with a trailing switch"
  play={async ({ canvas, args }) => {
    const select = canvas.getByRole('button', { name: 'Item one' });
    await userEvent.tab();
    await expect(select).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole('switch', { name: 'Item one on' })).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole('switch', { name: 'Item two on' })).toHaveFocus();

    const offItem = canvas.getByRole('button', { name: 'Item two' });
    await expect(offItem).toBeDisabled();
    await userEvent.keyboard(' ');
    await expect(canvas.getByRole('switch', { name: 'Item two on' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(offItem).toBeEnabled();
    await expect(args.onselect).not.toHaveBeenCalled();
  }}
>
  {#snippet template(args)}
    <SelectableList
      items={withSwitches}
      label="Items"
      onselect={args.onselect}
      bind:selected={selectedSwitches}
      {row}
    >
      {#snippet trailing(item)}
        <Switch
          label={`${item.name} on`}
          checked={off[item.id] !== true}
          onchange={(checked) => (off[item.id] = !checked)}
        />
      {/snippet}
    </SelectableList>
  {/snippet}
</Story>
