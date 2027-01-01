<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
  import { trackPointer } from '../../../utils/track-pointer.js';
  import CellGrid, { type CellGridPlace } from '../cell-grid/CellGrid.svelte';
  import TreeGrid, { type TreeGridRow } from '../tree-grid/TreeGrid.svelte';
  import DragLayer from './DragLayer.svelte';

  const AT = 40;

  const dropped = fn<(id: string, over: CellGridPlace | null) => void>();

  const NAMES: readonly string[] = ['Commando', 'Wizball', 'Cybernoid'];

  const ROWS: readonly TreeGridRow[] = NAMES.map((name) => ({
    id: name.toLowerCase(),
    level: 1,
    cells: { title: name },
    expandable: false,
    expanded: false,
    grabbable: true,
  }));

  const box = (element: Element) => element.getBoundingClientRect();

  function centre(element: Element) {
    const { left, top, width, height } = box(element);
    return { clientX: left + width / 2, clientY: top + height / 2 };
  }

  const layerIn = (canvasElement: HTMLElement) =>
    canvasElement.querySelector<HTMLElement>('[popover][data-effect]');

  /** The ghost of an open layer, once it has been checked for what every state shares. */
  async function ghostOf(canvasElement: HTMLElement, effect: string): Promise<HTMLElement> {
    const layer = layerIn(canvasElement)!;
    await expect(layer.matches(':popover-open')).toBe(true);
    await expect(layer).toHaveAttribute('aria-hidden', 'true');
    await expect(layer).toHaveAttribute('data-effect', effect);
    const view = canvasElement.ownerDocument.documentElement;
    await expect(box(layer).width).toBe(view.clientWidth);
    await expect(box(layer).height).toBe(view.clientHeight);
    const ghost = layer.firstElementChild as HTMLElement;
    await expect(box(ghost).left).toBeGreaterThan(AT);
    await expect(box(ghost).top).toBeGreaterThan(AT);
    await expect(box(ghost).height).toBe(26);
    return ghost;
  }

  const { Story } = defineMeta({
    title: 'Organisms/DragLayer',
    component: DragLayer,
    args: { x: AT, y: AT, label: 'Commando' },
  });
</script>

<script lang="ts">
  let sheet = $state<ReturnType<typeof CellGrid>>();
  let drag = $state.raw<{
    x: number;
    y: number;
    label: string;
    over: CellGridPlace | null;
  } | null>(null);

  /** A row of the list is carried to a cell of the grid. */
  function press(id: string, event: PointerEvent) {
    const label = ROWS.find((row) => row.id === id)?.cells['title'] ?? id;
    trackPointer(event, {
      onframe: ({ x, y }) => {
        sheet?.scrollNear(x, y);
        drag = { x, y, label, over: sheet?.locate(x, y) ?? null };
      },
      ondrop: () => {
        dropped(id, drag?.over ?? null);
        drag = null;
      },
      oncancel: () => (drag = null),
    });
  }
</script>

{#snippet groupName()}
  <span>Group</span>
{/snippet}

{#snippet columnName()}
  <span>Alpha</span>
{/snippet}

{#snippet cellText(_column: string, row: number)}
  <span>Alpha {row + 1}</span>
{/snippet}

<Story
  name="Moving"
  play={async ({ canvasElement }) => {
    const ghost = await ghostOf(canvasElement, 'move');
    await expect(ghost).toHaveTextContent(/^Commando$/);
  }}
/>

<Story
  name="Copying"
  args={{ effect: 'copy' }}
  play={async ({ canvasElement }) => {
    await ghostOf(canvasElement, 'copy');
  }}
/>

<Story
  name="Refused"
  args={{ effect: 'refused' }}
  play={async ({ canvasElement }) => {
    await ghostOf(canvasElement, 'refused');
  }}
/>

<Story
  name="Several"
  args={{ more: 2, label: 'A name far too long to be shown whole beside the pointer that has it' }}
  play={async ({ canvasElement }) => {
    const ghost = await ghostOf(canvasElement, 'move');
    await expect(within(ghost).getByText('+2')).toBeVisible();
    await expect(box(ghost).width).toBe(260);

    // The position reaches nothing inside the ghost, or a drag would restyle all of it.
    for (const property of ['--drag-x', '--drag-y']) {
      await expect(getComputedStyle(ghost).getPropertyValue(property)).toBe(`${AT}px`);
      await expect(getComputedStyle(ghost.firstElementChild!).getPropertyValue(property)).toBe(
        '0px',
      );
    }
  }}
/>

<Story
  name="On a colour"
  args={{ swatch: 0 }}
  play={async ({ canvasElement }) => {
    const ghost = await ghostOf(canvasElement, 'move');
    await expect(ghost).toHaveAttribute('data-swatch', '0');
  }}
/>

<Story
  name="From one component to another"
  play={async ({ canvas, canvasElement }) => {
    dropped.mockClear();
    const grid = canvas.getByRole('grid', { name: 'Sheet' });
    const row = canvas.getByRole('row', { name: 'Wizball' });
    await waitFor(() => expect(canvas.getByRole('gridcell', { name: 'Alpha 3' })).toBeVisible());
    const target = centre(canvas.getByRole('gridcell', { name: 'Alpha 2' }));
    const { clientX } = target;
    const user = userEvent.setup();
    await user.pointer([
      { keys: '[MouseLeft>]', target: row, coords: centre(row) },
      // Up across the grid's bottom edge.
      { target: document.body, coords: { clientX, clientY: box(grid).bottom - 8 } },
    ]);
    await waitFor(() => expect(layerIn(canvasElement)).toHaveTextContent('Wizball'));
    await user.pointer({ target: document.body, coords: target });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(grid.scrollTop).toBe(0);
    await user.pointer([{ keys: '[/MouseLeft]', target: document.body }]);
    await expect(dropped).toHaveBeenLastCalledWith('wizball', {
      kind: 'cell',
      column: 'alpha',
      row: 1,
    });
    await waitFor(() => expect(layerIn(canvasElement)).toBeNull());
  }}
>
  {#snippet template()}
    <div class="sheet">
      <CellGrid
        bind:this={sheet}
        label="Sheet"
        groups={[
          { id: 'group', label: 'Group', columns: [{ id: 'alpha', label: 'Alpha', width: 96 }] },
        ]}
        rowCount={40}
        active={null}
        isSelected={() => false}
        isTarget={(column, row) =>
          drag?.over?.kind === 'cell' && drag.over.column === column && drag.over.row === row}
        cellLabel={(_column, row) => `Alpha ${row + 1}`}
        groupHeader={groupName}
        columnHeader={columnName}
        cell={cellText}
      />
    </div>
    <div class="list">
      <TreeGrid
        label="Tunes"
        columns={[{ id: 'title', label: 'Title', width: '1fr', sortable: false }]}
        rowCount={ROWS.length}
        rowAt={(index) => ROWS[index] ?? null}
        onrowpress={press}
      />
    </div>
    {#if drag}
      <DragLayer
        x={drag.x}
        y={drag.y}
        label={drag.label}
        effect={drag.over?.kind === 'cell' ? 'move' : 'refused'}
      />
    {/if}
  {/snippet}
</Story>

<style>
  @layer components {
    .sheet,
    .list {
      inline-size: var(--size-list-max);
      max-inline-size: 100%;
      border: var(--size-line) solid var(--border);
    }

    .sheet {
      block-size: var(--size-list-min);
    }

    .list {
      block-size: var(--size-settings-nav);
    }
  }
</style>
