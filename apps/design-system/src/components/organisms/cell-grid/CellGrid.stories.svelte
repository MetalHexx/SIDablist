<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import type { Snippet } from 'svelte';
  import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
  import { trackPointer, type PointerPoint } from '../../../utils/track-pointer.js';
  import Button from '../../atoms/button/Button.svelte';
  import IconButton from '../../atoms/icon-button/IconButton.svelte';
  import Select from '../../atoms/select/Select.svelte';
  import TextField from '../../atoms/text-field/TextField.svelte';
  import NumberField from '../../molecules/number-field/NumberField.svelte';
  import DragLayer from '../drag-layer/DragLayer.svelte';
  import CellGrid, {
    type CellGridColumn,
    type CellGridGroup,
    type CellGridInsertion,
    type CellGridMove,
    type CellGridPlace,
  } from './CellGrid.svelte';

  interface HarnessArgs {
    label: string;
    onpress?: ((place: CellGridPlace, event: PointerEvent) => void) | undefined;
    onmenu?: ((place: CellGridPlace, event: MouseEvent) => void) | undefined;
    onmove?: ((move: CellGridMove, extend: boolean) => void) | undefined;
    onfit?: ((rows: number) => void) | undefined;
  }

  interface Options {
    groups?: readonly CellGridGroup[];
    rowCount?: number;
    isSelected?: (column: string, row: number) => boolean;
    move?: (place: CellGridPlace, move: CellGridMove, extend: boolean) => CellGridPlace;
    cell?: Snippet<[column: string, row: number]>;
    foot?: Snippet<[group: string]>;
    narrow?: boolean;
  }

  const KEYS = [
    'columns',
    'folded',
    'empty',
    'wide',
    'long',
    'selected',
    'several',
    'unfocused',
    'arrows',
    'extending',
    'elsewhere',
    'away',
    'growing',
    'foot',
    'disabled',
    'dropdown',
    'rowEnd',
    'changed',
    'inside',
    'menu',
    'restored',
    'unloaded',
  ] as const;
  type Key = (typeof KEYS)[number];

  const ROWS = 20;
  const PAGE = 5;
  const ROW_PX = 47;

  function columnsOf(names: readonly string[], width: number): CellGridColumn[] {
    return names.map((name) => ({ id: name.toLowerCase(), label: name, width }));
  }

  function groupOf(id: string, label: string, columns: readonly CellGridColumn[]): CellGridGroup {
    return { id, label, columns };
  }

  const FIRST = groupOf('first', 'First group', columnsOf(['Alpha', 'Bravo'], 64));
  const SECOND = groupOf('second', 'Second group', columnsOf(['Charlie', 'Delta'], 64));
  const GROUPS: readonly CellGridGroup[] = [FIRST, SECOND];

  const FOLDED: readonly CellGridGroup[] = [
    groupOf('first', 'First group', [
      { id: 'alpha', label: 'Alpha', width: 64 },
      { id: 'bravo', label: 'Bravo', width: 24, folded: true },
    ]),
    SECOND,
  ];

  const WITH_EMPTY: readonly CellGridGroup[] = [
    FIRST,
    { id: 'spare', label: 'Spare group', columns: [], minWidth: 96 },
    SECOND,
  ];

  const WIDE: readonly CellGridGroup[] = [
    groupOf('first', 'First group', columnsOf(['Alpha', 'Bravo'], 140)),
    groupOf('second', 'Second group', [
      ...columnsOf(['Charlie'], 140),
      { id: 'delta', label: 'Delta', width: 24, folded: true },
      ...columnsOf(['Echo'], 140),
    ]),
  ];

  const LONG: readonly CellGridGroup[] = [0, 1, 2, 3].map((group) =>
    groupOf(
      `group-${group + 1}`,
      `Group ${group + 1}`,
      columnsOf(
        [1, 2, 3, 4].map((column) => `C${group * 4 + column}`),
        64,
      ),
    ),
  );

  const capitalized = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);

  function nameOf(column: string, row: number): string {
    return `${capitalized(column)} ${row + 1}`;
  }

  /** A folded column is narrow, so its header shows the initial alone. */
  function headingOf(column: string, groups: readonly CellGridGroup[]): string {
    const folded = groups.some((group) =>
      group.columns.some(({ id, folded }) => id === column && folded),
    );
    return folded ? capitalized(column).charAt(0) : capitalized(column);
  }

  function openColumns(groups: readonly CellGridGroup[]): string[] {
    return groups.flatMap((group) =>
      group.columns.filter((column) => !column.folded).map((column) => column.id),
    );
  }

  /** The app's side of a move: where `active` goes from a cell. */
  function step(
    place: CellGridPlace,
    move: CellGridMove,
    columns: readonly string[],
    rowCount: number,
  ): CellGridPlace {
    if (place.kind !== 'cell') return place;
    const across = columns.indexOf(place.column);
    const column = (at: number) =>
      columns[Math.max(0, Math.min(columns.length - 1, at))] ?? place.column;
    const row = (at: number) => Math.max(0, Math.min(rowCount - 1, at));
    switch (move) {
      case 'up':
        return { ...place, row: row(place.row - 1) };
      case 'down':
        return { ...place, row: row(place.row + 1) };
      case 'page-up':
        return { ...place, row: row(place.row - PAGE) };
      case 'page-down':
        return { ...place, row: row(place.row + PAGE) };
      case 'left':
        return { ...place, column: column(across - 1) };
      case 'right':
        return { ...place, column: column(across + 1) };
      case 'home':
        return { ...place, column: column(0) };
      case 'end':
        return { ...place, column: column(columns.length - 1) };
    }
  }

  const box = (element: Element) => element.getBoundingClientRect();

  /** Whether an element is in view, clear of the head, the foot and the row ends. */
  function inView(grid: HTMLElement, element: Element): boolean {
    const rows = within(grid).getAllByRole('row');
    const rowEnd = within(grid).queryAllByRole('rowheader')[0];
    const at = box(element);
    return (
      at.top >= box(rows[1]!).bottom - 1 &&
      at.bottom <= box(rows.at(-1)!).top + 1 &&
      at.left >= box(grid).left - 1 &&
      at.right <= (rowEnd ? box(rowEnd).left : box(grid).right) + 1
    );
  }

  /** Where a drag was let go. */
  interface Dropped {
    over: CellGridPlace | null;
    insertion: CellGridInsertion | null;
    copy: boolean;
  }

  const dropped = fn<(drop: Dropped) => void>();
  const overed = fn<(place: CellGridPlace | null) => void>();
  const resized =
    fn<(column: string, width: number, final: boolean, modifiers: { alt: boolean }) => void>();
  const restored = fn<(column: string) => void>();
  const cancelled = fn<() => void>();

  interface Point {
    x: number;
    y: number;
  }

  const coords = ({ x, y }: Point) => ({ clientX: x, clientY: y });

  function centre(element: Element): Point {
    const { left, top, width, height } = box(element);
    return { x: left + width / 2, y: top + height / 2 };
  }

  /** Presses on an element and moves, in one session, so that the button stays held. */
  async function pickUp(target: Element, to: Point) {
    dropped.mockClear();
    overed.mockClear();
    const user = userEvent.setup();
    await user.pointer([
      { keys: '[MouseLeft>]', target, coords: coords(centre(target)) },
      { target: document.body, coords: coords(to) },
    ]);
    return {
      user,
      moveTo: (point: Point) => user.pointer({ target: document.body, coords: coords(point) }),
      release: () => user.pointer([{ keys: '[/MouseLeft]', target: document.body }]),
    };
  }

  const layerIn = (canvasElement: HTMLElement) =>
    canvasElement.querySelector<HTMLElement>('[popover][data-effect]');

  const lineIn = (canvasElement: HTMLElement) =>
    canvasElement.querySelector<HTMLElement>('[data-insertion]');

  const targetsIn = (canvasElement: HTMLElement) =>
    Array.from(canvasElement.querySelectorAll('[data-target]'), (cell) =>
      cell.getAttribute('aria-label'),
    );

  /** Just above the foot, inside the edge that scrolls. */
  const bottomEdge = (grid: HTMLElement) => box(within(grid).getAllByRole('row').at(-1)!).top - 8;

  const { Story } = defineMeta({
    title: 'Organisms/CellGrid',
    component: CellGrid,
    args: { label: 'Sheet', onpress: fn(), onmenu: fn(), onmove: fn(), onfit: fn() },
  });
