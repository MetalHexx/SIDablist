<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
  import Button from '../../atoms/button/Button.svelte';
  import TreeGrid, {
    type TreeGridColumn,
    type TreeGridRow,
    type TreeGridSort,
  } from './TreeGrid.svelte';

  interface Tune {
    id: string;
    cells: Readonly<Record<string, string>>;
    parts?: number;
    missing?: string;
    playing?: boolean;
  }

  interface Source {
    rowCount: number;
    rowAt: (index: number) => TreeGridRow | null;
  }

  interface HarnessArgs {
    label: string;
    onselect?: ((id: string) => void) | undefined;
    onexpand?: ((id: string, expanded: boolean) => void) | undefined;
    onsort?: ((column: string) => void) | undefined;
    onrange?: ((start: number, end: number) => void) | undefined;
    onleave?: (() => void) | undefined;
    onrowpress?: ((id: string, event: PointerEvent) => void) | undefined;
    onactivate?: ((id: string) => void) | undefined;
  }

  const KEYS = [
    'sorted',
    'expanded',
    'selected',
    'chevron',
    'dimmed',
    'marker',
    'loading',
    'arriving',
    'tabbing',
    'arrows',
    'edges',
    'pages',
    'branches',
    'activate',
    'large',
    'scrolled',
    'recycled',
    'above',
    'reset',
    'owed',
    'empty',
    'entered',
    'enteredEmpty',
    'pane',
    'pickedUp',
    'fixed',
    'enterActivates',
    'plusMinus',
    'takenKey',
  ] as const;
  type Key = (typeof KEYS)[number];

  function perKey<T>(initial: () => T): Record<Key, T> {
    return Object.fromEntries(KEYS.map((key) => [key, initial()])) as Record<Key, T>;
  }

  const COLUMNS: readonly TreeGridColumn[] = [
    { id: 'title', label: 'Title', width: '3fr', sortable: true },
    { id: 'artist', label: 'Artist', width: '2fr', sortable: true },
    { id: 'year', label: 'Year', width: '1fr', sortable: true, align: 'end', tabular: true },
    { id: 'length', label: 'Length', width: '1fr', sortable: false, align: 'end', tabular: true },
  ];

  const MISSING = 'The file is missing from the collection';

  const TUNES: readonly Tune[] = [
    {
      id: 'commando',
      cells: { title: 'Commando', artist: 'Rob Hubbard', year: '1985', length: '3:21' },
      parts: 2,
    },
    {
      id: 'monty',
      cells: { title: 'Monty on the Run', artist: 'Rob Hubbard', year: '1985', length: '4:02' },
    },
    {
      id: 'wizball',
      cells: { title: 'Wizball', artist: 'Martin Galway', year: '1987', length: '2:45' },
      parts: 3,
    },
    {
      id: 'cybernoid',
      cells: { title: 'Cybernoid', artist: 'Jeroen Tel', year: '1988', length: '3:30' },
    },
    {
      id: 'ninja',
      cells: { title: 'The Last Ninja', artist: 'Ben Daglish', year: '1987', length: '5:12' },
    },
  ];

  const WITH_MISSING = TUNES.map((tune) =>
    tune.id === 'cybernoid' ? { ...tune, missing: MISSING } : tune,
  );
  const WITH_PLAYING = TUNES.map((tune) =>
    tune.id === 'ninja' ? { ...tune, playing: true } : tune,
  );

  function tuneRows(tunes: readonly Tune[], open: readonly string[]): TreeGridRow[] {
    return tunes.flatMap((tune): TreeGridRow[] => {
      const parts = tune.parts ?? 0;
      const expanded = open.includes(tune.id);
      const parent: TreeGridRow = {
        id: tune.id,
        level: 1,
        cells: tune.cells,
        expandable: parts > 0,
        expanded,
        ...(tune.missing ? { dimmed: true, description: tune.missing } : {}),
        ...(tune.playing ? { marker: true } : {}),
      };
      const children = expanded
        ? Array.from({ length: parts }, (_, at): TreeGridRow => {
            const part = at + 1;
            return {
              id: `${tune.id}-${part}`,
              level: 2,
              ordinal: String(part),
              cells: { title: `Part ${part}` },
              expandable: false,
              expanded: false,
            };
          })
        : [];
      return [parent, ...children];
    });
  }

  function sortTunes(tunes: readonly Tune[], sort: TreeGridSort): Tune[] {
    const sign = sort.direction === 'ascending' ? 1 : -1;
    return [...tunes].sort(
      (a, b) =>
        sign *
        (a.cells[sort.column] ?? '').localeCompare(b.cells[sort.column] ?? '', undefined, {
          numeric: true,
        }),
    );
  }

  function fileRow(index: number): TreeGridRow {
    const number = index + 1;
    return {
      id: `file-${number}`,
      level: 1,
      cells: {
        title: `File ${number}`,
        artist: `Artist ${(number % 9) + 1}`,
        year: String(1982 + (number % 20)),
        length: `${number % 6}:${String(number % 60).padStart(2, '0')}`,
      },
      expandable: false,
      expanded: false,
    };
  }

  const LOADED = tuneRows(TUNES, []);

  const grabbable = (rows: readonly TreeGridRow[]) =>
    rows.map((row) => ({ ...row, grabbable: true }));

  function listOf(rows: readonly TreeGridRow[]): Source {
    return { rowCount: rows.length, rowAt: (index) => rows[index] ?? null };
  }

  function filesOf(rowCount: number): Source {
    return { rowCount, rowAt: (index) => (index < rowCount ? fileRow(index) : null) };
  }

  /** The files with `added` new rows ahead of them, as when a page is prepended. */
  function filesBelow(added: number): Source {
    return {
      rowCount: added + 200,
      rowAt: (index) =>
        index < added
          ? { ...fileRow(index), id: `added-${index}`, cells: { title: `Added ${index + 1}` } }
          : fileRow(index - added),
    };
  }

  /** The row that has focus, by its position in the grid (the header is 1). */
  function focusedRowIndex(canvasElement: HTMLElement): number {
    return Number(canvasElement.ownerDocument.activeElement?.getAttribute('aria-rowindex'));
  }

  const { Story } = defineMeta({
    title: 'Organisms/TreeGrid',
    component: TreeGrid,
    args: {
      label: 'Tunes',
      onselect: fn(),
      onexpand: fn(),
      onsort: fn(),
      onrange: fn(),
    },
  });
