<script lang="ts">
  import type { Snippet } from 'svelte';
  import IconButton from '../../atoms/icon-button/IconButton.svelte';

  interface Props {
    open: boolean;
    title: string;
    /** Called when Escape or the close button asks to close; `open` is already false by then. */
    onclose?: (() => void) | undefined;
    children: Snippet;
    footer?: Snippet;
  }

  let { open = $bindable(), title, onclose, children, footer }: Props = $props();

  const titleId = $props.id();

  // The native dialog moves focus in on showModal() and returns it to the opener on close(). The
  // attachment re-runs when `open` changes.
  function sync(dialog: HTMLDialogElement) {
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }

  function requestClose() {
    open = false;
    onclose?.();
  }

  function oncancel(event: Event) {
    event.preventDefault();
    requestClose();
  }
</script>

<!-- A backdrop click does not close the dialog; only Escape and the close button do. -->
<dialog
  {@attach sync}
  class="dialog"
  aria-labelledby={titleId}
  {oncancel}
  onclose={() => (open = false)}
>
  <header class="head">
    <h2 id={titleId} class="title">{title}</h2>
    <IconButton label="Close" icon="close" onclick={requestClose} />
  </header>
  <div class="body">
    {@render children()}
  </div>
  {#if footer}
    <footer class="foot">
      {@render footer()}
    </footer>
  {/if}
</dialog>

<style>
  @layer components {
    .dialog {
      inline-size: var(--size-dialog-w);

      /* A centered dialog this small stays clear of the title bar, by the same margin on every side. */
      max-inline-size: calc(100% - 2 * var(--size-titlebar) - var(--space-8));
      max-block-size: calc(100% - 2 * var(--size-titlebar) - var(--space-8));
      padding: 0;
      border: var(--size-line) solid var(--border);
      border-radius: var(--radius-xl);
      background: var(--popover);
      color: var(--popover-foreground);
      box-shadow: var(--shadow-lg);
    }

    .dialog[open] {
      display: flex;
      flex-direction: column;
    }

    .dialog::backdrop {
      background: var(--overlay);
    }

    .head {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-3);
      block-size: var(--size-dialog-head);
      padding-inline: var(--space-5) var(--space-3);
      border-block-end: var(--size-line) solid var(--border);
    }

    .title {
      min-inline-size: 0;
      overflow: hidden;
      font-size: var(--text-title);
      font-weight: var(--weight-strong);
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .body {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-block-size: 0;
      overflow: auto;
    }

    .foot {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: flex-end;
      gap: var(--space-3);
      padding: var(--space-4) var(--space-5);
      border-block-start: var(--size-line) solid var(--border);
    }
  }
</style>
