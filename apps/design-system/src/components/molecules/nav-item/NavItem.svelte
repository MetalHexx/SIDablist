<script lang="ts">
  interface Props {
    label: string;
    current?: boolean;
    onclick?: (event: MouseEvent) => void;
  }

  let { label, current = false, onclick }: Props = $props();
</script>

<button class="item" type="button" aria-current={current ? 'page' : undefined} {onclick}>
  {label}
</button>

<style>
  @layer components {
    .item {
      display: block;
      inline-size: 100%;
      block-size: var(--size-nav-item);
      padding-inline: var(--space-4);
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
