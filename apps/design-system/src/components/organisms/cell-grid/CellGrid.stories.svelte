<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import type { Snippet } from 'svelte';
  import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
  import Button from '../../atoms/button/Button.svelte';
  import IconButton from '../../atoms/icon-button/IconButton.svelte';
  import Select from '../../atoms/select/Select.svelte';
  import TextField from '../../atoms/text-field/TextField.svelte';
  import NumberField from '../../molecules/number-field/NumberField.svelte';
  import CellGrid, {
    type CellGridColumn,
    type CellGridGroup,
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
    };
  }

  let places = $state(initialPlaces());
  let grown = $state(10);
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
  <Button size="sm" variant="outline" tabindex={-1} data-stop="clear" aria-label="Clear {group}">
    Clear
  </Button>
{/snippet}

{#snippet lockedFoot(group: string)}
  <Button size="sm" variant="outline" tabindex={-1} data-stop="lock" disabled={group === 'first'}>
    Lock
  </Button>
{/snippet}

{#snippet fieldFoot(group: string)}
  {#if group === 'first'}
    <TextField aria-label="Note" />
  {:else}
    <NumberField value={5} min={0} max={10} label="Level" />
    <Button size="sm" variant="outline" tabindex={-1} onkeydown={(event) => event.preventDefault()}>
      Hold
    </Button>
  {/if}
{/snippet}

{#snippet selectFoot(group: string)}
  {#if group === 'first'}
    <Select
      size="sm"
      aria-label="Mode"
      options={[
        { value: 'one', label: 'One' },
        { value: 'two', label: 'Two' },
      ]}
    />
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

{#snippet addGroup()}
  <IconButton label="Add" icon="plus" size="icon-sm" tabindex={-1} data-stop="add" />
{/snippet}

{#snippet harness(key: Key, args: HarnessArgs, options: Options = {})}
  {#snippet groupName(group: string)}
    <span>{(options.groups ?? GROUPS).find(({ id }) => id === group)?.label}</span>
  {/snippet}
  {#snippet columnName(column: string)}
    <span>{headingOf(column, options.groups ?? GROUPS)}</span>
  {/snippet}
  <div class="stage" data-narrow={options.narrow ? '' : undefined}>
    <CellGrid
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
  }
</style>
