<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, within } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import IconButton from '../../atoms/icon-button/IconButton.svelte';
  import SearchField from '../../molecules/search-field/SearchField.svelte';
  import Panel from './Panel.svelte';

  const { Story } = defineMeta({
    title: 'Organisms/Panel',
    component: Panel,
    args: {
      edge: 'left',
      title: 'Browser',
      open: true,
      size: 200,
      min: 120,
      max: 300,
      ontoggle: fn(),
      onresize: fn(),
    },
  });

  type Canvas = ReturnType<typeof within>;

  /** Folds and reopens the panel, and checks the same content node survived, hidden then shown. */
  async function keepsContentMounted(canvas: Canvas) {
    const content = canvas.getByText('Library contents');
    await expect(content).toBeVisible();

    await userEvent.click(canvas.getByRole('button', { name: 'Fold Browser' }));
    await expect(canvas.getByRole('button', { name: 'Open Browser' })).toBeInTheDocument();
    await expect(canvas.getByText('Library contents')).toBe(content);
    await expect(content).not.toBeVisible();

    await userEvent.click(canvas.getByRole('button', { name: 'Open Browser' }));
    await expect(canvas.getByText('Library contents')).toBe(content);
    await expect(content).toBeVisible();
  }

  /** Drags the grip by `delta` pixels along the axis; `shrunk` is the size the edge's mirroring implies. */
  async function dragsWithinLimits(
    canvas: Canvas,
    onresize: unknown,
    axis: 'clientX' | 'clientY',
    delta: number,
    shrunk: number,
  ) {
    const grip = canvas.getByRole('separator', { name: 'Resize Browser' });
    const at = (n: number) => ({
      [axis]: n,
      ...(axis === 'clientX' ? { clientY: 10 } : { clientX: 10 }),
    });
    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: grip, coords: at(100) },
      { coords: at(100 + delta) },
      { keys: '[/MouseLeft]' },
    ]);
    await expect(onresize).toHaveBeenLastCalledWith(shrunk, true);
  }

  /** Steps the size with the grip until it passes `max`, which clamps it with `final` set. */
  async function resizesWithinLimits(
    canvas: Canvas,
    onresize: unknown,
    grow: string,
    shrink: string,
  ) {
    const grip = canvas.getByRole('separator', { name: 'Resize Browser' });
    grip.focus();
    await userEvent.keyboard(grow);
    await expect(onresize).toHaveBeenLastCalledWith(210, true);
    await userEvent.keyboard(shrink);
    await expect(onresize).toHaveBeenLastCalledWith(200, true);
    for (let i = 0; i < 11; i += 1) await userEvent.keyboard(grow);
    await expect(onresize).toHaveBeenLastCalledWith(300, true);
  }
</script>

<script lang="ts">
  let left = $state({ open: true, size: 200 });
  let right = $state({ open: true, size: 200 });
  let bottom = $state({ open: true, size: 200 });
  let foldedLeft = $state({ open: false, size: 200 });
  let foldedRight = $state({ open: false, size: 200 });
  let foldedBottom = $state({ open: false, size: 200 });
  let resizedLeft = $state({ open: true, size: 200 });
  let resizedRight = $state({ open: true, size: 200 });
  let resizedBottom = $state({ open: true, size: 200 });
  let draggedLeft = $state({ open: true, size: 200 });
  let draggedRight = $state({ open: true, size: 200 });
  let draggedBottom = $state({ open: true, size: 200 });
  let withActions = $state({ open: true, size: 200 });
  let nested = $state({ open: true, size: 240 });
</script>

{#snippet addAction()}
  <IconButton label="Add folder" icon="plus" />
{/snippet}

{#snippet harness(
  args: ComponentProps<typeof Panel>,
  view: { open: boolean; size: number },
  actions?: ComponentProps<typeof Panel>['actions'],
)}
  <div class="frame" data-edge={args.edge}>
    <Panel
      {...args}
      {actions}
      open={view.open}
      size={view.size}
      ontoggle={() => {
        view.open = !view.open;
        args.ontoggle();
      }}
      onresize={(size, final) => {
        view.size = size;
        args.onresize?.(size, final);
      }}
    >
      <p class="content">Library contents</p>
    </Panel>
  </div>
{/snippet}

<Story
  name="Left"
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('region', { name: 'Browser' })).toBeInTheDocument();
    await expect(canvas.getByRole('heading', { name: 'Browser' })).toBeInTheDocument();
    await keepsContentMounted(canvas);
  }}
