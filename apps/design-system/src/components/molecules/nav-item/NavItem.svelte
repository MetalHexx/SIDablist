<script lang="ts">
  import Icon, { type IconName } from '../../atoms/icon/Icon.svelte';

  interface Props {
    label: string;
    /** Drawn before the label, decoratively. */
    icon?: IconName | undefined;
    current?: boolean;
    onclick?: (event: MouseEvent) => void;
  }

  let { label, icon, current = false, onclick }: Props = $props();
</script>

<button class="item" type="button" aria-current={current ? 'page' : undefined} {onclick}>
  {#if icon}
    <Icon name={icon} />
  {/if}
  <span>{label}</span>
</button>

<style>
  @layer components {
    .item {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      inline-size: 100%;
      block-size: var(--size-nav-item);
      padding-inline: var(--space-3);
      border-radius: var(--radius-md);
      color: var(--muted-foreground);
      font-size: var(--text-control);
      font-weight: var(--weight-medium);
      text-align: start;
      transition:
        background-color var(--motion-fast),
        color var(--motion-fast);
    }

    .item:hover,
    .item[aria-current='page'] {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
</style>
