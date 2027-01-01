<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, userEvent } from 'storybook/test';
  import type { Live } from '../../../utils/live.js';
  import ProgressBar from './ProgressBar.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/ProgressBar',
    component: ProgressBar,
    args: { value: 40, max: 100, label: 'Scan progress' },
  });

  /** A live value a story paints by hand. */
  function source() {
    let painter: ((next: number) => void) | undefined;
    const live: Live<number> = (paint) => {
      painter = paint;
      return () => {
        painter = undefined;
      };
    };
    return { live, paint: (next: number) => painter?.(next) };
  }

  const first = source();
  const second = source();
</script>

<script lang="ts">
  let feed = $state.raw(first.live);
</script>

<Story
  name="Default"
  play={async ({ canvas, canvasElement }) => {
    const bar = canvas.getByRole('progressbar', { name: 'Scan progress' });
    await expect(bar).toHaveProperty('value', 40);
    await expect(bar).toHaveProperty('max', 100);
    const track = canvasElement.querySelector('.track')!.getBoundingClientRect();
    const fill = canvasElement.querySelector('.fill')!;
    await expect(fill.getBoundingClientRect().right).toBeCloseTo(track.left + 0.4 * track.width, 0);
    // Moved by its size alone: a transform that changes every frame recomposites the window.
    await expect(getComputedStyle(fill).transform).toBe('none');
  }}
/>

<Story
  name="Small"
  args={{ size: 'sm' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Scan progress' })).toHaveProperty(
      'value',
      40,
    );
  }}
/>

<Story
  name="Full"
  args={{ value: 100 }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Scan progress' })).toHaveProperty(
      'value',
      100,
    );
  }}
/>

<Story
  name="With a mark"
  args={{ mark: 70 }}
  play={async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Scan progress' })).toHaveProperty(
      'value',
      40,
    );
    await expect(canvasElement.querySelector('.mark')).toBeVisible();
  }}
/>

<Story
  name="Open-ended"
  args={{ openEnded: true, mark: 70 }}
  play={async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Scan progress' })).not.toHaveAttribute(
      'value',
    );
    await expect(canvasElement.querySelector('.mark')).toBeNull();
  }}
/>

<Story
  name="On a colour"
  args={{ tone: 'inherit', mark: 70 }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Scan progress' })).toHaveProperty(
      'value',
      40,
    );
  }}
>
  {#snippet template(args)}
    <div class="swatch" data-swatch="30">
      <ProgressBar {...args} />
    </div>
  {/snippet}
</Story>

<Story
  name="Past its mark on a colour"
  args={{ tone: 'inherit', value: 90, mark: 45 }}
  play={async ({ canvasElement }) => {
    const track = canvasElement.querySelector('.track')!;
    // The fill runs past the mark, so only the cut in the track sets the two apart.
    await expect(getComputedStyle(track).clipPath).toContain('polygon');
    await expect(canvasElement.querySelector('.mark')).toBeVisible();
  }}
>
  {#snippet template(args)}
    <div class="swatch" data-swatch="30">
      <ProgressBar {...args} />
    </div>
  {/snippet}
</Story>

<Story
  name="Fills its width"
  args={{ size: 'fill' }}
  play={async ({ canvas }) => {
    const bar = canvas.getByRole('progressbar', { name: 'Scan progress' }).parentElement;
    await expect(bar?.getBoundingClientRect().width).toBe(
      bar?.parentElement?.getBoundingClientRect().width,
    );
  }}
>
  {#snippet template(args)}
    <div class="stage">
      <ProgressBar {...args} />
    </div>
  {/snippet}
</Story>

<Story
  name="Under way"
  args={{ value: null }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Scan progress' })).not.toHaveAttribute(
      'value',
    );
  }}
/>

<Story
  name="Painted live"
  args={{ value: 10 }}
  play={async ({ canvas }) => {
    const bar = canvas.getByRole('progressbar', { name: 'Scan progress' });
    await expect(bar).toHaveProperty('value', 10);

    first.paint(60);
    await expect(bar).toHaveProperty('value', 60);
    // Less than a whole percent on: the native value is left as it was.
    first.paint(60.2);
    await expect(bar).toHaveProperty('value', 60);

    await userEvent.click(canvas.getByRole('button', { name: 'Swap source' }));
    await expect(bar).toHaveProperty('value', 10);
    first.paint(90);
    await expect(bar).toHaveProperty('value', 10);
    second.paint(30);
    await expect(bar).toHaveProperty('value', 30);
  }}
>
  {#snippet template(args)}
    <ProgressBar {...args} live={feed} />
    <button type="button" onclick={() => (feed = second.live)}>Swap source</button>
  {/snippet}
</Story>

<style>
  @layer components {
    .swatch {
      padding: var(--space-4);
      background: var(--swatch);
      color: var(--swatch-foreground);
    }

    .stage {
      inline-size: var(--size-list-max);
    }
  }
</style>