</script>

<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import { SvelteSet } from 'svelte/reactivity';

  const PAGE = 20;
  const ARRIVAL_MS = 300;

  /** The grid a story enters from outside. */
  let entering = $state<ReturnType<typeof TreeGrid>>();
  let resetKey = $state('first');
  let added = $state(0);
  let replaced = $state(false);
  let filled = $state(false);
  let sorting = $state<TreeGridSort>({ column: 'title', direction: 'ascending' });
  let open = $state<Record<Key, string[]>>({
    ...perKey<string[]>(() => []),
    expanded: ['commando'],
  });
  let chosen = $state<Record<Key, string | null>>({
    ...perKey<string | null>(() => null),
    selected: 'monty',
  });

  /** The pages the app has fetched; a row on any other page is a placeholder. */
  let arrived = $state<number[]>([0]);
  const requested = new SvelteSet([0]);

  function sortBy(column: string) {
    sorting = {
      column,
      direction:
        sorting.column === column && sorting.direction === 'ascending' ? 'descending' : 'ascending',
    };
  }

  function toggle(key: Key, id: string, expanded: boolean) {
    open[key] = expanded ? [...open[key], id] : open[key].filter((openId) => openId !== id);
  }

  function fetchPages(start: number, end: number) {
    for (let page = Math.floor(start / PAGE); page <= Math.floor((end - 1) / PAGE); page++) {
      if (requested.has(page)) continue;
      requested.add(page);
      setTimeout(() => arrived.push(page), ARRIVAL_MS);
    }
  }

  const arriving: Source = {
    rowCount: 60,
    rowAt: (index) => (arrived.includes(Math.floor(index / PAGE)) ? fileRow(index) : null),
  };

  const loading: Source = {
    rowCount: 8,
    rowAt: (index) => (index < 2 ? LOADED[index] : null),
  };

  /** Takes Enter and plus before the grid hears them, as an app's own shortcuts would. */
  const takeKeys: Attachment<HTMLElement> = (node) => {
    const take = (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === '+') event.preventDefault();
    };
    node.addEventListener('keydown', take, true);
    return () => node.removeEventListener('keydown', take, true);
  };
</script>

