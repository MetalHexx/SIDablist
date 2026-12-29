<script lang="ts">
  import type { IconName } from '../../atoms/icon/Icon.svelte';
  import NavItem from '../../molecules/nav-item/NavItem.svelte';

  interface Props {
    items: readonly { id: string; label: string; icon?: IconName }[];
    /** The id of the current item. */
    current: string;
    /** Names the navigation landmark. */
    label: string;
    onselect: (id: string) => void;
  }

  let { items, current, label, onselect }: Props = $props();
</script>

<nav aria-label={label}>
  <ul class="list">
    {#each items as item (item.id)}
      <li>
        <NavItem
          label={item.label}
          icon={item.icon}
          current={item.id === current}
          onclick={() => onselect(item.id)}
        />
      </li>
    {/each}
  </ul>
</nav>

<style>
  @layer components {
    .list {
      display: flex;
      flex-direction: column;
      gap: var(--space-0);
      margin: 0;
      padding: var(--space-3);
      list-style: none;
    }
  }
</style>
