<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, userEvent, waitFor } from 'storybook/test';
  import Tooltip from './Tooltip.svelte';
  import Button from '../button/Button.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Tooltip',
    component: Tooltip,
    args: { text: 'Save the set' },
  });
</script>

<Story
  name="Tooltip"
  play={async ({ canvas, canvasElement }) => {
    const tip = canvasElement.querySelector<HTMLElement>('[role="tooltip"]')!;
    await expect(tip).not.toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Save' })).toHaveAccessibleDescription(
      'Save the set',
    );
  }}
>
  {#snippet template(args)}
    <Tooltip {...args}>
      {#snippet children(describedby)}
        <Button {...describedby}>Save</Button>
      {/snippet}
    </Tooltip>
  {/snippet}
</Story>

<Story
  name="Shows on hover"
  play={async ({ canvas, canvasElement }) => {
    const tip = canvasElement.querySelector<HTMLElement>('[role="tooltip"]')!;
    await userEvent.hover(canvas.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(tip).toBeVisible(), { timeout: 3000 });
    // It opens just under its trigger, not where the page happens to put a popover.
    const trigger = canvas.getByRole('button', { name: 'Save' }).getBoundingClientRect();
    const box = tip.getBoundingClientRect();
    await expect(box.top).toBeGreaterThanOrEqual(trigger.bottom);
    await expect(box.top - trigger.bottom).toBeLessThan(trigger.height);
    await userEvent.unhover(canvas.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(tip).not.toBeVisible());
  }}
>
  {#snippet template(args)}
    <Tooltip {...args}>
      {#snippet children(describedby)}
        <Button {...describedby}>Save</Button>
      {/snippet}
    </Tooltip>
  {/snippet}
</Story>

<Story
  name="Shows on focus, hides on Escape"
  play={async ({ canvas, canvasElement }) => {
    const tip = canvasElement.querySelector<HTMLElement>('[role="tooltip"]')!;
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Save' })).toHaveFocus();
    await waitFor(() => expect(tip).toBeVisible());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(tip).not.toBeVisible());
  }}
>
  {#snippet template(args)}
    <Tooltip {...args}>
      {#snippet children(describedby)}
        <Button {...describedby}>Save</Button>
      {/snippet}
    </Tooltip>
  {/snippet}
</Story>

<Story
  name="Trigger by id"
  play={async ({ canvas, canvasElement }) => {
    const tip = canvasElement.querySelector<HTMLElement>('[role="tooltip"]')!;
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Save' })).toHaveFocus();
    await waitFor(() => expect(tip).toBeVisible());
  }}
>
  {#snippet template(args)}
    <Button id="save-trigger">Save</Button>
    <Tooltip {...args} for="save-trigger" />
  {/snippet}
</Story>