>
  {#snippet template(args)}
    {@render harness(args, left)}
  {/snippet}
</Story>

<Story
  name="Right"
  args={{ edge: 'right', title: 'Browser' }}
  play={async ({ canvas }) => keepsContentMounted(canvas)}
>
  {#snippet template(args)}
    {@render harness(args, right)}
  {/snippet}
</Story>

<Story
  name="Bottom"
  args={{ edge: 'bottom', title: 'Browser' }}
  play={async ({ canvas }) => keepsContentMounted(canvas)}
>
  {#snippet template(args)}
    {@render harness(args, bottom)}
  {/snippet}
</Story>

<Story
  name="Folded left"
  play={async ({ canvas }) => {
    await expect(canvas.queryByRole('heading', { name: 'Browser' })).toBeNull();
    await expect(canvas.getByText('Library contents')).not.toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Open Browser' }));
    await expect(canvas.getByText('Library contents')).toBeVisible();
    await expect(canvas.getByRole('heading', { name: 'Browser' })).toBeInTheDocument();
  }}
>
  {#snippet template(args)}
    {@render harness(args, foldedLeft)}
  {/snippet}
</Story>

<Story
  name="Folded right"
  args={{ edge: 'right' }}
  play={async ({ canvas, args }) => {
    await userEvent.keyboard('{Tab}');
    await expect(canvas.getByRole('button', { name: 'Open Browser' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(args.ontoggle).toHaveBeenCalledTimes(1);
    await expect(canvas.getByText('Library contents')).toBeVisible();
  }}
>
  {#snippet template(args)}
    {@render harness(args, foldedRight)}
  {/snippet}
</Story>

<Story
  name="Folded bottom"
  args={{ edge: 'bottom' }}
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Open Browser' }));
    await expect(args.ontoggle).toHaveBeenCalledTimes(1);
    await expect(canvas.getByText('Library contents')).toBeVisible();
  }}
>
  {#snippet template(args)}
    {@render harness(args, foldedBottom)}
  {/snippet}
</Story>

<Story
  name="Resize left"
  play={async ({ canvas, args }) =>
    resizesWithinLimits(canvas, args.onresize, '{ArrowRight}', '{ArrowLeft}')}
>
  {#snippet template(args)}
    {@render harness(args, resizedLeft)}
  {/snippet}
</Story>

<Story
  name="Resize right"
  args={{ edge: 'right' }}
  play={async ({ canvas, args }) =>
    resizesWithinLimits(canvas, args.onresize, '{ArrowLeft}', '{ArrowRight}')}
>
  {#snippet template(args)}
    {@render harness(args, resizedRight)}
  {/snippet}
</Story>

<Story
  name="Resize bottom"
  args={{ edge: 'bottom' }}
  play={async ({ canvas, args }) =>
    resizesWithinLimits(canvas, args.onresize, '{ArrowUp}', '{ArrowDown}')}
>
  {#snippet template(args)}
    {@render harness(args, resizedBottom)}
  {/snippet}
</Story>

<Story
  name="Drag left"
  play={async ({ canvas, args }) => dragsWithinLimits(canvas, args.onresize, 'clientX', 40, 240)}
>
  {#snippet template(args)}
    {@render harness(args, draggedLeft)}
  {/snippet}
</Story>

<Story
  name="Drag right"
  args={{ edge: 'right' }}
  play={async ({ canvas, args }) => dragsWithinLimits(canvas, args.onresize, 'clientX', 40, 160)}
>
  {#snippet template(args)}
    {@render harness(args, draggedRight)}
  {/snippet}
</Story>

<Story
  name="Drag bottom"
  args={{ edge: 'bottom' }}
  play={async ({ canvas, args }) => dragsWithinLimits(canvas, args.onresize, 'clientY', 40, 160)}
>
  {#snippet template(args)}
    {@render harness(args, draggedBottom)}
  {/snippet}
</Story>

<Story
  name="With actions"
  args={{ edge: 'right' }}
  play={async ({ canvas }) => {
    const add = canvas.getByRole('button', { name: 'Add folder' });
    const fold = canvas.getByRole('button', { name: 'Fold Browser' });
    await expect(add.compareDocumentPosition(fold) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }}
>
  {#snippet template(args)}
    {@render harness(args, withActions, addAction)}
  {/snippet}
</Story>

<Story
  name="With tools"
  args={{ edge: 'bottom', title: 'Library' }}
  play={async ({ canvas }) => {
    const region = canvas.getByRole('region', { name: 'Library' });
    await expect(within(region).getByRole('searchbox', { name: 'Search tunes' })).toBeVisible();
  }}
>
  {#snippet template(args)}
    <div class="stage">
      <Panel {...args}>
        {#snippet tools()}
          <SearchField label="Search tunes" placeholder="Search" />
        {/snippet}
      </Panel>
    </div>
  {/snippet}
</Story>

<Story
  name="Nested in a bottom panel"
  args={{ edge: 'bottom', title: 'Browser', size: 240 }}
  play={async ({ canvas }) => {
    const inner = canvas.getByRole('region', { name: 'Browse' }).getBoundingClientRect();
    const grip = canvas.getByRole('separator', { name: 'Resize Browse' }).getBoundingClientRect();
    // The inner grip stays on its own panel's inner side and inside it, whatever holds the panel.
    await expect(Math.abs(grip.left + grip.width / 2 - inner.right)).toBeLessThan(grip.width);
    await expect(grip.top).toBeGreaterThanOrEqual(inner.top);
    await expect(grip.bottom).toBeLessThanOrEqual(inner.bottom);
  }}
>
  {#snippet template(args)}
    <div class="frame" data-edge="bottom">
      <Panel {...args} open={nested.open} size={nested.size}>
        <div class="nest">
          <Panel
            edge="left"
            title="Browse"
            open
            size={200}
            min={120}
            max={300}
            ontoggle={args.ontoggle}
          >
            <p class="content">Library contents</p>
          </Panel>
        </div>
      </Panel>
    </div>
  {/snippet}
</Story>

<style>
  @layer components {
    .nest {
      display: flex;
      block-size: 100%;
    }

    .frame {
      display: flex;
      inline-size: var(--size-dialog-w);
      block-size: var(--size-list-max);
      border: var(--size-line) solid var(--border);
    }

    .frame[data-edge='right'] {
      justify-content: flex-end;
    }

    .frame[data-edge='bottom'] {
      flex-direction: column;
      justify-content: flex-end;
    }

    .content {
      padding: var(--space-4);
    }
  }
</style>
