<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, userEvent, waitFor } from 'storybook/test';
  import Button from '../button/Button.svelte';
  import TooltipRegion from './TooltipRegion.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/TooltipRegion',
    component: TooltipRegion,
  });

  const LONG = 'A very long file name that cannot fit.txt';

  const tipIn = (canvasElement: HTMLElement) =>
    canvasElement.querySelector<HTMLElement>('[role="tooltip"]')!;

  const shows = (tip: HTMLElement) => waitFor(() => expect(tip).toBeVisible(), { timeout: 3000 });

  /** Longer than the delay before a hovered tip shows. */
  const pastDelay = () => new Promise((resolve) => setTimeout(resolve, 700));
</script>

<Story
  name="On hover with its keys"
  play={async ({ canvas, canvasElement }) => {
    const tip = tipIn(canvasElement);
    const save = canvas.getByRole('button', { name: 'Save' });
    await expect(tip).not.toBeVisible();
    await userEvent.hover(save);
    await shows(tip);
    await expect(tip).toHaveTextContent('Save the file Ctrl+S');
    await expect(tip.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      save.getBoundingClientRect().bottom,
    );
    await expect(save).not.toHaveAttribute('aria-describedby');
    await userEvent.unhover(save);
    await waitFor(() => expect(tip).not.toBeVisible());
  }}
>
  {#snippet template()}
    <TooltipRegion>
      <Button data-tip="Save the file" data-tip-keys="Ctrl+S">Save</Button>
    </TooltipRegion>
  {/snippet}
</Story>

<Story
  name="Cut short"
  play={async ({ canvas, canvasElement }) => {
    const tip = tipIn(canvasElement);
    await userEvent.hover(canvas.getByText(LONG));
    await shows(tip);
    await expect(tip).toHaveTextContent(LONG);
  }}
>
  {#snippet template()}
    <TooltipRegion>
      <div class="name" data-tip={LONG} data-tip-cut>{LONG}</div>
    </TooltipRegion>
  {/snippet}
</Story>

<Story
  name="Not cut"
  play={async ({ canvas, canvasElement }) => {
    await userEvent.hover(canvas.getByText('a.txt'));
    await pastDelay();
    await expect(tipIn(canvasElement)).not.toBeVisible();
  }}
>
  {#snippet template()}
    <TooltipRegion>
      <div class="name" data-tip="a.txt" data-tip-cut>a.txt</div>
    </TooltipRegion>
  {/snippet}
</Story>

<Story
  name="From the keyboard"
  play={async ({ canvas, canvasElement }) => {
    const tip = tipIn(canvasElement);
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: LONG })).toHaveFocus();
    await shows(tip);
    await expect(tip).toHaveTextContent(LONG);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(tip).not.toBeVisible());
  }}
>
  {#snippet template()}
    <TooltipRegion>
      <button type="button">
        <div class="name" data-tip={LONG} data-tip-cut>{LONG}</div>
      </button>
    </TooltipRegion>
  {/snippet}
</Story>

<Story
  name="Hides on scroll"
  play={async ({ canvas, canvasElement }) => {
    const tip = tipIn(canvasElement);
    const first = canvas.getByRole('button', { name: 'First' });
    await userEvent.hover(first);
    await shows(tip);
    first.parentElement!.scrollTop = first.offsetHeight;
    await waitFor(() => expect(tip).not.toBeVisible());
  }}
>
  {#snippet template()}
    <TooltipRegion>
      <div class="scroller">
        <Button data-tip="The first">First</Button>
        <Button data-tip="The second">Second</Button>
        <Button data-tip="The third">Third</Button>
      </div>
    </TooltipRegion>
  {/snippet}
</Story>

<style>
  @layer components {
    .name {
      max-inline-size: var(--size-progress-w);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .scroller {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      block-size: var(--size-row);
      overflow: auto;
    }
  }
</style>
