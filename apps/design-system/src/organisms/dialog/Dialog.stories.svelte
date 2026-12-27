<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, waitFor } from 'storybook/test';
  import Button from '../../atoms/button/Button.svelte';
  import Dialog from './Dialog.svelte';

  const { Story } = defineMeta({
    title: 'Organisms/Dialog',
    component: Dialog,
    args: { open: false, title: 'Settings', onclose: fn() },
  });
</script>

<script lang="ts">
  let escaped = $state(false);
  let closedByButton = $state(false);
  let withFooter = $state(true);
  let clickedOutside = $state(true);
  let oversized = $state(true);
</script>

{#snippet body()}
  <p class="body">Changes apply at once.</p>
{/snippet}

{#snippet footer()}
  <Button variant="secondary">Cancel</Button>
  <Button>Save</Button>
{/snippet}

<Story
  name="Escape closes and returns focus"
  play={async ({ canvas, args }) => {
    const trigger = canvas.getByRole('button', { name: 'Open settings' });
    await userEvent.click(trigger);
    const dialog = await canvas.findByRole('dialog', { name: 'Settings' });
    await expect(dialog.contains(dialog.ownerDocument.activeElement)).toBe(true);

    // A synthetic key press never reaches the browser's own Escape handling, so raise the event it would.
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(canvas.queryByRole('dialog')).toBeNull());
    await expect(args.onclose).toHaveBeenCalledTimes(1);
    await expect(trigger).toHaveFocus();
  }}
>
  {#snippet template(args)}
    <Button onclick={() => (escaped = true)}>Open settings</Button>
    <Dialog title={args.title} onclose={args.onclose} bind:open={escaped}>
      {@render body()}
    </Dialog>
  {/snippet}
</Story>

<Story
  name="Close button"
  play={async ({ canvas, args }) => {
    const trigger = canvas.getByRole('button', { name: 'Open settings' });
    await userEvent.click(trigger);
    await userEvent.click(await canvas.findByRole('button', { name: 'Close' }));
    await waitFor(() => expect(canvas.queryByRole('dialog')).toBeNull());
    await expect(args.onclose).toHaveBeenCalledTimes(1);
    await expect(trigger).toHaveFocus();
  }}
>
  {#snippet template(args)}
    <Button onclick={() => (closedByButton = true)}>Open settings</Button>
    <Dialog title={args.title} onclose={args.onclose} bind:open={closedByButton}>
      {@render body()}
    </Dialog>
  {/snippet}
</Story>

<Story
  name="With footer"
  play={async ({ canvas }) => {
    const dialog = await canvas.findByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  }}
>
  {#snippet template(args)}
    <Dialog title={args.title} onclose={args.onclose} bind:open={withFooter} {footer}>
      {@render body()}
    </Dialog>
  {/snippet}
</Story>

<Story
  name="Backdrop click does not close"
  play={async ({ canvas, args }) => {
    const dialog = await canvas.findByRole('dialog', { name: 'Settings' });
    dialog.click();
    await expect(dialog).toBeVisible();
    await expect(args.onclose).not.toHaveBeenCalled();
  }}
>
  {#snippet template(args)}
    <Dialog title={args.title} onclose={args.onclose} bind:open={clickedOutside}>
      {@render body()}
    </Dialog>
  {/snippet}
</Story>

<Story
  name="Too tall for the window"
  play={async ({ canvas }) => {
    const dialog = await canvas.findByRole('dialog', { name: 'Settings' });
    const view = dialog.ownerDocument.documentElement;
    const titlebar = parseFloat(getComputedStyle(view).getPropertyValue('--size-titlebar'));
    const box = dialog.getBoundingClientRect();
    await expect(box.top).toBeGreaterThan(titlebar);
    await expect(view.clientHeight - box.bottom).toBeGreaterThan(titlebar);
    await expect(box.left).toBeGreaterThan(titlebar);
    await expect(view.clientWidth - box.right).toBeGreaterThan(titlebar);
  }}
>
  {#snippet template(args)}
    <Dialog title={args.title} onclose={args.onclose} bind:open={oversized}>
      <div class="tall">{@render body()}</div>
    </Dialog>
  {/snippet}
</Story>

<style>
  @layer components {
    .body {
      padding: var(--space-5);
    }

    .tall {
      flex: none;
      block-size: calc(2 * var(--size-dialog-h));
    }
  }
</style>
