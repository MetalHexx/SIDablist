<script lang="ts" generics="Item extends { id: string; disabled?: boolean }">
  import type { Snippet } from 'svelte';
  import ListRow from '../../molecules/list-row/ListRow.svelte';

  interface Props {
    items: readonly Item[];
    /** The id of the selected item, or null. */
    selected?: string | null;
    /** Names the list. */
    label: string;
    /** The select button's content. */
    row: Snippet<[Item]>;
    /** The row's own controls, siblings of the select button. They stay usable on a disabled item. */
    trailing?: Snippet<[Item]>;
    onselect?: ((id: string) => void) | undefined;
  }

  let {
    items,
    selected = $bindable(null),
    label,
    row,
    trailing: trailingContent,
    onselect,
  }: Props = $props();

  const buttons: Record<string, HTMLButtonElement | null> = $state({});
  let lastFocused = $state<string | null>(null);

  const enabled = $derived(items.filter((item) => !item.disabled));
  const tabStop = $derived(
    [lastFocused, selected].find((id) => enabled.some((item) => item.id === id)) ??
      enabled[0]?.id ??
      null,
  );

  function select(item: Item) {
    if (item.disabled) return;
    selected = item.id;
    onselect?.(item.id);
  }

  function onfocusin(event: FocusEvent) {
    lastFocused = enabled.find((item) => buttons[item.id] === event.target)?.id ?? lastFocused;
  }

  function onkeydown(event: KeyboardEvent) {
    const index = enabled.findIndex((item) => buttons[item.id] === event.target);
    if (index < 0) return;
    let next: number;
    if (event.key === 'ArrowDown') next = Math.min(enabled.length - 1, index + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, index - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = enabled.length - 1;
    else return;
    event.preventDefault();
    buttons[enabled[next].id]?.focus();
  }
</script>

<!-- Focus and arrow keys on the select buttons bubble here; the list itself is not a widget. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<ul class="list" aria-label={label} {onfocusin} {onkeydown}>
  {#each items as item (item.id)}
    <ListRow
      bind:buttonRef={() => buttons[item.id] ?? null, (button) => (buttons[item.id] = button)}
      selected={item.id === selected}
      disabled={item.disabled ?? false}
      focusable={item.id === tabStop}
      onselect={() => select(item)}
    >
      {#snippet trailing()}
        {@render trailingContent?.(item)}
      {/snippet}
      {@render row(item)}
    </ListRow>
  {/each}
</ul>

<style>
  @layer components {
    .list {
      margin: 0;
      padding: 0;
      list-style: none;
    }
  }
</style>