{#snippet harness(
  key: Key,
  args: HarnessArgs,
  source: Source,
  onrange = args.onrange,
  reset?: string,
)}
  <div class="stage">
    <TreeGrid
      label={args.label}
      columns={COLUMNS}
      rowCount={source.rowCount}
      rowAt={source.rowAt}
      resetKey={reset}
      sort={key === 'sorted' ? sorting : null}
      onsort={(column) => {
        if (key === 'sorted') sortBy(column);
        args.onsort?.(column);
      }}
      bind:selected={chosen[key]}
      onselect={args.onselect}
      onexpand={(id, expanded) => {
        toggle(key, id, expanded);
        args.onexpand?.(id, expanded);
      }}
      {onrange}
      onleave={args.onleave}
      onrowpress={args.onrowpress}
      onactivate={args.onactivate}
    />
  </div>
{/snippet}

<Story
  name="Sorted column"
  play={async ({ canvas, args }) => {
    const title = canvas.getByRole('columnheader', { name: 'Title' });
    const firstRow = () => canvas.getAllByRole('row')[1];
    await expect(title).toHaveAttribute('aria-sort', 'ascending');
    await expect(firstRow()).toHaveAccessibleName(/^Commando/);

    await userEvent.click(within(title).getByRole('button', { name: 'Title' }));
    await expect(args.onsort).toHaveBeenLastCalledWith('title');
    await waitFor(() => expect(title).toHaveAttribute('aria-sort', 'descending'));
    await expect(firstRow()).toHaveAccessibleName(/^Wizball/);

    const year = canvas.getByRole('columnheader', { name: 'Year' });
    await userEvent.click(within(year).getByRole('button', { name: 'Year' }));
    await waitFor(() => expect(year).toHaveAttribute('aria-sort', 'ascending'));
    await expect(title).not.toHaveAttribute('aria-sort');

    const length = canvas.getByRole('columnheader', { name: 'Length' });
    await expect(within(length).queryByRole('button')).toBeNull();
  }}
