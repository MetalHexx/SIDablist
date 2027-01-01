<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, userEvent, waitFor } from 'storybook/test';
  import WaitingGlow from './WaitingGlow.svelte';
  import WaitingMark from './WaitingMark.svelte';

  const { Story } = defineMeta({
    title: 'Session/WaitingMark',
    component: WaitingMark,
    args: { since: performance.now() },
  });

  /** When each blink under `root` counts from, on the page's clock. */
  async function origins(root: Element): Promise<number[]> {
    // The button's transitions are animations too.
    const animations = root
      .getAnimations({ subtree: true })
      .filter((animation) => animation instanceof CSSAnimation);
    await Promise.all(animations.map((animation) => animation.ready));
    return animations.map(
      (animation) => Number(animation.startTime) + Number(animation.effect?.getTiming().delay),
    );
  }

  /** Waits until `count` blinks under `root` all count from `since`. */
  async function flashTogether(root: Element, count: number, since: number): Promise<void> {
    await waitFor(async () => {
      const found = await origins(root);
      await expect(found).toHaveLength(count);
      for (const origin of found) await expect(Math.abs(origin - since)).toBeLessThan(1);
    });
  }
</script>

<script lang="ts">
  let late = $state(false);
  let hidden = $state(false);
</script>

<Story name="Default" />

<Story
  name="Drawn late"
  play={async ({ canvas, canvasElement, args }) => {
    const user = userEvent.setup();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await user.click(canvas.getByRole('button', { name: 'Draw another' }));
    await flashTogether(canvasElement, 3, args.since!);

    // A view that is not shown is hidden like this, and its animations start anew with it.
    await user.click(canvas.getByRole('button', { name: 'Hide' }));
    await waitFor(async () => expect(await origins(canvasElement)).toHaveLength(0));
    await new Promise((resolve) => setTimeout(resolve, 300));
    await user.click(canvas.getByRole('button', { name: 'Show' }));
    await flashTogether(canvasElement, 3, args.since!);
  }}
>
  {#snippet template(args)}
    <div {hidden}>
      <WaitingMark since={args.since!} />
      {#if late}<WaitingMark since={args.since!} />{/if}
      <div class="glowing" data-swatch="16">
        <WaitingGlow since={args.since!} />
        Waiting clip
      </div>
    </div>
    <button type="button" onclick={() => (late = true)}>Draw another</button>
    <button type="button" onclick={() => (hidden = !hidden)}>{hidden ? 'Show' : 'Hide'}</button>
  {/snippet}
</Story>

<style>
  @layer components {
    .glowing {
      position: relative;
      isolation: isolate;
      inline-size: var(--size-list-max);
      padding: var(--space-3);
    }
  }
</style>
