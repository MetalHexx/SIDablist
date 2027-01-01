<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, userEvent } from 'storybook/test';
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
</script>

<script lang="ts">
  let late = $state(false);
</script>

<Story name="Default" />

<Story
  name="Drawn late"
  play={async ({ canvas, canvasElement }) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await userEvent.click(canvas.getByRole('button', { name: 'Draw another' }));
    const [first, second, ...rest] = await origins(canvasElement);
    await expect(rest).toHaveLength(0);
    // A few frames of slack, well short of the 300 ms between the two.
    await expect(Math.abs(first! - second!)).toBeLessThan(100);
  }}
>
  {#snippet template(args)}
    <WaitingMark since={args.since!} />
    {#if late}<WaitingMark since={args.since!} />{/if}
    <button type="button" onclick={() => (late = true)}>Draw another</button>
  {/snippet}
</Story>