</script>

<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity';

  interface Cell {
    column: string;
    row: number;
  }

  const cellAt = (column: string, row: number): CellGridPlace => ({ kind: 'cell', column, row });

  function initialPlaces(): Record<Key, CellGridPlace | null> {
    const first = Object.fromEntries(KEYS.map((key) => [key, cellAt('alpha', 0)]));
    return {
      ...(first as Record<Key, CellGridPlace>),
      folded: { kind: 'column', column: 'bravo' },
      empty: { kind: 'group', group: 'spare' },
      away: cellAt('alpha', 2),
      growing: cellAt('alpha', 9),
      foot: { kind: 'foot', group: 'first', stop: 'clear' },
      disabled: cellAt('alpha', 1),
      rowEnd: { kind: 'row', row: 1 },
      restored: cellAt('alpha', 200),
      unloaded: cellAt('alpha', 200),
    };
  }

  let places = $state(initialPlaces());
  let grown = $state(10);
  let loaded = $state(0);
  let anchor = $state<Cell | null>(null);
  let changed = $state(false);
  let pushed = $state(false);
  const several = new SvelteSet(['alpha 0', 'bravo 1', 'charlie 2']);

  function isActive(key: Key, column: string, row: number): boolean {
    const place = places[key];
    return place?.kind === 'cell' && place.column === column && place.row === row;
  }

  function moved(
    key: Key,
    args: HarnessArgs,
    options: Options,
    move: CellGridMove,
    extend: boolean,
  ) {
    args.onmove?.(move, extend);
    const place = places[key];
    if (!place) return;
    places[key] =
      options.move?.(place, move, extend) ??
      step(place, move, openColumns(options.groups ?? GROUPS), options.rowCount ?? ROWS);
  }

  /** Between the anchor, where extending began, and the active cell. */
  function inRange(column: string, row: number): boolean {
    const place = places.extending;
    if (place?.kind !== 'cell') return false;
    const from = anchor ?? place;
    const columns = openColumns(GROUPS);
    const within = (value: number, one: number, other: number) =>
      value >= Math.min(one, other) && value <= Math.max(one, other);
    return (
      within(
        columns.indexOf(column),
        columns.indexOf(from.column),
        columns.indexOf(place.column),
      ) && within(row, from.row, place.row)
    );
  }

  function extending(place: CellGridPlace, move: CellGridMove, extend: boolean): CellGridPlace {
    if (!extend) anchor = null;
    else if (!anchor && place.kind === 'cell') anchor = { column: place.column, row: place.row };
    return step(place, move, openColumns(GROUPS), ROWS);
  }

  /** The app fills the rows out as the keyboard passes the last one. */
  function growing(place: CellGridPlace, move: CellGridMove): CellGridPlace {
    if (move === 'down' && place.kind === 'cell' && place.row === grown - 1) grown += 1;
    return step(place, move, openColumns(GROUPS), grown);
  }

  function acrossFeet(place: CellGridPlace, move: CellGridMove): CellGridPlace {
    if (place.kind !== 'foot') return place;
    return { ...place, group: move === 'right' ? 'second' : 'first' };
  }

  function intoFoot(place: CellGridPlace, move: CellGridMove): CellGridPlace {
    if (place.kind === 'foot' && move === 'up') return cellAt('alpha', 1);
    if (place.kind === 'cell' && move === 'down') {
      return { kind: 'foot', group: 'first', stop: 'lock' };
    }
    return place;
  }

  function downRowEnds(place: CellGridPlace, move: CellGridMove): CellGridPlace {
    if (place.kind !== 'row') return place;
    return { kind: 'row', row: place.row + (move === 'down' ? 1 : -1) };
  }

  function pastLastColumn(place: CellGridPlace, move: CellGridMove): CellGridPlace {
    if (place.kind === 'tail') return move === 'left' ? cellAt('echo', 0) : place;
    if (move === 'right' && place.kind === 'cell' && place.column === 'echo') {
      return { kind: 'tail' };
    }
    return step(place, move, openColumns(WIDE), ROWS);
  }

  type Carried =
    | { kind: 'cells'; from: Cell; cells: readonly Cell[] }
    | { kind: 'column'; column: string }
    | { kind: 'group'; group: string };

  interface Drag {
    carried: Carried;
    groups: readonly CellGridGroup[];
    point: PointerPoint;
    over: CellGridPlace | null;
    insertion: CellGridInsertion | null;
  }

  let sheet = $state<ReturnType<typeof CellGrid>>();
  let drag = $state.raw<Drag | null>(null);
  let widths = $state<Record<string, number>>({});

  /** The cells a drag of cells would fill: those carried, moved as far as the one pressed. */
  const targets = $derived.by(() => {
    if (drag?.carried.kind !== 'cells' || drag.over?.kind !== 'cell') return new Set<string>();
    const { from, cells } = drag.carried;
    const columns = openColumns(drag.groups);
    const across = columns.indexOf(drag.over.column) - columns.indexOf(from.column);
    const down = drag.over.row - from.row;
    return new Set(
      cells.map(({ column, row }) => `${columns[columns.indexOf(column) + across]} ${row + down}`),
    );
  });

  const layer = $derived.by(() => {
    if (!drag) return null;
    const { carried, point, over } = drag;
    const refused = carried.kind === 'cells' && over?.kind !== 'cell';
    const effect: 'move' | 'copy' | 'refused' = refused
      ? 'refused'
      : point.ctrlKey
        ? 'copy'
        : 'move';
    const label =
      carried.kind === 'cells'
        ? nameOf(carried.from.column, carried.from.row)
        : capitalized(carried.kind === 'column' ? carried.column : carried.group);
    const more = carried.kind === 'cells' ? carried.cells.length - 1 : 0;
    return { x: point.x, y: point.y, effect, label, more };
  });

  /** A press on a selected cell takes the whole selection. */
  function carriedBy(place: CellGridPlace, options: Options): Carried | null {
    if (place.kind === 'column') return { kind: 'column', column: place.column };
    if (place.kind === 'group') return { kind: 'group', group: place.group };
    if (place.kind !== 'cell') return null;
    const from = { column: place.column, row: place.row };
    const isSelected = options.isSelected ?? (() => false);
    const cells = isSelected(from.column, from.row)
      ? openColumns(options.groups ?? GROUPS).flatMap((column) =>
          Array.from({ length: options.rowCount ?? ROWS }, (_, row) => ({ column, row })).filter(
            ({ row }) => isSelected(column, row),
          ),
        )
      : [from];
    return { kind: 'cells', from, cells };
  }

  /** The app's side of a drag. */
  function press(options: Options, place: CellGridPlace, event: PointerEvent) {
    const carried = carriedBy(place, options);
    if (!carried) return;
    const groups = options.groups ?? GROUPS;
    trackPointer(event, {
      onstart: (point) => {
        drag = { carried, groups, point, over: null, insertion: null };
      },
      onframe: (point) => {
        if (!sheet) return;
        sheet.scrollNear(point.x, point.y, carried.kind === 'cells' ? 'both' : 'inline');
        const over = sheet.locate(point.x, point.y);
        const insertion =
          carried.kind === 'cells' ? null : sheet.insertionAt(point.x, point.y, carried.kind);
        drag = { carried, groups, point, over, insertion };
        overed(over);
      },
      ondrop: (point) => {
        dropped({
          over: drag?.over ?? null,
          insertion: drag?.insertion ?? null,
          copy: point.ctrlKey,
        });
        drag = null;
      },
      oncancel: () => (drag = null),
    });
  }

  /** The app holds the widths, and passes them back through `groups`. */
  const sized = $derived(
    GROUPS.map((group) => ({
      ...group,
      columns: group.columns.map((column) => ({
        ...column,
        width: widths[column.id] ?? column.width,
      })),
    })),
  );