>
  {#snippet template(args)}
    {@render harness('sorted', args, listOf(tuneRows(sortTunes(TUNES, sorting), open.sorted)))}
  {/snippet}
</Story>

<Story
  name="Expanded and collapsed rows"
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('treegrid', { name: 'Tunes' })).toHaveAttribute(
      'aria-rowcount',
      '8',
    );
    const parent = canvas.getByRole('row', { name: /^Commando/ });
    await expect(parent).toHaveAttribute('aria-expanded', 'true');
    await expect(parent).toHaveAttribute('aria-level', '1');
    const part = canvas.getByRole('row', { name: /Part 2/ });
    await expect(part).toHaveAttribute('aria-level', '2');
    await expect(part).not.toHaveAttribute('aria-expanded');
    await expect(within(part).getByText('2')).toBeInTheDocument();
    await expect(canvas.getByRole('row', { name: /^Wizball/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(canvas.getByRole('row', { name: /^Monty/ })).not.toHaveAttribute('aria-expanded');
  }}
>
  {#snippet template(args)}
    {@render harness('expanded', args, listOf(tuneRows(TUNES, open.expanded)))}
  {/snippet}
</Story>

<Story
  name="Chevron toggles"
  play={async ({ canvas, args }) => {
    const chevron = canvas
      .getByRole('row', { name: /^Commando/ })
      .querySelector<HTMLElement>('[data-chevron]')!;
    await userEvent.click(chevron);
    await expect(args.onexpand).toHaveBeenLastCalledWith('commando', true);
    const parent = () => canvas.getByRole('row', { name: /^Commando/ });
    await waitFor(() => expect(parent()).toHaveAttribute('aria-expanded', 'true'));
    await expect(parent()).toHaveAttribute('aria-selected', 'false');
    await expect(canvas.getByRole('row', { name: /Part 1/ })).toBeVisible();
    await userEvent.click(chevron);
    await waitFor(() => expect(parent()).toHaveAttribute('aria-expanded', 'false'));
  }}
>
  {#snippet template(args)}
    {@render harness('chevron', args, listOf(tuneRows(TUNES, open.chevron)))}
  {/snippet}
</Story>

<Story
  name="Selected row"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('row', { name: /^Monty/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await userEvent.click(canvas.getByRole('row', { name: /^Wizball/ }));
    await expect(canvas.getByRole('row', { name: /^Wizball/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(canvas.getByRole('row', { name: /^Monty/ })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    await expect(args.onselect).toHaveBeenLastCalledWith('wizball');
  }}
>
  {#snippet template(args)}
    {@render harness('selected', args, listOf(tuneRows(TUNES, open.selected)))}
  {/snippet}
</Story>

<Story
  name="Dimmed row"
  play={async ({ canvas, canvasElement }) => {
    const row = canvas.getByRole('row', { name: /^Cybernoid/ });
    await expect(row).toHaveAttribute('aria-disabled', 'true');
    await expect(row).toHaveAccessibleDescription(MISSING);
    await expect(row).not.toHaveAttribute('title');
    await expect(canvas.getByRole('row', { name: /^Wizball/ })).not.toHaveAttribute(
      'aria-disabled',
    );
    const tip = canvasElement.querySelector<HTMLElement>('[role="tooltip"]')!;
    await expect(tip).toHaveTextContent(MISSING);
    await expect(tip).not.toBeVisible();
    row.focus();
    await expect(row).toHaveFocus();
    await waitFor(() => expect(tip).toBeVisible());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(tip).not.toBeVisible());
    await expect(row).toHaveFocus();
  }}
>
  {#snippet template(args)}
    {@render harness('dimmed', args, listOf(tuneRows(WITH_MISSING, open.dimmed)))}
  {/snippet}
</Story>

<Story
  name="Marker"
  play={async ({ canvas }) => {
    const row = canvas.getByRole('row', { name: /^The Last Ninja/ });
    await expect(within(row).getByText('Playing')).toBeInTheDocument();
    await expect(
      within(canvas.getByRole('row', { name: /^Wizball/ })).queryByText('Playing'),
    ).toBeNull();
  }}
>
  {#snippet template(args)}
    {@render harness('marker', args, listOf(tuneRows(WITH_PLAYING, open.marker)))}
  {/snippet}
</Story>

<Story
  name="Placeholder rows"
  play={async ({ canvas, canvasElement, args }) => {
    await expect(canvas.getByRole('treegrid', { name: 'Tunes' })).toHaveAttribute(
      'aria-rowcount',
      '9',
    );
    const placeholders = canvasElement.querySelectorAll('[role="row"][aria-busy="true"]');
    await expect(placeholders).toHaveLength(6);
    await expect(placeholders[0]).toHaveAccessibleName('Loading');
    await expect(canvas.getByRole('row', { name: /^Commando/ })).not.toHaveAttribute('aria-busy');
    await waitFor(() => expect(args.onrange).toHaveBeenLastCalledWith(0, 8));
  }}
>
  {#snippet template(args)}
    {@render harness('loading', args, loading)}
  {/snippet}
</Story>

<Story
  name="Rows arriving"
  play={async ({ canvas, canvasElement, args }) => {
    canvas.getAllByRole('row')[1].focus();
    await userEvent.keyboard('{End}');
    const last = () =>
      canvasElement.querySelector<HTMLElement>('[role="row"][aria-rowindex="61"]')!;
    await waitFor(() => expect(last()).toHaveFocus());
    await expect(last()).toHaveAttribute('aria-busy', 'true');
    await waitFor(() => expect(last()).not.toHaveAttribute('aria-busy'));
    await expect(last()).toHaveAccessibleName(/File 60\b/);
    await expect(last()).toHaveFocus();
    await waitFor(() => expect(args.onselect).toHaveBeenLastCalledWith('file-60'));
    await expect(last()).toHaveAttribute('aria-selected', 'true');
  }}
>
  {#snippet template(args)}
    {@render harness('arriving', args, arriving, (start, end) => {
      args.onrange?.(start, end);
      fetchPages(start, end);
    })}
  {/snippet}
</Story>

<Story
  name="Tab order"
  play={async ({ canvas, canvasElement }) => {
    for (const name of ['Title', 'Artist', 'Year']) {
      await userEvent.tab();
      await expect(canvas.getByRole('button', { name })).toHaveFocus();
    }
    await userEvent.tab();
    await expect(canvas.getAllByRole('row')[1]).toHaveFocus();
    await expect(canvasElement.querySelectorAll('[role="row"][tabindex="0"]')).toHaveLength(1);
  }}
>
  {#snippet template(args)}
    {@render harness('tabbing', args, listOf(tuneRows(TUNES, open.tabbing)))}
  {/snippet}
</Story>

<Story
  name="Up and Down"
  play={async ({ canvas, args }) => {
    canvas.getAllByRole('row')[1].focus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(canvas.getByRole('row', { name: /^Monty/ })).toHaveFocus());
    await expect(canvas.getByRole('row', { name: /^Monty/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(args.onselect).toHaveBeenLastCalledWith('monty');
    await userEvent.keyboard('{ArrowUp}');
    await waitFor(() => expect(canvas.getByRole('row', { name: /^Commando/ })).toHaveFocus());
    await expect(canvas.getByRole('row', { name: /^Monty/ })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    await userEvent.keyboard('{ArrowUp}');
    await expect(canvas.getByRole('row', { name: /^Commando/ })).toHaveFocus();
  }}
>
  {#snippet template(args)}
    {@render harness('arrows', args, listOf(tuneRows(TUNES, open.arrows)))}
  {/snippet}
</Story>

<Story
  name="Home and End"
  play={async ({ canvas }) => {
    canvas.getByRole('row', { name: /^Wizball/ }).focus();
    await userEvent.keyboard('{End}');
    await waitFor(() => expect(canvas.getByRole('row', { name: /^The Last Ninja/ })).toHaveFocus());
    await userEvent.keyboard('{Home}');
    await waitFor(() => expect(canvas.getByRole('row', { name: /^Commando/ })).toHaveFocus());
  }}
>
  {#snippet template(args)}
    {@render harness('edges', args, listOf(tuneRows(TUNES, open.edges)))}
  {/snippet}
</Story>

<Story
  name="Page Up and Page Down"
  play={async ({ canvas, canvasElement, args }) => {
    canvas.getAllByRole('row')[1].focus();
    await userEvent.keyboard('{PageDown}');
    await waitFor(() => expect(focusedRowIndex(canvasElement)).toBeGreaterThan(6));
    const page = focusedRowIndex(canvasElement) - 2;
    await expect(args.onselect).toHaveBeenLastCalledWith(`file-${page + 1}`);
    await userEvent.keyboard('{PageDown}');
    await waitFor(() => expect(focusedRowIndex(canvasElement)).toBe(2 + 2 * page));
    await userEvent.keyboard('{PageUp}');
    await waitFor(() => expect(focusedRowIndex(canvasElement)).toBe(2 + page));
    await userEvent.keyboard('{PageUp}');
    await waitFor(() => expect(focusedRowIndex(canvasElement)).toBe(2));
  }}
>
  {#snippet template(args)}
    {@render harness('pages', args, filesOf(200))}
  {/snippet}
</Story>

<Story
  name="Right and Left"
  play={async ({ canvas, args }) => {
    const parent = () => canvas.getByRole('row', { name: /^Commando/ });
    canvas.getByRole('row', { name: /^Commando/ }).focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect(args.onexpand).toHaveBeenLastCalledWith('commando', true);
    await waitFor(() => expect(parent()).toHaveAttribute('aria-expanded', 'true'));
    await expect(parent()).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(() => expect(canvas.getByRole('row', { name: /Part 1/ })).toHaveFocus());
    await userEvent.keyboard('{ArrowLeft}');
    await waitFor(() => expect(parent()).toHaveFocus());
    await userEvent.keyboard('{ArrowLeft}');
    await expect(args.onexpand).toHaveBeenLastCalledWith('commando', false);
    await waitFor(() => expect(parent()).toHaveAttribute('aria-expanded', 'false'));
  }}
>
  {#snippet template(args)}
    {@render harness('branches', args, listOf(tuneRows(TUNES, open.branches)))}
  {/snippet}
</Story>

<Story
  name="Beside another pane"
  args={{ onleave: fn() }}
  play={async ({ canvas, args }) => {
    const parent = () => canvas.getByRole('row', { name: /^Commando/ });
    parent().focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(parent()).toHaveAttribute('aria-expanded', 'true'));
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(() => expect(canvas.getByRole('row', { name: /Part 1/ })).toHaveFocus());
    await userEvent.keyboard('{ArrowLeft}');
    await expect(args.onleave).toHaveBeenCalledTimes(1);
    await expect(parent()).toHaveAttribute('aria-expanded', 'true');
    parent().focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(parent()).toHaveAttribute('aria-expanded', 'false'));
  }}
>
  {#snippet template(args)}
    {@render harness('pane', args, listOf(tuneRows(TUNES, open.pane)))}
  {/snippet}
</Story>

<Story
  name="Enter and Space"
  play={async ({ canvas, args }) => {
    canvas.getByRole('row', { name: /^Wizball/ }).focus();
    await userEvent.keyboard('{Enter}');
    await expect(canvas.getByRole('row', { name: /^Wizball/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(args.onselect).toHaveBeenLastCalledWith('wizball');
    canvas.getByRole('row', { name: /^Monty/ }).focus();
    await userEvent.keyboard(' ');
    await expect(canvas.getByRole('row', { name: /^Monty/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(canvas.getByRole('row', { name: /^Wizball/ })).toHaveAttribute(
      'aria-selected',
      'false',
    );
  }}
>
  {#snippet template(args)}
    {@render harness('activate', args, listOf(tuneRows(TUNES, open.activate)))}
  {/snippet}
</Story>

<Story
  name="Sixty thousand rows"
  play={async ({ canvas }) => {
    const rendered = () => canvas.getAllByRole('row').length;
    await expect(canvas.getByRole('treegrid', { name: 'Tunes' })).toHaveAttribute(
      'aria-rowcount',
      '60001',
    );
    await expect(rendered()).toBeGreaterThan(5);
    await expect(rendered()).toBeLessThan(60);
    canvas.getAllByRole('row')[1].focus();
    await userEvent.keyboard('{End}');
    const last = () => canvas.getByRole('row', { name: /File 60000\b/ });
    await waitFor(() => expect(last()).toHaveFocus());
    await expect(last()).toHaveAttribute('aria-rowindex', '60001');
    await expect(rendered()).toBeLessThan(60);
    await userEvent.keyboard('{Home}');
    await waitFor(() => expect(canvas.getByRole('row', { name: /File 1\b/ })).toHaveFocus());
  }}
>
  {#snippet template(args)}
    {@render harness('large', args, filesOf(60_000))}
  {/snippet}
</Story>

<Story
  name="Focused row scrolled far away"
  play={async ({ canvas, canvasElement }) => {
    const grid = canvas.getByRole('treegrid', { name: 'Tunes' });
    canvas.getAllByRole('row')[1].focus();
    grid.scrollTop = 900_000;
    await waitFor(() => expect(canvas.queryByRole('row', { name: /File 1\b/ })).toBeNull());
    await expect(canvas.getAllByRole('row').length).toBeLessThan(60);
    await expect(canvasElement.querySelectorAll('[role="row"][tabindex="0"]')).toHaveLength(1);
    grid.scrollTop = 0;
    await waitFor(() => expect(canvas.getByRole('row', { name: /File 1\b/ })).toBeVisible());
    await waitFor(() => expect(canvas.getByRole('row', { name: /File 1\b/ })).toHaveFocus());
  }}
>
  {#snippet template(args)}
    {@render harness('scrolled', args, filesOf(60_000))}
  {/snippet}
</Story>

<Story
  name="Arrow keys after the focused row scrolled away"
  play={async ({ canvas, args }) => {
    const grid = canvas.getByRole('treegrid', { name: 'Tunes' });
    await userEvent.click(canvas.getByRole('row', { name: /^File 3\b/ }));
    grid.scrollTop = 900_000;
    await waitFor(() => expect(canvas.queryByRole('row', { name: /^File 3\b/ })).toBeNull());
    await waitFor(() => expect(grid).toHaveFocus());
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(canvas.getByRole('row', { name: /^File 4\b/ })).toHaveFocus());
    await expect(args.onselect).toHaveBeenLastCalledWith('file-4');
  }}
>
  {#snippet template(args)}
    {@render harness('recycled', args, filesOf(60_000))}
  {/snippet}
</Story>

<Story
  name="Rows arriving above the focused row"
  play={async ({ canvas, args }) => {
    const grid = canvas.getByRole('treegrid', { name: 'Tunes' });
    grid.scrollTop = 200;
    const row = () => canvas.getByRole('row', { name: /^File 12\b/ });
    await userEvent.click(await canvas.findByRole('row', { name: /^File 12\b/ }));
    const scrolledTo = grid.scrollTop;
    // A native click, so focus stays on the row.
    canvas.getByRole('button', { name: 'Add rows above' }).click();
    await waitFor(() => expect(row()).toHaveAttribute('aria-rowindex', '16'));
    await waitFor(() => expect(row()).toHaveFocus());
    await expect(grid.scrollTop).toBe(scrolledTo);
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(canvas.getByRole('row', { name: /^File 13\b/ })).toHaveFocus());
    await expect(args.onselect).toHaveBeenLastCalledWith('file-13');
  }}
>
  {#snippet template(args)}
    <Button size="sm" variant="outline" onclick={() => (added = 3)}>Add rows above</Button>
    {@render harness('above', args, filesBelow(added))}
  {/snippet}
</Story>

<Story
  name="Back to the top when its reset key changes"
  play={async ({ canvas }) => {
    const grid = canvas.getByRole('treegrid', { name: 'Tunes' });
    grid.scrollTop = 900_000;
    await waitFor(() => expect(canvas.queryByRole('row', { name: /File 1\b/ })).toBeNull());
    await userEvent.click(canvas.getByRole('button', { name: 'New set' }));
    await waitFor(() => expect(grid.scrollTop).toBe(0));
    await waitFor(() => expect(canvas.getByRole('row', { name: /File 1\b/ })).toBeVisible());
  }}
>
  {#snippet template(args)}
    <Button size="sm" variant="outline" onclick={() => (resetKey = 'second')}>New set</Button>
    {@render harness('reset', args, filesOf(60_000), args.onrange, resetKey)}
  {/snippet}
</Story>

<Story
  name="A key on an empty grid selects nothing later"
  play={async ({ canvas, args }) => {
    canvas.getByRole('treegrid', { name: 'Tunes' }).focus();
    await userEvent.keyboard('{ArrowUp}{Home}{PageUp}');
    // A native click, so focus stays on the grid.
    canvas.getByRole('button', { name: 'Bring the rows' }).click();
    await waitFor(() => expect(canvas.getByRole('row', { name: /^File 1\b/ })).toBeVisible());
    await expect(args.onselect).not.toHaveBeenCalled();
  }}
>
  {#snippet template(args)}
    <Button size="sm" variant="outline" onclick={() => (filled = true)}>Bring the rows</Button>
    {@render harness('empty', args, filesOf(filled ? 20 : 0))}
  {/snippet}
</Story>

<Story
  name="A new set forgets the focused row"
  play={async ({ canvas, canvasElement, args }) => {
    canvas.getAllByRole('row')[1].focus();
    await userEvent.keyboard('{End}');
    await waitFor(() => expect(focusedRowIndex(canvasElement)).toBe(61));
    // A native click, so focus stays on the unloaded row.
    canvas.getByRole('button', { name: 'Replace rows' }).click();
    await waitFor(() => expect(canvas.getByRole('row', { name: /^File 1\b/ })).toBeVisible());
    await expect(args.onselect).not.toHaveBeenCalled();
    await expect(canvas.getByRole('treegrid', { name: 'Tunes' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(canvas.getByRole('row', { name: /^File 1\b/ })).toHaveFocus());
    await expect(args.onselect).toHaveBeenLastCalledWith('file-1');
  }}
>
  {#snippet template(args)}
    <Button size="sm" variant="outline" onclick={() => (replaced = true)}>Replace rows</Button>
    {@render harness(
      'owed',
      args,
      { rowCount: 60, rowAt: (index) => (replaced || index < 20 ? fileRow(index) : null) },
      args.onrange,
      replaced ? 'second' : 'first',
    )}
  {/snippet}
</Story>

{#snippet enterable(key: Key, args: HarnessArgs, source: Source)}
  <Button onclick={() => entering?.enter()}>Enter the grid</Button>
  <div class="stage">
    <TreeGrid
      bind:this={entering}
      label={args.label}
      columns={COLUMNS}
      rowCount={source.rowCount}
      rowAt={source.rowAt}
      bind:selected={chosen[key]}
      onselect={args.onselect}
    />
  </div>
{/snippet}

<Story
  name="Entered from outside"
  play={async ({ canvas, args }) => {
    const grid = canvas.getByRole('treegrid', { name: 'Tunes' });
    grid.scrollTop = 2_000;
    await waitFor(() => expect(canvas.queryByRole('row', { name: /^File 1\b/ })).toBeNull());
    await userEvent.click(canvas.getByRole('button', { name: 'Enter the grid' }));
    await waitFor(() => expect(canvas.getByRole('row', { name: /^File 1\b/ })).toHaveFocus());
    await expect(grid.scrollTop).toBe(0);
    await expect(canvas.getByRole('row', { name: /^File 1\b/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(args.onselect).toHaveBeenLastCalledWith('file-1');
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(canvas.getByRole('row', { name: /^File 2\b/ })).toHaveFocus());
  }}
>
  {#snippet template(args)}
    {@render enterable('entered', args, filesOf(200))}
  {/snippet}
</Story>

<Story
  name="Entered when empty"
  play={async ({ canvas, args }) => {
    const button = canvas.getByRole('button', { name: 'Enter the grid' });
    await userEvent.click(button);
    await expect(button).toHaveFocus();
    await expect(args.onselect).not.toHaveBeenCalled();
  }}
>
  {#snippet template(args)}
    {@render enterable('enteredEmpty', args, filesOf(0))}
  {/snippet}
</Story>

<Story
  name="A row picked up"
  args={{ onrowpress: fn() }}
  play={async ({ canvas, args }) => {
    const row = canvas.getByRole('row', { name: /^Commando/ });
    await userEvent.pointer({ keys: '[MouseLeft]', target: within(row).getByText('Commando') });
    await expect(args.onrowpress).toHaveBeenLastCalledWith('commando', expect.anything());
    await userEvent.pointer({ keys: '[MouseRight]', target: row });
    await userEvent.click(row.querySelector('[data-chevron]')!);
    await expect(args.onrowpress).toHaveBeenCalledTimes(1);
    await expect(args.onexpand).toHaveBeenLastCalledWith('commando', true);
  }}
>
  {#snippet template(args)}
    {@render harness('pickedUp', args, listOf(grabbable(tuneRows(TUNES, open.pickedUp))))}
  {/snippet}
</Story>

<Story
  name="A row that cannot be"
  args={{ onrowpress: fn() }}
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('row', { name: /^Monty/ }));
    await expect(args.onselect).toHaveBeenLastCalledWith('monty');
    await expect(args.onrowpress).not.toHaveBeenCalled();
  }}
>
  {#snippet template(args)}
    {@render harness('fixed', args, listOf(tuneRows(TUNES, open.fixed)))}
  {/snippet}
</Story>

<Story
  name="Enter activates"
  args={{ onactivate: fn(), onleave: fn() }}
  play={async ({ canvas, args }) => {
    const row = canvas.getByRole('row', { name: /^Commando/ });
    row.focus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onactivate).toHaveBeenLastCalledWith('commando');
    await expect(args.onselect).not.toHaveBeenCalled();
    await expect(args.onexpand).not.toHaveBeenCalled();
    // Space goes on as before.
    await userEvent.keyboard(' ');
    await expect(args.onselect).toHaveBeenLastCalledWith('commando');
    await expect(args.onexpand).toHaveBeenLastCalledWith('commando', true);
    await expect(args.onactivate).toHaveBeenCalledTimes(1);
  }}
>
  {#snippet template(args)}
    {@render harness('enterActivates', args, listOf(tuneRows(TUNES, open.enterActivates)))}
  {/snippet}
</Story>

<Story
  name="Plus and minus"
  play={async ({ canvas, args }) => {
    const parent = () => canvas.getByRole('row', { name: /^Commando/ });
    const expanded = (value: string) =>
      waitFor(() => expect(parent()).toHaveAttribute('aria-expanded', value));
    parent().focus();
    await userEvent.keyboard('-');
    await expect(args.onexpand).not.toHaveBeenCalled();
    await userEvent.keyboard('+');
    await expanded('true');
    await userEvent.keyboard('-');
    await expanded('false');
    await userEvent.keyboard('=');
    await expanded('true');
    await userEvent.keyboard('+');
    await expect(args.onexpand).toHaveBeenCalledTimes(3);
    canvas.getByRole('row', { name: /^Monty/ }).focus();
    await userEvent.keyboard('+-=');
    await expect(args.onexpand).toHaveBeenCalledTimes(3);
  }}
>
  {#snippet template(args)}
    {@render harness('plusMinus', args, listOf(tuneRows(TUNES, open.plusMinus)))}
  {/snippet}
</Story>

<Story
  name="A key taken elsewhere"
  play={async ({ canvas, args }) => {
    canvas.getByRole('row', { name: /^Commando/ }).focus();
    await userEvent.keyboard('{Enter}+');
    await expect(args.onselect).not.toHaveBeenCalled();
    await expect(args.onexpand).not.toHaveBeenCalled();
    await userEvent.keyboard('=');
    await expect(args.onexpand).toHaveBeenLastCalledWith('commando', true);
  }}
>
  {#snippet template(args)}
    <div {@attach takeKeys}>
      {@render harness('takenKey', args, listOf(tuneRows(TUNES, open.takenKey)))}
    </div>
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
  }
</style>
