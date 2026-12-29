<script lang="ts">
  import type { Snippet } from 'svelte';
  import Dialog from '../../organisms/dialog/Dialog.svelte';

  interface Props {
    open: boolean;
    title: string;
    onclose?: () => void;
    /** The side navigation, usually a `SideNav`. */
    nav: Snippet;
    /** The current page; it scrolls on its own. */
    page: Snippet;
  }

  let { open = $bindable(), title, onclose, nav, page }: Props = $props();
</script>

<Dialog bind:open {title} {onclose}>
  <div class="layout">
    <div class="nav">{@render nav()}</div>
    <div class="page">{@render page()}</div>
  </div>
</Dialog>

<style>
  @layer components {
    .layout {
      display: grid;
      grid-template-columns: var(--size-settings-nav) minmax(0, 1fr);
      flex: 0 1 auto;
      block-size: calc(var(--size-dialog-h) - var(--size-dialog-head) - 2 * var(--size-line));
      min-block-size: 0;
    }

    .nav {
      min-block-size: 0;
      overflow: auto;
      border-inline-end: var(--size-line) solid var(--border);
    }

    .page {
      min-inline-size: 0;
      min-block-size: 0;
      padding: var(--space-6);
      overflow: auto;
    }
  }
</style>