</script>

{#snippet cellText(column: string, row: number)}
  <span>{nameOf(column, row)}</span>
{/snippet}

{#snippet changingCell(column: string, row: number)}
  <!-- What a cell shows stays part of its name, which the accessibility check holds it to. -->
  <span>
    {changed && column === 'bravo' && row === 1 ? capitalized(column) : nameOf(column, row)}
  </span>
{/snippet}

{#snippet buttonCell(column: string, row: number)}
  {#if column === 'bravo'}
    <IconButton
      label="Hit {nameOf(column, row)}"
      icon="play-fill"
      size="icon-sm"
      tabindex={-1}
      pressed={row === 1 && pushed}
      onclick={() => (pushed = !pushed)}
    />
  {:else}
    <span>{nameOf(column, row)}</span>
  {/if}
{/snippet}

{#snippet clearFoot(group: string)}
  <div class="inset">
    <Button size="sm" variant="outline" tabindex={-1} data-stop="clear" aria-label="Clear {group}">
      Clear
    </Button>
  </div>
{/snippet}

{#snippet lockedFoot(group: string)}
  <div class="inset">
    <Button size="sm" variant="outline" tabindex={-1} data-stop="lock" disabled={group === 'first'}>
      Lock
    </Button>
  </div>
{/snippet}

{#snippet fieldFoot(group: string)}
  <div class="inset">
    {#if group === 'first'}
      <TextField aria-label="Note" />
    {:else}
      <NumberField value={5} min={0} max={10} label="Level" />
      <Button
        size="sm"
        variant="outline"
        tabindex={-1}
        onkeydown={(event) => event.preventDefault()}
      >
        Hold
      </Button>
    {/if}
  </div>
{/snippet}

{#snippet selectFoot(group: string)}
  {#if group === 'first'}
    <div class="inset">
      <Select
        size="sm"
        aria-label="Mode"
        options={[
          { value: 'one', label: 'One' },
          { value: 'two', label: 'Two' },
        ]}
      />
    </div>
  {:else}
    {@render clearFoot(group)}
  {/if}
{/snippet}

{#snippet runRow(row: number)}
  <IconButton
    label="Run row {row + 1}"
    icon="play-fill"
    size="icon-sm"
    tabindex={-1}
    data-stop="run"
  />
{/snippet}

{#snippet cornerName()}
  <span>All</span>
{/snippet}

{#snippet endFootName()}
  <span class="inset">End</span>
{/snippet}

{#snippet addGroup()}
  <IconButton label="Add" icon="plus" size="icon-sm" tabindex={-1} data-stop="add" />
{/snippet}

{#snippet harness(key: Key, args: HarnessArgs, options: Options = {})}
  {#snippet groupName(group: string)}
    <span class="inset">{(options.groups ?? GROUPS).find(({ id }) => id === group)?.label}</span>
  {/snippet}
  {#snippet columnName(column: string)}
    <span class="inset">{headingOf(column, options.groups ?? GROUPS)}</span>
  {/snippet}
  <div class="stage" data-narrow={options.narrow ? '' : undefined}>
    <CellGrid
      bind:this={sheet}
      label={args.label}
      groups={options.groups ?? GROUPS}
      rowCount={options.rowCount ?? ROWS}
      rowEndWidth={48}
      tailWidth={48}
      active={places[key]}
      isSelected={options.isSelected ?? ((column, row) => isActive(key, column, row))}
      cellLabel={nameOf}
      groupHeader={groupName}
      columnHeader={columnName}
      cell={options.cell ?? cellText}
      groupFooter={options.foot ?? clearFoot}
      rowEnd={runRow}
      corner={cornerName}
      rowEndFoot={endFootName}
      tail={addGroup}
      onpress={(place, event) => {
        places[key] = place;
        args.onpress?.(place, event);
      }}
      onmenu={args.onmenu}
      onmove={(move, extend) => moved(key, args, options, move, extend)}
      onfit={args.onfit}
    />
  </div>
{/snippet}

{#snippet between(key: Key, args: HarnessArgs, options: Options = {})}
  <Button size="sm" variant="outline">Before</Button>
  {@render harness(key, args, options)}
  <Button size="sm" variant="outline">After</Button>
{/snippet}

<Story
  name="Groups and columns"
  play={async ({ canvas, args }) => {
    const grid = canvas.getByRole('grid', { name: 'Sheet' });
    await expect(grid).toHaveAttribute('aria-multiselectable', 'true');
    await expect(grid).toHaveAttribute('aria-rowcount', '23');
    await expect(grid).toHaveAttribute('aria-colcount', '6');
    const second = canvas.getByRole('columnheader', { name: 'Second group' });
    await expect(second).toHaveAttribute('aria-colspan', '2');
    await expect(second).toHaveAttribute('aria-colindex', '3');
    await expect(canvas.getByRole('columnheader', { name: 'Charlie' })).toHaveAttribute(
      'aria-colindex',
      '3',
    );
    const charlie = canvas.getByRole('gridcell', { name: 'Charlie 1' });
    await expect(charlie).toHaveAttribute('aria-colindex', '3');
    await expect(charlie.closest('[role="row"]')).toHaveAttribute('aria-rowindex', '3');
    await waitFor(() => expect(args.onfit).toHaveBeenLastCalledWith(expect.any(Number)));

    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    await expect(grid).toHaveAttribute('tabindex', '0');
    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    await expect(alpha).toHaveFocus();
    await waitFor(() => expect(grid).toHaveAttribute('tabindex', '-1'));
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'After' })).toHaveFocus();
    await waitFor(() => expect(grid).toHaveAttribute('tabindex', '0'));
    await userEvent.tab({ shift: true });
    await expect(alpha).toHaveFocus();
    await waitFor(() => expect(grid).toHaveAttribute('tabindex', '-1'));
    await userEvent.tab({ shift: true });
    await expect(canvas.getByRole('button', { name: 'Before' })).toHaveFocus();
  }}
>
  {#snippet template(args)}
    {@render between('columns', args)}
  {/snippet}
</Story>

<Story
  name="A folded column"
  play={async ({ canvas, canvasElement, args }) => {
    const header = canvas.getByRole('columnheader', { name: 'Bravo' });
    await expect(canvas.queryByRole('gridcell', { name: /^Bravo/ })).toBeNull();
    await expect(canvas.getByRole('gridcell', { name: 'Charlie 1' })).toHaveAttribute(
      'aria-colindex',
      '3',
    );
    // Above the rows, all the way down to the foot.
    await waitFor(() => {
      const foot = canvas.getAllByRole('row').at(-1)!;
      const { left, width } = box(header);
      const hit = canvasElement.ownerDocument.elementFromPoint(left + width / 2, box(foot).top - 4);
      return expect(header.contains(hit)).toBe(true);
    });

    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    await expect(header).toHaveFocus();
    await userEvent.click(header);
    await expect(args.onpress).toHaveBeenLastCalledWith(
      { kind: 'column', column: 'bravo' },
      expect.anything(),
    );
  }}
>
  {#snippet template(args)}
    {@render between('folded', args, { groups: FOLDED })}
  {/snippet}
</Story>

<Story
  name="An empty group"
  play={async ({ canvas, args }) => {
    const spare = canvas.getByRole('columnheader', { name: 'Spare group' });
    await expect(spare).toHaveAttribute('aria-colindex', '3');
    await expect(spare).toHaveAttribute('aria-colspan', '1');
    await expect(canvas.getByRole('grid')).toHaveAttribute('aria-colcount', '7');
    await expect(canvas.getByRole('columnheader', { name: 'Second group' })).toHaveAttribute(
      'aria-colindex',
      '4',
    );
    await expect(canvas.getByRole('gridcell', { name: 'Charlie 1' })).toHaveAttribute(
      'aria-colindex',
      '4',
    );
    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    await expect(spare).toHaveFocus();
    await userEvent.click(spare);
    await expect(args.onpress).toHaveBeenLastCalledWith(
      { kind: 'group', group: 'spare' },
      expect.anything(),
    );
  }}
>
  {#snippet template(args)}
    {@render between('empty', args, { groups: WITH_EMPTY })}
  {/snippet}
</Story>

<Story
  name="Narrower than the view"
  play={async ({ canvas }) => {
    const grid = canvas.getByRole('grid');
    const rowEnd = canvas.getAllByRole('rowheader')[0]!;
    const edge = box(grid).left + grid.clientWidth;
    await waitFor(() => expect(Math.abs(box(rowEnd).right - edge)).toBeLessThan(1));
    await expect(grid.scrollWidth).toBe(grid.clientWidth);
    // It scrolls down with no bar to show for it.
    await expect(grid.scrollHeight).toBeGreaterThan(grid.clientHeight);
    await expect(grid.clientWidth).toBe(grid.offsetWidth);
    // What follows the last group stays beside it, and the room to spare comes after.
    const add = canvas.getByRole('button', { name: 'Add' });
    const last = canvas.getByRole('columnheader', { name: 'Second group' });
    await expect(box(add).left - box(last).right).toBeLessThan(box(add).width);
    await expect(box(rowEnd).left - box(add).right).toBeGreaterThan(box(add).width);
  }}
>
  {#snippet template(args)}
    {@render between('columns', args)}
  {/snippet}
</Story>

<Story
  name="Wider than the view"
  play={async ({ canvas, canvasElement }) => {
    const grid = canvas.getByRole('grid');
    const rowEnd = () => canvas.getAllByRole('rowheader')[0]!;
    const atEdge = () =>
      expect(Math.abs(box(rowEnd()).right - (box(grid).left + grid.clientWidth))).toBeLessThan(1);
    await expect(grid.scrollWidth).toBeGreaterThan(grid.clientWidth);
    await waitFor(atEdge);

    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    await userEvent.keyboard('{End}');
    const echo = canvas.getByRole('gridcell', { name: 'Echo 1' });
    await waitFor(() => expect(echo).toHaveFocus());
    await waitFor(() => expect(inView(grid, echo)).toBe(true));
    await atEdge();
    await userEvent.keyboard('{ArrowRight}');
    const add = canvas.getByRole('button', { name: 'Add' });
    await waitFor(() => expect(add).toHaveFocus());
    await waitFor(() => expect(box(add).right).toBeLessThanOrEqual(box(rowEnd()).left + 1));
    await userEvent.keyboard('{ArrowLeft}{Home}');
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    await waitFor(() => expect(alpha).toHaveFocus());
    await waitFor(() => expect(inView(grid, alpha)).toBe(true));
    await expect(grid.scrollLeft).toBe(0);

    // A folded header scrolled under the row ends stays under them.
    const delta = canvas.getByRole('columnheader', { name: 'Delta' });
    grid.scrollLeft += box(delta).left - box(rowEnd()).left - 8;
    await waitFor(() => {
      const foot = canvas.getAllByRole('row').at(-1)!;
      const { left, width } = box(delta);
      const hit = canvasElement.ownerDocument.elementFromPoint(left + width / 2, box(foot).top - 4);
      return expect(hit?.closest('[role="rowheader"]')).toBeTruthy();
    });
    await atEdge();
  }}
>
  {#snippet template(args)}
    {@render between('wide', args, { groups: WIDE, move: pastLastColumn, narrow: true })}
  {/snippet}
</Story>

<Story
  name="A long set"
  play={async ({ canvas, args }) => {
    const grid = canvas.getByRole('grid');
    await waitFor(() => expect(args.onfit).toHaveBeenCalled());
    await waitFor(() => expect(canvas.getByRole('gridcell', { name: 'C1 6' })).toBeVisible());
    const atTop = canvas.getAllByRole('row').length;
    await expect(atTop).toBeLessThan(20);

    grid.scrollTop = 300 * ROW_PX;
    const far = await canvas.findByRole('gridcell', { name: 'C1 303' });
    // The same rows, and the one the active cell is on.
    await expect(canvas.getAllByRole('row')).toHaveLength(atTop + 1);
    await expect(canvas.getByRole('gridcell', { name: 'C1 1' })).toBeInTheDocument();

    // The head and the foot have stayed at the edges of the view.
    const lines = canvas.getAllByRole('row');
    await expect(Math.abs(box(lines[0]!).top - box(grid).top)).toBeLessThan(1);
    await expect(
      Math.abs(box(lines.at(-1)!).bottom - (box(grid).top + grid.clientHeight)),
    ).toBeLessThan(1);

    // A row's offset reaches nothing inside it, or scrolling would restyle every cell.
    const row = far.closest('[role="row"]')!;
    await expect(getComputedStyle(row).getPropertyValue('--cell-grid-row')).toBe(
      `${302 * ROW_PX}px`,
    );
    await expect(getComputedStyle(far.firstElementChild!).getPropertyValue('--cell-grid-row')).toBe(
      '0px',
    );
  }}
>
  {#snippet template(args)}
    {@render harness('long', args, { groups: LONG, rowCount: 400 })}
  {/snippet}
</Story>

<Story
  name="Mounted away from the top"
  play={async ({ canvas }) => {
    const grid = canvas.getByRole('grid');
    const saved = await canvas.findByRole('gridcell', { name: 'Alpha 201' });
    await waitFor(() => expect(inView(grid, saved)).toBe(true));
    await expect(saved).not.toHaveFocus();
    await userEvent.click(canvas.getByRole('button', { name: 'Focus' }));
    await expect(saved).toHaveFocus();
  }}
>
  {#snippet template(args)}
    <Button size="sm" variant="outline" onclick={() => sheet?.focus()}>Focus</Button>
    {@render harness('restored', args, { rowCount: 400 })}
  {/snippet}
</Story>

<Story
  name="Mounted before its rows"
  play={async ({ canvas, args }) => {
    const grid = canvas.getByRole('grid');
    // Measured while the row `active` names is not there yet.
    await waitFor(() => expect(args.onfit).toHaveBeenCalled());
    await userEvent.click(canvas.getByRole('button', { name: 'Load' }));
    const saved = await canvas.findByRole('gridcell', { name: 'Alpha 201' });
    await waitFor(() => expect(inView(grid, saved)).toBe(true));
  }}
>
  {#snippet template(args)}
    <Button size="sm" variant="outline" onclick={() => (loaded = 400)}>Load</Button>
    {@render harness('unloaded', args, { rowCount: loaded })}
  {/snippet}
</Story>

<Story
  name="Selected cells"
  play={async ({ canvas, args }) => {
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    const bravo = canvas.getByRole('gridcell', { name: 'Bravo 2' });
    await expect(alpha).toHaveAttribute('aria-selected', 'true');
    await expect(bravo).toHaveAttribute('aria-selected', 'false');
    await userEvent.click(bravo);
    await expect(args.onpress).toHaveBeenLastCalledWith(
      { kind: 'cell', column: 'bravo', row: 1 },
      expect.anything(),
    );
    await expect(bravo).toHaveFocus();
    await waitFor(() => expect(bravo).toHaveAttribute('aria-selected', 'true'));
    await expect(alpha).toHaveAttribute('aria-selected', 'false');
  }}
>
  {#snippet template(args)}
    {@render harness('selected', args)}
  {/snippet}
</Story>

<Story
  name="Several selected"
  play={async ({ canvas }) => {
    await expect(canvas.getAllByRole('gridcell', { selected: true })).toHaveLength(3);
    for (const name of ['Alpha 1', 'Bravo 2', 'Charlie 3']) {
      await expect(canvas.getByRole('gridcell', { name })).toHaveAttribute('aria-selected', 'true');
    }
  }}
>
  {#snippet template(args)}
    {@render harness('several', args, {
      isSelected: (column, row) => several.has(`${column} ${row}`),
    })}
  {/snippet}
</Story>

<Story
  name="Without focus"
  play={async ({ canvas }) => {
    const grid = canvas.getByRole('grid');
    await expect(grid).toHaveAttribute('tabindex', '0');
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    await expect(alpha).toHaveAttribute('aria-selected', 'true');
    await expect(alpha).not.toHaveFocus();

    // The app moves `active` from outside: the grid follows, and takes no focus.
    const jump = canvas.getByRole('button', { name: 'Jump' });
    await userEvent.click(jump);
    await waitFor(() =>
      expect(inView(grid, canvas.getByRole('gridcell', { name: 'Alpha 16' }))).toBe(true),
    );
    await expect(jump).toHaveFocus();
  }}
>
  {#snippet template(args)}
    <Button size="sm" variant="outline" onclick={() => (places.unfocused = cellAt('alpha', 15))}>
      Jump
    </Button>
    {@render harness('unfocused', args)}
  {/snippet}
</Story>

<Story
  name="Arrow keys"
  play={async ({ canvas, args }) => {
    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    const walk = [
      ['{ArrowDown}', 'down', 'Alpha 2'],
      ['{ArrowRight}', 'right', 'Bravo 2'],
      ['{ArrowUp}', 'up', 'Bravo 1'],
      ['{ArrowLeft}', 'left', 'Alpha 1'],
      ['{PageDown}', 'page-down', 'Alpha 6'],
      ['{PageUp}', 'page-up', 'Alpha 1'],
      ['{End}', 'end', 'Delta 1'],
      ['{Home}', 'home', 'Alpha 1'],
    ] as const;
    for (const [key, move, name] of walk) {
      await userEvent.keyboard(key);
      await expect(args.onmove).toHaveBeenLastCalledWith(move, false);
      await waitFor(() => expect(canvas.getByRole('gridcell', { name })).toHaveFocus());
    }
  }}
>
  {#snippet template(args)}
    {@render between('arrows', args)}
  {/snippet}
</Story>

<Story
  name="Extending"
  play={async ({ canvas, args }) => {
    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    await expect(args.onmove).toHaveBeenLastCalledWith('down', true);
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}');
    await expect(args.onmove).toHaveBeenLastCalledWith('right', true);
    await waitFor(() =>
      expect(canvas.getAllByRole('gridcell', { selected: true })).toHaveLength(4),
    );
    await waitFor(() => expect(canvas.getByRole('gridcell', { name: 'Bravo 2' })).toHaveFocus());
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() =>
      expect(canvas.getAllByRole('gridcell', { selected: true })).toHaveLength(1),
    );
  }}
>
  {#snippet template(args)}
    {@render between('extending', args, { isSelected: inRange, move: extending })}
  {/snippet}
</Story>

<Story
  name="A key taken elsewhere"
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('textbox', { name: 'Note' }));
    await userEvent.keyboard('{ArrowLeft}{ArrowDown}{Home}');
    canvas.getByRole('spinbutton', { name: 'Level' }).focus();
    await userEvent.keyboard('{ArrowDown}{End}');
    canvas.getByRole('button', { name: 'Hold' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    canvas.getByRole('gridcell', { name: 'Alpha 1' }).focus();
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}{Alt>}{ArrowDown}{/Alt}');
    await userEvent.keyboard('{Meta>}{ArrowDown}{/Meta}');
    await expect(args.onmove).not.toHaveBeenCalled();
    await userEvent.keyboard('{ArrowDown}');
    await expect(args.onmove).toHaveBeenCalledTimes(1);
  }}
>
  {#snippet template(args)}
    {@render harness('elsewhere', args, { foot: fieldFoot })}
  {/snippet}
</Story>

<Story
  name="Scrolled away, then a key"
  play={async ({ canvas }) => {
    const grid = canvas.getByRole('grid');
    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    const start = canvas.getByRole('gridcell', { name: 'Alpha 3' });
    await expect(start).toHaveFocus();

    grid.scrollTop = 1002 * ROW_PX;
    await canvas.findByRole('gridcell', { name: 'Alpha 1005' });
    await expect(start).toHaveFocus();
    await expect(canvas.getAllByRole('row').length).toBeLessThan(20);
    await expect(grid.scrollTop).toBe(1002 * ROW_PX);

    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(canvas.getByRole('gridcell', { name: 'Alpha 4' })).toHaveFocus());
    await waitFor(() =>
      expect(inView(grid, canvas.getByRole('gridcell', { name: 'Alpha 4' }))).toBe(true),
    );
  }}
>
  {#snippet template(args)}
    {@render between('away', args, { rowCount: 2000 })}
  {/snippet}
</Story>

<Story
  name="Scrolled down and back"
  play={async ({ canvas }) => {
    const grid = canvas.getByRole('grid');
    await waitFor(() => expect(grid.querySelector('[data-grid-row]')).not.toBeNull());
    const body = grid.querySelector('[data-grid-row]')!.parentElement!;
    const drawn = () => [...body.children].map((row) => row.getAttribute('data-grid-row'));
    const NOTCH_PX = 100;
    const removed: Node[] = [];
    const observer = new MutationObserver((records) =>
      removed.push(...records.flatMap((record) => [...record.removedNodes])),
    );
    observer.observe(body, { childList: true });
    const over: string[] = [];
    const max = grid.scrollHeight - grid.clientHeight;
    const down = Array.from({ length: Math.ceil(max / NOTCH_PX) }, (_, step) => step + 1);
    const path = [...down, ...down.reverse().slice(1), 0];
    for (const step of path) {
      const before = new Set(drawn());
      const top = grid.scrollTop;
      grid.scrollTop = step * NOTCH_PX;
      if (grid.scrollTop === top) continue;
      for (let frame = 0; frame < 2; frame++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      const entered = drawn().filter((row) => !before.has(row)).length;
      // An element removed and still in the page was moved, and each move lays a row out again.
      const moved = removed.splice(0).filter((node) => node.isConnected).length;
      if (moved > entered) over.push(`to ${grid.scrollTop}: ${moved} moved, ${entered} entered`);
    }
    observer.disconnect();
    await expect(over).toEqual([]);
  }}
>
  {#snippet template(args)}
    <!-- The active row is near the top, and stays drawn ahead of the others when out of view. -->
    {@render between('away', args, { rowCount: 40 })}
  {/snippet}
</Story>

<Story
  name="Rows growing under the keyboard"
  play={async ({ canvas }) => {
    const grid = canvas.getByRole('grid');
    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    await expect(canvas.getByRole('gridcell', { name: 'Alpha 10' })).toHaveFocus();
    for (const name of ['Alpha 11', 'Alpha 12']) {
      await userEvent.keyboard('{ArrowDown}');
      await waitFor(() => expect(canvas.getByRole('gridcell', { name })).toHaveFocus());
      await waitFor(() => expect(inView(grid, canvas.getByRole('gridcell', { name }))).toBe(true));
    }
    await expect(grid).toHaveAttribute('aria-rowcount', '15');
  }}
>
  {#snippet template(args)}
    {@render between('growing', args, { rowCount: grown, move: growing })}
  {/snippet}
</Story>

<Story
  name="A control in the foot"
  play={async ({ canvas }) => {
    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Clear first' })).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Clear second' })).toHaveFocus());
  }}
>
  {#snippet template(args)}
    {@render between('foot', args, { move: acrossFeet })}
  {/snippet}
</Story>

<Story
  name="A disabled control in the foot"
  play={async ({ canvas, args }) => {
    const grid = canvas.getByRole('grid');
    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 2' });
    await expect(alpha).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(grid).toHaveFocus());
    await userEvent.keyboard('{ArrowUp}');
    await expect(args.onmove).toHaveBeenLastCalledWith('up', false);
    await waitFor(() => expect(alpha).toHaveFocus());
  }}
>
  {#snippet template(args)}
    {@render between('disabled', args, { foot: lockedFoot, move: intoFoot })}
  {/snippet}
</Story>

<Story
  name="A dropdown in the foot opened by a click"
  play={async ({ canvas, args }) => {
    const grid = canvas.getByRole('grid');
    const mode = canvas.getByRole('combobox', { name: 'Mode' });
    await userEvent.click(mode);
    await expect(mode).toHaveFocus();
    await expect(args.onpress).not.toHaveBeenCalled();

    grid.scrollTop = 10 * ROW_PX;
    await canvas.findByRole('gridcell', { name: 'Alpha 15' });
    await expect(mode).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    await expect(args.onmove).not.toHaveBeenCalled();
  }}
>
  {#snippet template(args)}
    {@render harness('dropdown', args, { foot: selectFoot })}
  {/snippet}
</Story>

<Story
  name="A row end"
  play={async ({ canvas, args }) => {
    const grid = canvas.getByRole('grid');
    await expect(canvas.getByRole('gridcell', { name: 'All' })).toHaveAttribute(
      'aria-colindex',
      '6',
    );
    await expect(canvas.getAllByRole('rowheader')[0]).toHaveAttribute('aria-colindex', '6');
    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    await expect(canvas.getByRole('button', { name: 'Run row 2' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    const run = () => canvas.getByRole('button', { name: 'Run row 3' });
    await waitFor(() => expect(run()).toHaveFocus());
    // The active row end, and it alone, is marked, which is what draws the ring.
    const marked = canvas.getAllByRole('rowheader').filter((end) => end.matches('[data-active]'));
    await expect(marked).toEqual([run().closest('[role="rowheader"]')]);
    await userEvent.click(run());
    await expect(args.onpress).not.toHaveBeenCalled();

    grid.scrollTop = 100 * ROW_PX;
    await canvas.findByRole('button', { name: 'Run row 103' });
    await expect(run()).toHaveFocus();
  }}
>
  {#snippet template(args)}
    {@render between('rowEnd', args, { rowCount: 200, move: downRowEnds })}
  {/snippet}
</Story>

<Story
  name="One cell changed"
  play={async ({ canvas, args }) => {
    const grid = canvas.getByRole('grid');
    await waitFor(() => expect(args.onfit).toHaveBeenCalled());
    const target = canvas.getByRole('gridcell', { name: 'Bravo 2' });
    // The measurements that follow the first draw have landed after two frames.
    for (let frame = 0; frame < 2; frame++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    const seen: MutationRecord[] = [];
    const observer = new MutationObserver((records) => seen.push(...records));
    observer.observe(grid, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    // A native click, so no focus moves.
    canvas.getByRole('button', { name: 'Change' }).click();
    await waitFor(() => expect(target).toHaveTextContent(/^Bravo$/));
    seen.push(...observer.takeRecords());
    observer.disconnect();
    await expect(target).toHaveAttribute('aria-selected', 'true');
    await expect(seen.filter((record) => !target.contains(record.target))).toHaveLength(0);
  }}
>
  {#snippet template(args)}
    <Button size="sm" variant="outline" onclick={() => (changed = true)}>Change</Button>
    {@render harness('changed', args, {
      cell: changingCell,
      isSelected: (column, row) =>
        isActive('changed', column, row) || (changed && column === 'bravo' && row === 1),
    })}
  {/snippet}
</Story>

<Story
  name="Pressing a button inside"
  play={async ({ canvas, args }) => {
    canvas.getByRole('button', { name: 'Before' }).focus();
    await userEvent.tab();
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    await expect(alpha).toHaveFocus();
    const hit = within(canvas.getByRole('gridcell', { name: 'Bravo 2' })).getByRole('button');
    await userEvent.click(hit);
    await waitFor(() => expect(hit).toHaveAttribute('aria-pressed', 'true'));
    await expect(alpha).toHaveFocus();
    await expect(args.onpress).not.toHaveBeenCalled();
  }}
>
  {#snippet template(args)}
    {@render between('inside', args, { cell: buttonCell })}
  {/snippet}
</Story>

{#snippet dragging(args: HarnessArgs, options: Options = {})}
  {#snippet groupName(group: string)}
    <span class="inset">{(options.groups ?? GROUPS).find(({ id }) => id === group)?.label}</span>
  {/snippet}
  {#snippet columnName(column: string)}
    <span class="inset">{headingOf(column, options.groups ?? GROUPS)}</span>
  {/snippet}
  <div class="stage" data-narrow={options.narrow ? '' : undefined}>
    <CellGrid
      bind:this={sheet}
      label={args.label}
      groups={options.groups ?? GROUPS}
      rowCount={options.rowCount ?? ROWS}
      rowEndWidth={48}
      tailWidth={48}
      active={null}
      isSelected={options.isSelected ?? (() => false)}
      cellLabel={nameOf}
      groupHeader={groupName}
      columnHeader={columnName}
      cell={cellText}
      groupFooter={clearFoot}
      rowEnd={runRow}
      corner={cornerName}
      tail={addGroup}
      isTarget={(column, row) => targets.has(`${column} ${row}`)}
      insertion={drag?.insertion ?? null}
      onpress={(place, event) => press(options, place, event)}
    />
  </div>
  {#if layer}
    <DragLayer {...layer} />
  {/if}
{/snippet}

<Story
  name="Dragging a cell"
  play={async ({ canvas, canvasElement }) => {
    const charlie = canvas.getByRole('gridcell', { name: 'Charlie 3' });
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    const held = await pickUp(alpha, centre(charlie));
    await waitFor(() => expect(targetsIn(canvasElement)).toEqual(['Charlie 3']));
    await expect(layerIn(canvasElement)).toHaveAttribute('data-effect', 'move');
    await held.release();
    await expect(dropped).toHaveBeenLastCalledWith({
      over: { kind: 'cell', column: 'charlie', row: 2 },
      insertion: null,
      copy: false,
    });
    await waitFor(() => expect(layerIn(canvasElement)).toBeNull());
    await expect(targetsIn(canvasElement)).toEqual([]);
  }}
>
  {#snippet template(args)}
    {@render dragging(args)}
  {/snippet}
</Story>

<Story
  name="Dragging several"
  play={async ({ canvas, canvasElement }) => {
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    const held = await pickUp(alpha, centre(canvas.getByRole('gridcell', { name: 'Charlie 3' })));
    await waitFor(() =>
      expect(targetsIn(canvasElement)).toEqual(['Charlie 3', 'Delta 3', 'Charlie 4', 'Delta 4']),
    );
    await expect(layerIn(canvasElement)).toHaveTextContent(/Alpha 1\s*\+3/);
    await held.release();
  }}
>
  {#snippet template(args)}
    {@render dragging(args, {
      isSelected: (column, row) => (column === 'alpha' || column === 'bravo') && row < 2,
    })}
  {/snippet}
</Story>

<Story
  name="Held at the edge"
  play={async ({ canvas, canvasElement }) => {
    const grid = canvas.getByRole('grid');
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    await waitFor(() => expect(canvas.getByRole('gridcell', { name: 'Alpha 6' })).toBeVisible());
    const edge = { x: centre(alpha).x, y: bottomEdge(grid) };
    const held = await pickUp(alpha, edge);
    await waitFor(() => expect(grid.scrollTop).toBeGreaterThan(10 * ROW_PX), { timeout: 5000 });
    await expect(canvas.queryByRole('gridcell', { name: 'Alpha 1' })).toBeNull();

    await held.release();
    const drawn = canvasElement.ownerDocument
      .elementFromPoint(edge.x, edge.y)
      ?.closest('[role="gridcell"]');
    const over = dropped.mock.lastCall?.[0].over;
    await expect(over?.kind).toBe('cell');
    if (over?.kind !== 'cell') return;
    await expect(drawn).toHaveAccessibleName(nameOf(over.column, over.row));
    await expect(over.row).toBeGreaterThan(10);
  }}
>
  {#snippet template(args)}
    {@render dragging(args, { rowCount: 200 })}
  {/snippet}
</Story>

<Story
  name="Held at the side edges"
  play={async ({ canvas }) => {
    const grid = canvas.getByRole('grid');
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    await waitFor(() => expect(canvas.getByRole('gridcell', { name: 'Alpha 3' })).toBeVisible());
    // Short of the row ends, which take no part in the edge.
    const right = box(canvas.getAllByRole('rowheader')[0]!).left - 8;
    const { y } = centre(canvas.getByRole('gridcell', { name: 'Alpha 3' }));

    const held = await pickUp(alpha, { x: right, y });
    await waitFor(() => expect(grid.scrollLeft).toBeGreaterThan(0), { timeout: 5000 });
    await held.moveTo({ x: box(grid).left + 8, y });
    await waitFor(() => expect(grid.scrollLeft).toBe(0), { timeout: 5000 });
    await held.release();

    // A column is carried across only, even from near the bottom edge.
    const header = canvas.getByRole('columnheader', { name: 'Alpha' });
    const carried = await pickUp(header, { x: right, y: bottomEdge(grid) });
    await waitFor(() => expect(grid.scrollLeft).toBeGreaterThan(100), { timeout: 5000 });
    await expect(grid.scrollTop).toBe(0);
    await carried.release();
  }}
>
  {#snippet template(args)}
    {@render dragging(args, { groups: WIDE, narrow: true })}
  {/snippet}
</Story>

<Story
  name="Passing the edge quickly"
  play={async ({ canvas }) => {
    const grid = canvas.getByRole('grid');
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    await waitFor(() => expect(canvas.getByRole('gridcell', { name: 'Alpha 6' })).toBeVisible());
    const { x } = centre(alpha);
    const held = await pickUp(alpha, { x, y: box(grid).bottom + 40 });
    // In across the bottom edge, long enough for a frame to see it there.
    await held.moveTo({ x, y: bottomEdge(grid) });
    await waitFor(() =>
      expect(overed).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'cell' })),
    );
    await held.moveTo(centre(canvas.getByRole('gridcell', { name: 'Alpha 3' })));
    await new Promise((resolve) => setTimeout(resolve, 400));
    await expect(grid.scrollTop).toBe(0);
    await held.release();
  }}
>
  {#snippet template(args)}
    {@render dragging(args, { rowCount: 200 })}
  {/snippet}
</Story>

<Story
  name="Cancelled"
  play={async ({ canvas, canvasElement }) => {
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    const held = await pickUp(alpha, centre(canvas.getByRole('gridcell', { name: 'Charlie 3' })));
    await waitFor(() => expect(targetsIn(canvasElement)).toEqual(['Charlie 3']));
    await held.user.keyboard('{Escape}');
    await waitFor(() => expect(layerIn(canvasElement)).toBeNull());
    await expect(targetsIn(canvasElement)).toEqual([]);
    await held.release();
    await expect(dropped).not.toHaveBeenCalled();
  }}
>
  {#snippet template(args)}
    {@render dragging(args)}
  {/snippet}
</Story>

<Story
  name="Copying"
  play={async ({ canvas, canvasElement }) => {
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    const held = await pickUp(alpha, centre(canvas.getByRole('gridcell', { name: 'Charlie 2' })));
    const effect = (name: string) =>
      waitFor(() => expect(layerIn(canvasElement)).toHaveAttribute('data-effect', name));
    await effect('move');
    await held.user.keyboard('{Control>}');
    await effect('copy');
    await held.user.keyboard('{/Control}');
    await effect('move');
    await held.user.keyboard('{Control>}');
    await held.release();
    await held.user.keyboard('{/Control}');
    await expect(dropped).toHaveBeenLastCalledWith(expect.objectContaining({ copy: true }));
  }}
>
  {#snippet template(args)}
    {@render dragging(args)}
  {/snippet}
</Story>

<Story
  name="Reordering columns"
  play={async ({ canvas, canvasElement }) => {
    const grid = canvas.getByRole('grid');
    const header = (name: string) => canvas.getByRole('columnheader', { name });
    const { y } = centre(header('Bravo'));
    const lineAt = (x: number) =>
      waitFor(() => {
        const line = box(lineIn(canvasElement)!);
        return expect(Math.abs(line.left + line.width / 2 - x)).toBeLessThanOrEqual(2);
      });

    const held = await pickUp(header('Bravo'), { x: box(header('Alpha')).left + 8, y });
    await lineAt(box(grid).left);
    // From under the group headers to the bottom.
    const line = box(lineIn(canvasElement)!);
    await expect(Math.abs(line.top - box(header('Alpha')).top)).toBeLessThanOrEqual(1);
    await expect(Math.abs(line.bottom - box(grid).bottom)).toBeLessThanOrEqual(1);

    await held.moveTo({ x: box(header('Charlie')).right - 8, y });
    await lineAt(box(header('Delta')).left);
    await held.moveTo({ x: box(header('Delta')).right + 40, y });
    await lineAt(box(header('Delta')).right);
    await held.release();
    await expect(dropped).toHaveBeenLastCalledWith(
      expect.objectContaining({ insertion: { kind: 'column', group: 'second', index: 2 } }),
    );
    await waitFor(() => expect(lineIn(canvasElement)).toBeNull());
  }}
>
  {#snippet template(args)}
    {@render dragging(args)}
  {/snippet}
</Story>

<Story
  name="Reordering groups"
  play={async ({ canvas, canvasElement }) => {
    const grid = canvas.getByRole('grid');
    const first = canvas.getByRole('columnheader', { name: 'First group' });
    const second = canvas.getByRole('columnheader', { name: 'Second group' });
    const { y } = centre(second);
    // The middle of the gap after each group, and the grid's start before the first.
    const lineBefore = (index: number) =>
      waitFor(() => {
        const at = [box(grid).left, box(first).right + 3, box(second).right + 3][index]!;
        const line = box(lineIn(canvasElement)!);
        return expect(Math.abs(line.left + line.width / 2 - at)).toBeLessThanOrEqual(2);
      });

    const held = await pickUp(second, { x: box(first).left + 8, y });
    await lineBefore(0);
    const line = box(lineIn(canvasElement)!);
    await expect(Math.abs(line.top - box(grid).top)).toBeLessThanOrEqual(1);
    await expect(Math.abs(line.bottom - box(grid).bottom)).toBeLessThanOrEqual(1);
    await held.moveTo({ x: box(first).right - 8, y });
    await lineBefore(1);
    await held.moveTo({ x: box(second).right + 40, y });
    await lineBefore(2);
    await held.release();
    await expect(dropped).toHaveBeenLastCalledWith(
      expect.objectContaining({ insertion: { kind: 'group', index: 2 } }),
    );
  }}
>
  {#snippet template(args)}
    {@render dragging(args)}
  {/snippet}
</Story>

<Story
  name="Into an empty group"
  play={async ({ canvas, canvasElement }) => {
    const alpha = canvas.getByRole('columnheader', { name: 'Alpha' });
    const spare = canvas.getByRole('columnheader', { name: 'Spare group' });
    const held = await pickUp(alpha, { x: centre(spare).x, y: centre(alpha).y });
    await waitFor(() => {
      const line = box(lineIn(canvasElement)!);
      return expect(Math.abs(line.left + line.width / 2 - box(spare).left)).toBeLessThanOrEqual(2);
    });
    await held.release();
    await expect(dropped).toHaveBeenLastCalledWith(
      expect.objectContaining({ insertion: { kind: 'column', group: 'spare', index: 0 } }),
    );
  }}
>
  {#snippet template(args)}
    {@render dragging(args, { groups: WITH_EMPTY })}
  {/snippet}
</Story>

<Story
  name="Over a folded column"
  play={async ({ canvas, canvasElement }) => {
    const grid = canvas.getByRole('grid');
    const alpha = canvas.getByRole('gridcell', { name: 'Alpha 1' });
    const bravo = canvas.getByRole('columnheader', { name: 'Bravo' });
    const charlie = canvas.getByRole('columnheader', { name: 'Charlie' });
    await waitFor(() => expect(bravo).toBeVisible());
    const below = bottomEdge(grid);
    const held = await pickUp(alpha, { x: centre(bravo).x, y: below });
    const over = (place: CellGridPlace | null) =>
      waitFor(() => expect(overed).toHaveBeenLastCalledWith(place));
    // Past the last row, the strip is still its column.
    await over({ kind: 'column', column: 'bravo' });
    await expect(layerIn(canvasElement)).toHaveAttribute('data-effect', 'refused');

    const rowEnd = canvas.getAllByRole('rowheader')[0]!;
    const first = canvas.getByRole('columnheader', { name: 'First group' });
    const asked: [Point, CellGridPlace | null][] = [
      [{ x: centre(charlie).x, y: below }, null],
      [centre(rowEnd), { kind: 'row', row: 0 }],
      // The gap between the two groups.
      [{ x: box(first).right + 3, y: centre(alpha).y }, null],
      [centre(first), { kind: 'group', group: 'first' }],
      [centre(charlie), { kind: 'column', column: 'charlie' }],
      [centre(canvas.getByRole('button', { name: 'Add' })), { kind: 'tail' }],
      [
        centre(canvas.getByRole('button', { name: 'Clear second' })),
        { kind: 'foot', group: 'second' },
      ],
      [{ x: centre(alpha).x, y: box(grid).bottom + 40 }, null],
    ];
    for (const [point, place] of asked) {
      await held.moveTo(point);
      await over(place);
    }
    await held.release();
  }}
>
  {#snippet template(args)}
    {@render dragging(args, { groups: FOLDED, rowCount: 2 })}
  {/snippet}
</Story>

<Story
  name="Resizing a column"
  play={async ({ canvas }) => {
    for (const spy of [resized, restored, cancelled]) spy.mockClear();
    const grip = canvas.getByRole('separator', { name: 'Resize Alpha' });
    const header = canvas.getByRole('columnheader', { name: 'Alpha' });
    await expect(grip).not.toHaveAttribute('tabindex');
    const width = (px: number) => waitFor(() => expect(box(header).width).toBe(px));
    const { x, y } = centre(grip);
    const press = (by: number) => [
      { keys: '[MouseLeft>]', target: grip, coords: coords({ x, y }) },
      { target: grip, coords: coords({ x: x + by, y }) },
    ];

    const user = userEvent.setup();
    await user.pointer(press(40));
    await expect(resized).toHaveBeenLastCalledWith('alpha', 104, false, { alt: false });
    await width(104);
    await user.keyboard('{Alt>}');
    await user.pointer({ target: grip, coords: coords({ x: x + 50, y }) });
    await user.pointer({ keys: '[/MouseLeft]', target: grip });
    await user.keyboard('{/Alt}');
    await expect(resized).toHaveBeenLastCalledWith('alpha', 114, true, { alt: true });
    await width(114);

    await user.dblClick(grip);
    await expect(restored).toHaveBeenLastCalledWith('alpha');
    await width(64);

    resized.mockClear();
    const from = centre(grip);
    await user.pointer([
      { keys: '[MouseLeft>]', target: grip, coords: coords(from) },
      { target: grip, coords: coords({ x: from.x + 30, y }) },
    ]);
    await width(94);
    await user.keyboard('{Escape}');
    await expect(cancelled).toHaveBeenCalledTimes(1);
    await user.pointer({ keys: '[/MouseLeft]', target: grip });
    await width(64);
    await expect(resized).not.toHaveBeenCalledWith('alpha', expect.anything(), true, {
      alt: false,
    });
  }}
>
  {#snippet template(args)}
    {#snippet groupName(group: string)}
      <span class="inset">{GROUPS.find(({ id }) => id === group)?.label}</span>
    {/snippet}
    {#snippet columnName(column: string)}
      <span class="inset">{capitalized(column)}</span>
    {/snippet}
    <div class="stage">
      <CellGrid
        label={args.label}
        groups={sized}
        rowCount={ROWS}
        active={null}
        isSelected={() => false}
        cellLabel={nameOf}
        groupHeader={groupName}
        columnHeader={columnName}
        cell={cellText}
        onresizecolumn={(column, width, final, modifiers) => {
          widths[column] = width;
          resized(column, width, final, modifiers);
        }}
        onrestorecolumn={(column) => {
          delete widths[column];
          restored(column);
        }}
        oncancelresize={() => {
          widths = {};
          cancelled();
        }}
      />
    </div>
  {/snippet}
</Story>

<Story
  name="A right-click"
  play={async ({ canvas, args }) => {
    const asked = [
      [
        canvas.getByRole('gridcell', { name: 'Bravo 2' }),
        { kind: 'cell', column: 'bravo', row: 1 },
      ],
      [
        canvas.getByRole('columnheader', { name: 'Charlie' }),
        { kind: 'column', column: 'charlie' },
      ],
      [
        canvas.getByRole('button', { name: 'Clear first' }),
        { kind: 'foot', group: 'first', stop: 'clear' },
      ],
      [canvas.getByRole('button', { name: 'Run row 1' }), { kind: 'row', row: 0 }],
      [canvas.getByRole('button', { name: 'Add' }), { kind: 'tail' }],
    ] as const;
    for (const [target, place] of asked) {
      await userEvent.pointer({ keys: '[MouseRight]', target });
      await expect(args.onmenu).toHaveBeenLastCalledWith(
        place,
        expect.objectContaining({ defaultPrevented: true }),
      );
    }
    await expect(args.onpress).not.toHaveBeenCalled();
  }}
>
  {#snippet template(args)}
    {@render harness('menu', args)}
  {/snippet}
</Story>

<style>
  @layer components {
    .stage {
      inline-size: var(--size-dialog-w);
      max-inline-size: 100%;
      block-size: var(--size-list-max);
      border: var(--size-line) solid var(--border);
    }

    .stage[data-narrow] {
      inline-size: var(--size-list-max);
    }

    /* A head or foot cell is edge to edge. */
    .inset {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      padding-inline: var(--space-3);
    }
  }
</style>
