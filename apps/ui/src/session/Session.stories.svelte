<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, userEvent, waitFor, within } from 'storybook/test';
  import { clipFace } from '@live-sid/core/session';
  import {
    allTracks,
    clipAt,
    findDeck,
    findTrack,
    placedClips,
    removeTrack,
    type Arrangement,
    type Cursor,
  } from '@live-sid/core/set';
  import App from '../app/App.svelte';
  import { installKeyboard } from '../app/keyboard.js';
  import { fresh, long, mix, noDevice, type ScriptedSet } from './fixtures/blueprint.js';
  import { scriptedApp } from './fixtures/scripted-app.js';

  interface Loaded {
    app: () => ReturnType<typeof scriptedApp>;
  }

  /** Makes the app of a story, over one of the blueprint's sets. */
  function over(set: () => ScriptedSet) {
    return [
      async (): Promise<Loaded> => {
        const app = scriptedApp(set());
        // A function, which Storybook's reactive context hands on as it is.
        return { app: () => app };
      },
    ];
  }

  /** The real keys for as long as a story shows, and its app let go after. */
  function withKeys({ loaded }: { loaded: Record<string, unknown> }) {
    const { core } = (loaded as unknown as Loaded).app();
    const release = installKeyboard(core, undefined);
    return () => {
      release();
      core.dispose();
    };
  }

  /** The set with the cursor somewhere else. */
  function at(set: () => ScriptedSet, cursor: (a: Arrangement) => Cursor) {
    return () => {
      const made = set();
      return { ...made, cursor: cursor(made.set.arranged) };
    };
  }

  const slot = (track: number, row: number) => (a: Arrangement) =>
    ({ at: 'slot', track: allTracks(a)[track]!.id, row }) as const;

  function withoutTracks(): ScriptedSet {
    const made = fresh();
    const { arranged } = made.set;
    const [only] = arranged.decks[1]!.tracks;
    return { ...made, set: { ...made.set, arranged: removeTrack(arranged, only!.id) } };
  }

  /** The app of a story and what is looked for on its grid. */
  function stage(canvasElement: HTMLElement, loaded: Record<string, unknown>) {
    const { core, playback } = (loaded as unknown as Loaded).app();
    const canvas = within(canvasElement);
    const arranged = () => core.session.getSnapshot().set.arranged;
    const find = (selector: string) => {
      const found = canvasElement.querySelector<HTMLElement>(selector);
      if (found === null) throw new Error(`nothing matches ${selector}`);
      return found;
    };
    /** A track's id, by its place from the left over every deck. */
    const track = (place: number) => allTracks(arranged())[place]!.id;
    const deck = (place: number) => arranged().decks[place]!.id;
    return {
      core,
      playback,
      canvas,
      track,
      deck,
      arranged,
      grid: () => canvas.getByRole('grid', { name: 'Session' }),
      cell: (place: number, row: number) =>
        find(`[data-grid-row="${row}"] [data-grid-column="${track(place)}"]`),
      foot: (place: number) =>
        within(find(`[data-grid-place="foot"][data-grid-group="${deck(place)}"]`)),
      cursor: () => core.session.getSnapshot().selection.cursor,
      /** Waits until playback plays this many clips. */
      playing: (count: number) => waitFor(() => expect(playback.playing()).toHaveLength(count)),
      /** Gives the grid focus, as the key for Session View does. */
      async enter() {
        core.dispatch('go.session');
        await waitFor(() =>
          expect(canvas.getByRole('grid', { name: 'Session' })).toContainElement(
            document.activeElement as HTMLElement,
          ),
        );
      },
    };
  }

  /** Whether an element lies inside what the grid shows. */
  function inView(grid: HTMLElement, element: Element): boolean {
    const outer = grid.getBoundingClientRect();
    const inner = element.getBoundingClientRect();
    return inner.top >= outer.top && inner.bottom <= outer.bottom;
  }

  /** What progress paints without a render: bars, rings, times and laps. */
  const PAINTED =
    '.bar:has(> progress), [role="progressbar"], output[aria-label="Time"], output[aria-label="Lap"]';

  const elementOf = (node: Node) => (node instanceof Element ? node : node.parentElement);

  /** The place of the grid a node is in, as `cell <track> <row>`, `foot <deck>` and so on. */
  function placeName(node: Node): string {
    const place = elementOf(node)?.closest<HTMLElement>('[data-grid-place]');
    if (!place) return `outside any place: ${elementOf(node)?.className}`;
    const { gridPlace, gridColumn, gridGroup } = place.dataset;
    const row = place.closest<HTMLElement>('[data-grid-row]')?.dataset['gridRow'];
    return [gridPlace, gridColumn ?? gridGroup, row].filter((part) => part !== undefined).join(' ');
  }

  /** Everything that changes in the grid while `act` runs and what it sets off arrives. */
  async function mutations(
    grid: HTMLElement,
    act: () => unknown,
    ms = 200,
  ): Promise<readonly MutationRecord[]> {
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((more) => records.push(...more));
    observer.observe(grid, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    await act();
    await new Promise((resolve) => setTimeout(resolve, ms));
    records.push(...observer.takeRecords());
    observer.disconnect();
    return records;
  }

  /** The places `act` redraws, leaving out what progress paints. */
  async function redrawn(grid: HTMLElement, act: () => unknown): Promise<string[]> {
    const records = await mutations(grid, act);
    const places = records
      .filter(({ target }) => !elementOf(target)?.closest(PAINTED))
      .map(({ target }) => placeName(target));
    return [...new Set(places)].sort();
  }

  type Stage = ReturnType<typeof stage>;
  type User = ReturnType<typeof userEvent.setup>;
  type Point = { x: number; y: number };

  const box = (element: Element) => element.getBoundingClientRect();

  function centre(element: Element): Point {
    const { left, top, width, height } = box(element);
    return { x: left + width / 2, y: top + height / 2 };
  }

  const coords = ({ x, y }: Point) => ({ clientX: x, clientY: y });

  /** Presses on an element and moves, and keeps the button held. */
  async function pickUp(user: User, target: Element, to: Point) {
    await user.pointer([
      { keys: '[MouseLeft>]', target, coords: coords(centre(target)) },
      { target: document.body, coords: coords(to) },
    ]);
    return { release: () => user.pointer([{ keys: '[/MouseLeft]', target: document.body }]) };
  }

  /** What a drag draws: the ghost's layer, the slots marked and the line. */
  function marks(canvasElement: HTMLElement) {
    return {
      layer: () => canvasElement.querySelector<HTMLElement>('[popover][data-effect]'),
      targets: () => Array.from(canvasElement.querySelectorAll('[data-target]'), placeName),
      line: () => canvasElement.querySelector<HTMLElement>('[data-insertion]'),
    };
  }

  /** What `marks` calls a slot. */
  const slotName = ({ track }: Stage, place: number, row: number) => `cell ${track(place)} ${row}`;

  const nameAt = ({ arranged, track }: Stage, place: number, row: number) =>
    clipAt(arranged(), { track: track(place), row })?.name;

  /** The names of an open menu's items, its swatches aside. */
  const items = (menu: HTMLElement) =>
    within(menu)
      .queryAllByRole('menuitem')
      .map((item) => item.querySelector('span')?.textContent);

  const rightClick = (user: User, target: Element) =>
    user.pointer({ keys: '[MouseRight]', target, coords: coords(centre(target)) });

  const colorAt = ({ arranged, track }: Stage, place: number, row: number) =>
    clipAt(arranged(), { track: track(place), row })?.color;

  const undo = (user: User) => user.keyboard('{Control>}z{/Control}');

  /** The Library's table of a story, once it has its rows. */
  async function library({ canvas }: Stage) {
    const table = canvas.getByRole('treegrid', { name: 'Tunes' });
    const row = (title: string) =>
      within(table).getByRole('row', { name: new RegExp(`^${title}`) });
    await waitFor(() => expect(within(table).getAllByRole('row').length).toBeGreaterThan(1));
    const subtunes = () => table.querySelectorAll<HTMLElement>('[role="row"][aria-level="2"]');
    return { table, row, subtunes };
  }

  /** A track's header, its name field and the grip that resizes it. */
  function headers({ canvas, arranged, track }: Stage) {
    const header = (name: string) => canvas.getByRole('columnheader', { name });
    return {
      header,
      field: () => canvas.getByRole('textbox', { name: 'Track name' }),
      noField: () => expect(canvas.queryByRole('textbox', { name: 'Track name' })).toBeNull(),
      grip: (name: string) => canvas.getByRole('separator', { name: `Resize ${name}` }),
      name: (place: number) => findTrack(arranged(), track(place))!.track.name,
      widths: () => allTracks(arranged()).map(({ width }) => width),
      shown: (name: string) => Math.round(box(header(name)).width),
    };
  }

  /** Presses on a grip and drags it `by` pixels across, and keeps the button held. */
  async function dragGrip(user: User, grip: Element, by: number) {
    const from = centre(grip);
    const to = coords({ x: from.x + by, y: from.y });
    await user.pointer([
      { keys: '[MouseLeft>]', target: grip, coords: coords(from) },
      { target: grip, coords: to },
    ]);
    return {
      move: (more: number) =>
        user.pointer({ target: grip, coords: coords({ x: from.x + more, y: from.y }) }),
      release: () => user.pointer({ keys: '[/MouseLeft]', target: grip }),
    };
  }

  /** Selects Commando and Monty on the Run, one below the other in the first track. */
  async function selectTwo(user: User, { cell }: Stage) {
    await user.click(within(cell(0, 0)).getByText('Commando'));
    await user.keyboard('{Shift>}');
    await user.click(within(cell(0, 1)).getByText('Monty on the Run'));
    await user.keyboard('{/Shift}');
  }

  const { Story } = defineMeta({
    title: 'Session/Session view',
    parameters: {
      layout: 'fullscreen',
      viewport: {
        options: {
          blueprint: { name: 'Blueprint', styles: { width: '1920px', height: '1080px' } },
        },
      },
    },
    globals: { viewport: { value: 'blueprint' } },
    beforeEach: withKeys,
  });
</script>

{#snippet app(_args: unknown, context: { loaded: Record<string, unknown> })}
  {#key (context.loaded as unknown as Loaded).app}
    <App core={(context.loaded as unknown as Loaded).app().core} bridge={undefined} />
  {/key}
{/snippet}

<Story
  template={app}
  name="Fresh"
  loaders={over(fresh)}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, cell } = stage(canvasElement, loaded);
    for (const name of ['Deck 1', 'Deck 2', 'Track 1', 'Track 2']) {
      await expect(canvas.getByRole('columnheader', { name })).toBeVisible();
    }
    await expect(cell(0, 0)).toHaveAccessibleName('Track 1, row 1');
    await expect(cell(0, 0)).toHaveAttribute('aria-selected', 'true');
    await expect(canvas.getByRole('button', { name: 'Stop all' })).toBeDisabled();
  }}
/>

<Story
  template={app}
  name="Mix"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, cell, foot, playing } = stage(canvasElement, loaded);
    await playing(2);
    await canvas.findByRole('button', { name: 'Launch row 2, waiting' });
    await expect(within(cell(0, 0)).getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect(within(cell(3, 1)).getByRole('button', { name: 'Cancel launch' })).toBeVisible();
    await expect(cell(3, 1)).toHaveAttribute('aria-selected', 'true');
    await expect(foot(1).getByRole('img', { name: 'Waiting' })).toBeVisible();
    await expect(foot(1).getByText('R-Type')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Stop all' })).toBeEnabled();
  }}
/>

<Story
  template={app}
  name="Long"
  loaders={over(long)}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, cell, grid, playing } = stage(canvasElement, loaded);
    await playing(3);
    for (const name of ['Deck 1', 'Deck 2', 'Deck 3', 'Half time', 'Jeroen Tel']) {
      await expect(canvas.getByRole('columnheader', { name })).toBeInTheDocument();
    }
    // The set opens on the selected row, far from the top.
    await waitFor(() => expect(inView(grid(), cell(3, 24))).toBe(true));
    await expect(cell(3, 24)).toHaveAttribute('aria-selected', 'true');
  }}
/>

<Story
  template={app}
  name="No device"
  loaders={over(noDevice)}
  play={async ({ canvasElement, loaded }) => {
    const { cell, foot, playing } = stage(canvasElement, loaded);
    await playing(1);
    await expect(foot(1).getByRole('combobox', { name: 'Device' })).toHaveDisplayValue('No device');
    await expect(foot(2).getByRole('combobox', { name: 'Device' })).toHaveDisplayValue('SX-64');
    for (const place of [1, 2]) {
      await expect(within(cell(place, 0)).getByRole('button', { name: 'Launch' })).toBeDisabled();
    }
  }}
/>

<Story
  template={app}
  name="An empty slot"
  loaders={over(at(fresh, () => ({ at: 'add-deck' })))}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, cell } = stage(canvasElement, loaded);
    await expect(cell(0, 0)).toHaveAccessibleName('Track 1, row 1');
    await expect(canvas.queryAllByRole('gridcell', { selected: true })).toHaveLength(0);
  }}
/>

<Story
  template={app}
  name="An empty slot selected"
  loaders={over(at(fresh, slot(1, 1)))}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, cell } = stage(canvasElement, loaded);
    await expect(canvas.getByRole('gridcell', { selected: true })).toBe(cell(1, 1));
  }}
/>

<Story
  template={app}
  name="A clip selected"
  loaders={over(at(mix, slot(0, 1)))}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, cell, playing } = stage(canvasElement, loaded);
    await playing(2);
    await expect(canvas.getByRole('gridcell', { selected: true })).toBe(cell(0, 1));
    await expect(cell(0, 1)).toHaveTextContent('Monty on the Run');
  }}
/>

<Story
  template={app}
  name="A deck header selected"
  loaders={over(at(mix, (a) => ({ at: 'deck', deck: a.decks[1]!.id })))}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, playing, enter } = stage(canvasElement, loaded);
    await playing(2);
    await enter();
    const header = canvas.getByRole('columnheader', { name: 'Deck 2' });
    await expect(header).toHaveFocus();
    await expect(header).toHaveAttribute('data-active');
    await expect(canvas.queryAllByRole('gridcell', { selected: true })).toHaveLength(0);
  }}
/>

<Story
  template={app}
  name="A deck with no tracks"
  loaders={over(withoutTracks)}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, foot } = stage(canvasElement, loaded);
    await expect(canvas.getByRole('columnheader', { name: 'Deck 2' })).toBeVisible();
    await expect(canvas.queryByRole('columnheader', { name: 'Track 2' })).toBeNull();
    await expect(foot(1).getByRole('combobox', { name: 'Device' })).toHaveDisplayValue('C64C');
  }}
/>

<Story
  template={app}
  name="Redraws only what changed"
  loaders={over(long)}
  play={async ({ canvasElement, loaded }) => {
    const { core, playback, canvas, cell, grid, track, deck, arranged, playing, enter } = stage(
      canvasElement,
      loaded,
    );
    const { session } = core;
    await playing(3);
    await enter();
    await waitFor(() => expect(cell(3, 24)).toHaveFocus());

    // The tracks by their places from the left: deck 2 holds the fourth to the sixth.
    const [galway, openers] = [3, 4];
    const filled = (place: number, rows: readonly number[]) =>
      rows.find((row) => clipAt(arranged(), { track: track(place), row }) !== null)!;
    const place = (...parts: readonly (string | number)[]) => parts.join(' ');
    const slotOf = (column: number, row: number) => place('cell', track(column), row);

    await expect(await redrawn(grid(), () => userEvent.click(cell(openers, 17)))).toEqual(
      [slotOf(galway, 24), slotOf(openers, 17)].sort(),
    );

    const next = filled(openers, [22, 21, 20, 19, 18]);
    const launched = [
      slotOf(openers, next),
      // Green Beret, which the launch would end.
      slotOf(galway, 23),
      place('row', next),
      place('foot', deck(1)),
    ].sort();
    await expect(
      await redrawn(grid(), () => session.use(`slot/${track(openers)}/${next}/play`)),
    ).toEqual(launched);
    await expect(await redrawn(grid(), () => playback.reachLine())).toEqual(launched);

    const idle = filled(galway, [21, 20, 19, 18, 17]);
    session.select({ track: track(galway), row: idle });
    await waitFor(() => expect(cell(galway, idle)).toHaveAttribute('aria-selected', 'true'));
    await expect(await redrawn(grid(), () => session.color(3))).toEqual([slotOf(galway, idle)]);

    await expect(await redrawn(grid(), () => session.use(`deck/${deck(0)}/mute`))).toEqual([
      place('foot', deck(0)),
    ]);

    const { engine } = session.getSnapshot();
    const faster = engine.decks.map((heard) => ({ ...heard, bpm: 151 }));
    await expect(await redrawn(grid(), () => playback.say({ bpm: 151, decks: faster }))).toEqual(
      [0, 1, 2].map((d) => place('foot', deck(d))).sort(),
    );

    // A row with a clip in the folded Jeroen Tel, the third track.
    const pointed = filled(2, [20, 19, 18, 21, 22]);
    const lit = allTracks(arranged()).flatMap(({ id, folded, clips }) => {
      if (!clips[pointed]) return [];
      return [folded ? place('column', id) : place('cell', id, pointed)];
    });
    const launch = canvas.getByRole('button', { name: new RegExp(`^Launch row ${pointed + 1}$`) });
    await expect(await redrawn(grid(), () => userEvent.hover(launch))).toEqual(lit.sort());
    // Nothing stays dimmed for the check that follows the story.
    await userEvent.unhover(launch);

    const painted = await mutations(grid(), () => undefined, 2000);
    await expect(painted.length).toBeGreaterThan(0);
    await expect(painted.filter(({ target }) => !elementOf(target)?.closest(PAINTED))).toHaveLength(
      0,
    );
  }}
/>

<Story
  template={app}
  name="Arrows to a deck's controls and back"
  loaders={over(at(mix, slot(0, 0)))}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, cell, foot, playing, enter } = stage(canvasElement, loaded);
    await playing(2);
    await enter();
    const header = (name: string) => () => canvas.getByRole('columnheader', { name });
    const button = (name: string) => () => foot(0).getByRole('button', { name });
    const list = () => foot(0).getByRole('combobox', { name: 'Device' });
    const first = () => cell(0, 0);
    await expect(first()).toHaveFocus();
    const walk = [
      ['{ArrowUp}', header('Track 1')],
      ['{ArrowUp}', header('Deck 1')],
      ['{ArrowUp}', list],
      ['{ArrowUp}', button('Half time')],
      ['{ArrowUp}', button('Mute')],
      ['{ArrowUp}', button('Back to start')],
      ['{ArrowDown}', button('Mute')],
      ['{ArrowDown}', button('Half time')],
      ['{ArrowDown}', list],
      ['{ArrowDown}', header('Deck 1')],
      ['{ArrowDown}', header('Track 1')],
      ['{ArrowDown}', first],
    ] as const;
    for (const [key, focused] of walk) {
      await userEvent.keyboard(key);
      await waitFor(() => expect(focused()).toHaveFocus());
    }
  }}
/>

<Story
  template={app}
  name="Shift, Enter and the device list"
  loaders={over(at(mix, slot(0, 0)))}
  play={async ({ canvasElement, loaded }) => {
    const { core, canvas, cell, deck, foot, playing, enter } = stage(canvasElement, loaded);
    await playing(2);
    await enter();

    await userEvent.keyboard('{Shift>}{ArrowDown}{ArrowRight}{/Shift}');
    await waitFor(() =>
      expect(canvas.getAllByRole('gridcell', { selected: true })).toHaveLength(4),
    );

    await userEvent.keyboard('{ArrowLeft}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}');
    await waitFor(() => expect(cell(0, 6)).toHaveFocus());
    await userEvent.keyboard('{Enter}');
    await canvas.findByRole('button', { name: 'Launch row 7, waiting' });
    await expect(within(cell(0, 6)).getByRole('button', { name: 'Cancel launch' })).toBeVisible();

    // With focus on nothing, Enter on the device control asks the page for its list.
    core.session.goTo({ at: 'deck-control', deck: deck(0), control: 'device' });
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(foot(0).getByRole('combobox', { name: 'Device' })).toHaveFocus());
  }}
/>

<Story
  template={app}
  name="Space with a button or a dropdown focused"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const { foot, playing, cursor, deck } = stage(canvasElement, loaded);
    await playing(2);

    const mute = foot(0).getByRole('button', { name: 'Mute' });
    mute.focus();
    await userEvent.keyboard(' ');
    await playing(0);
    // The key went to the transport and not to the button.
    await expect(mute).toHaveAttribute('aria-pressed', 'false');
    await userEvent.keyboard(' ');
    await playing(2);

    const list = foot(0).getByRole('combobox', { name: 'Device' });
    list.focus();
    await waitFor(() =>
      expect(cursor()).toEqual({ at: 'deck-control', deck: deck(0), control: 'device' }),
    );
    await userEvent.keyboard(' ');
    await playing(0);
    await expect(list).toHaveFocus();
  }}
/>

<Story
  template={app}
  name="An arrow after scrolling far away"
  loaders={over(long)}
  play={async ({ canvasElement, loaded }) => {
    const { cell, grid, playing, enter } = stage(canvasElement, loaded);
    await playing(3);
    await enter();
    await waitFor(() => expect(cell(3, 24)).toHaveFocus());

    grid().scrollTop = 0;
    await waitFor(() => expect(inView(grid(), cell(3, 24))).toBe(false));
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(cell(3, 25)).toHaveFocus());
    await waitFor(() => expect(inView(grid(), cell(3, 25))).toBe(true));
  }}
/>

<Story
  template={app}
  name="By mouse"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, cell, foot, track, cursor, playing } = stage(canvasElement, loaded);
    const user = userEvent.setup();
    await playing(2);
    const selected = () => canvas.queryAllByRole('gridcell', { selected: true });

    await user.click(within(cell(0, 1)).getByRole('button', { name: 'Launch' }));
    await within(cell(0, 1)).findByRole('button', { name: 'Cancel launch' });
    await expect(selected()).toEqual([cell(0, 1)]);
    await expect(cell(0, 1)).toHaveFocus();

    await user.keyboard('{Control>}');
    await user.click(cell(1, 0));
    await user.keyboard('{/Control}');
    await waitFor(() => expect(selected()).toHaveLength(2));

    const header = () => canvas.getByRole('columnheader', { name: 'Track 1' });
    await user.click(header());
    await waitFor(() => expect(header()).toHaveFocus());
    await expect(selected()).toHaveLength(0);

    await user.click(within(header()).getByRole('button', { name: 'Fold' }));
    await waitFor(() =>
      expect(within(header()).queryByRole('button', { name: 'Fold' })).toBeNull(),
    );
    // The strip goes by the fold control's name.
    await user.click(header().querySelector(`[data-control="track/${track(0)}/fold"]`)!);
    await waitFor(() =>
      expect(within(header()).getByRole('button', { name: 'Fold' })).toBeVisible(),
    );
    await expect(cursor()).toEqual({ at: 'track', track: track(0) });

    await user.selectOptions(foot(1).getByRole('combobox', { name: 'Device' }), 'No device');
    await playing(1);
    await expect(cursor()).toMatchObject({ at: 'deck-control', control: 'device' });

    await user.click(canvas.getByRole('button', { name: 'Stop all' }));
    await playing(0);
    await user.click(canvas.getByRole('button', { name: 'Add deck' }));
    await canvas.findByRole('columnheader', { name: 'Deck 3' });
  }}
/>

<Story
  template={app}
  name="To the Library and back"
  loaders={over(at(mix, slot(0, 2)))}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, cell, playing, enter } = stage(canvasElement, loaded);
    await playing(2);
    const table = canvas.getByRole('treegrid', { name: 'Tunes' });
    const row = (title: string) => within(table).getByRole('row', { name: new RegExp(title) });
    await waitFor(() => expect(row('Ace II')).toBeVisible());
    await enter();

    await userEvent.keyboard('{Alt>}5{/Alt}');
    await waitFor(() => expect(row('Ace II')).toHaveFocus());
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(row('Arkanoid')).toHaveFocus());
    await userEvent.keyboard('+');
    await waitFor(() => expect(row('Arkanoid')).toHaveAttribute('aria-expanded', 'true'));
    await userEvent.keyboard('-');
    await waitFor(() => expect(row('Arkanoid')).toHaveAttribute('aria-expanded', 'false'));

    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(cell(0, 2)).toHaveTextContent('Arkanoid'));

    within(table).getByRole('button', { name: 'Title' }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(row('Zoids')).toBeVisible());

    await userEvent.keyboard('{Alt>}1{/Alt}');
    await waitFor(() => expect(cell(0, 2)).toHaveFocus());
  }}
/>

<Story
  template={app}
  name="A tune and a subtune dragged from the Library"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { cell, grid, playing } = shown;
    const { layer, targets } = marks(canvasElement);
    const user = userEvent.setup();
    await playing(2);
    const { row, subtunes } = await library(shown);

    const tune = await pickUp(user, row('Ace II'), centre(cell(1, 0)));
    await waitFor(() => expect(targets()).toEqual([slotName(shown, 1, 0)]));
    await expect(layer()).toHaveTextContent(/^Ace II$/);
    await expect(layer()).toHaveAttribute('data-effect', 'move');
    await tune.release();
    await waitFor(() => expect(nameAt(shown, 1, 0)).toBe('Ace II'));
    await expect(layer()).toBeNull();
    await expect(grid()).toContainElement(document.activeElement as HTMLElement);

    await user.click(row('Arkanoid').querySelector('[data-chevron]')!);
    await waitFor(() => expect(subtunes().length).toBeGreaterThan(1));
    const subtune = await pickUp(user, subtunes()[1]!, centre(cell(1, 1)));
    await waitFor(() => expect(targets()).toEqual([slotName(shown, 1, 1)]));
    await subtune.release();
    await waitFor(() => expect(nameAt(shown, 1, 1)).toBe('Arkanoid · 2'));
  }}
/>

<Story
  template={app}
  name="A tune its device cannot play"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { canvas, cell, arranged, playing } = shown;
    const { layer, targets } = marks(canvasElement);
    const user = userEvent.setup();
    await playing(2);
    const { table, row } = await library(shown);
    // It needs two SIDs, and every device here has one.
    await user.type(canvas.getByRole('searchbox', { name: 'Search the library' }), 'Reflections');
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(2));
    const before = arranged();

    const held = await pickUp(user, row('Reflections'), centre(cell(1, 0)));
    await waitFor(() => expect(layer()).toHaveAttribute('data-effect', 'refused'));
    await expect(targets()).toEqual([]);
    await held.release();

    await waitFor(() => expect(layer()).toBeNull());
    await expect(arranged()).toBe(before);
  }}
/>

<Story
  template={app}
  name="Enter fills the next free slot of a selected track"
  loaders={over(at(mix, (a) => ({ at: 'track', track: allTracks(a)[0]!.id })))}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { playing, enter } = shown;
    await playing(2);
    const { row } = await library(shown);
    await enter();
    await userEvent.keyboard('{Alt>}5{/Alt}');
    await waitFor(() => expect(row('Ace II')).toHaveFocus());

    // Rows 1 and 2 are taken, the first of them by what the deck has loaded.
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(nameAt(shown, 0, 2)).toBe('Ace II'));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(nameAt(shown, 0, 3)).toBe('Ace II'));
    await expect(row('Ace II')).toHaveFocus();
  }}
/>

<Story
  template={app}
  name="Enter opens a folder in the tree"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { canvas, arranged, playing, enter } = shown;
    await playing(2);
    const { row } = await library(shown);
    await enter();
    const before = arranged();
    await userEvent.keyboard('{Alt>}5{/Alt}');
    await waitFor(() => expect(row('Ace II')).toHaveFocus());
    await userEvent.keyboard('{ArrowLeft}');
    const folder = () => canvas.getByRole('treeitem', { name: /^Music/ });
    await waitFor(() => expect(canvas.getByRole('treeitem', { name: /^All/ })).toHaveFocus());
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(folder()).toHaveFocus());

    await userEvent.keyboard('{Enter}');
    await canvas.findByRole('treeitem', { name: /^Games/ });
    await expect(folder()).toHaveAttribute('aria-expanded', 'true');
    await expect(arranged()).toBe(before);
  }}
/>

<Story
  template={app}
  name="Space on a tree node"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, playing } = stage(canvasElement, loaded);
    await playing(2);
    const folder = await canvas.findByRole('treeitem', { name: /^Music/ });
    folder.focus();

    await userEvent.keyboard(' ');
    await playing(0);
    await expect(folder).toHaveAttribute('aria-expanded', 'false');
    await expect(folder).toHaveAttribute('aria-selected', 'false');
  }}
/>

<Story
  template={app}
  name="The top bar's tempo and transport"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { core, playback, canvas, cell, foot, playing, enter } = shown;
    const bar = within(canvas.getByRole('toolbar', { name: 'Tempo and transport' }));
    const tempo = bar.getByRole('spinbutton', { name: 'Tempo' });
    const play = bar.getByRole('button', { name: 'Play' });
    await playing(2);
    const { row } = await library(shown);
    await waitFor(() => expect(play).toHaveAttribute('aria-pressed', 'true'));

    await enter();
    await userEvent.keyboard('{Alt>}0{/Alt}');
    await waitFor(() => expect(tempo).toHaveFocus());
    await userEvent.keyboard('{Alt>}5{/Alt}');
    await waitFor(() => expect(row('Ace II')).toHaveFocus());
    await userEvent.keyboard('{Alt>}1{/Alt}');
    await waitFor(() => expect(cell(3, 1)).toHaveFocus());
    await userEvent.keyboard('{Alt>}0{/Alt}');
    await waitFor(() => expect(tempo).toHaveFocus());

    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('151{Enter}');
    await waitFor(() => expect(core.session.getSnapshot().set.played.bpm).toBe(151));
    await expect(playback.received).toContainEqual({
      kind: 'engine',
      command: { kind: 'tempo', bpm: 151 },
    });
    // The scripted playback runs no clock: this is what playback reports of a deck that follows.
    const { decks } = core.session.getSnapshot().engine;
    playback.say({ decks: decks.map((deck, i) => (i === 1 ? { ...deck, bpm: 151 } : deck)) });
    await waitFor(() => expect(foot(1).getByText('151.0')).toBeVisible());

    await userEvent.click(bar.getByRole('button', { name: 'Stop' }));
    await playing(0);
    await waitFor(() => expect(play).toHaveAttribute('aria-pressed', 'false'));
    await userEvent.click(play);
    await playing(2);
    await waitFor(() => expect(play).toHaveAttribute('aria-pressed', 'true'));
  }}
/>

<Story
  template={app}
  name="Sync chosen in the settings"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const { core, canvas, playing } = stage(canvasElement, loaded);
    await playing(2);
    core.openSettings('playback');
    await canvas.findByRole('dialog', { name: 'Settings' });
    await expect(canvas.getByRole('radio', { name: 'Beat' })).toBeChecked();
    await userEvent.click(canvas.getByRole('radio', { name: 'Tempo' }));
    await waitFor(() => expect(core.getSnapshot().settings.playback.sync).toBe('tempo'));
  }}
/>

<Story
  template={app}
  name="A drag over an empty slot"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { cell, playing } = shown;
    const { layer, targets } = marks(canvasElement);
    await playing(2);

    const commando = within(cell(0, 0)).getByText('Commando');
    await pickUp(userEvent.setup(), commando, centre(cell(0, 2)));
    await waitFor(() => expect(targets()).toEqual([slotName(shown, 0, 2)]));
    await expect(layer()).toHaveAttribute('data-effect', 'move');
    await expect(layer()).toHaveTextContent(/^Commando$/);
  }}
/>

<Story
  template={app}
  name="A drag over a clip"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { cell, playing } = shown;
    const { targets } = marks(canvasElement);
    await playing(2);

    const commando = within(cell(0, 0)).getByText('Commando');
    await pickUp(userEvent.setup(), commando, centre(cell(2, 0)));
    await waitFor(() => expect(targets()).toEqual([slotName(shown, 2, 0)]));
    await expect(within(cell(2, 0)).getByRole('img', { name: 'About to stop' })).toBeVisible();
  }}
/>

<Story
  template={app}
  name="Two clips dropped on another deck"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { cell, grid, playback, playing } = shown;
    const { layer, targets } = marks(canvasElement);
    const user = userEvent.setup();
    await playing(2);
    await selectTwo(user, shown);

    const commando = within(cell(0, 0)).getByText('Commando');
    const held = await pickUp(user, commando, centre(cell(2, 0)));
    await waitFor(() => expect(targets()).toEqual([slotName(shown, 2, 0), slotName(shown, 2, 1)]));
    await expect(layer()).toHaveTextContent(/^Commando\s*\+1$/);
    await expect(within(cell(2, 0)).getByRole('img', { name: 'About to stop' })).toBeVisible();
    // Still playing: a drag only says what a drop would stop.
    await expect(playback.playing()).toHaveLength(2);

    await held.release();
    await waitFor(() => expect(layer()).toBeNull());
    await expect(targets()).toEqual([]);
    await expect(nameAt(shown, 2, 0)).toBe('Commando');
    await expect(nameAt(shown, 2, 1)).toBe('Monty on the Run');
    await expect(nameAt(shown, 0, 0)).toBeUndefined();
    await expect(nameAt(shown, 0, 1)).toBeUndefined();
    await playing(1);
    await expect(within(cell(2, 0)).getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect(grid()).toContainElement(document.activeElement as HTMLElement);
  }}
/>

<Story
  template={app}
  name="Ctrl leaves the originals"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { cell, playing } = shown;
    const { layer, targets } = marks(canvasElement);
    const user = userEvent.setup();
    await playing(2);
    await selectTwo(user, shown);

    await user.keyboard('{Control>}');
    const commando = within(cell(0, 0)).getByText('Commando');
    const held = await pickUp(user, commando, centre(cell(1, 0)));
    await waitFor(() => expect(targets()).toEqual([slotName(shown, 1, 0), slotName(shown, 1, 1)]));
    const effect = (name: string) =>
      waitFor(() => expect(layer()).toHaveAttribute('data-effect', name));
    await effect('copy');
    await user.keyboard('{/Control}');
    await effect('move');
    await user.keyboard('{Control>}');
    await effect('copy');
    await held.release();
    await user.keyboard('{/Control}');

    await waitFor(() => expect(layer()).toBeNull());
    for (const place of [0, 1]) {
      await expect(nameAt(shown, place, 0)).toBe('Commando');
      await expect(nameAt(shown, place, 1)).toBe('Monty on the Run');
    }
  }}
/>

<Story
  template={app}
  name="Ctrl pressed on a selected clip and released in place"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { canvas, cell, arranged, playing } = shown;
    const { layer } = marks(canvasElement);
    const user = userEvent.setup();
    const selected = () => canvas.queryAllByRole('gridcell', { selected: true });
    await playing(2);
    await selectTwo(user, shown);
    await waitFor(() => expect(selected()).toHaveLength(2));
    const before = arranged();

    await user.keyboard('{Control>}');
    await user.click(within(cell(0, 1)).getByText('Monty on the Run'));
    await waitFor(() => expect(selected()).toEqual([cell(0, 0)]));
    await user.keyboard('{/Control}');
    await expect(layer()).toBeNull();
    await expect(arranged()).toBe(before);
  }}
/>

<Story
  template={app}
  name="A group past the last track"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { cell, arranged, playing } = shown;
    const { layer, targets } = marks(canvasElement);
    const user = userEvent.setup();
    await playing(2);
    await user.click(within(cell(2, 0)).getByText('Cybernoid'));
    await user.keyboard('{Shift>}');
    await user.click(within(cell(3, 1)).getByText('R-Type'));
    await user.keyboard('{/Shift}');
    const before = arranged();

    const cybernoid = within(cell(2, 0)).getByText('Cybernoid');
    const held = await pickUp(user, cybernoid, centre(cell(4, 0)));
    await waitFor(() => expect(layer()).toHaveAttribute('data-effect', 'refused'));
    await expect(targets()).toEqual([]);
    await held.release();

    await waitFor(() => expect(layer()).toBeNull());
    await expect(arranged()).toBe(before);
  }}
/>

<Story
  template={app}
  name="A track into another deck"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, arranged, playing } = stage(canvasElement, loaded);
    const { layer, line } = marks(canvasElement);
    const header = (name: string) => canvas.getByRole('columnheader', { name });
    const names = () => arranged().decks.map((deck) => deck.tracks.map(({ name }) => name));
    await playing(2);

    // The near half of Track 4, which is before it.
    const fourth = header('Track 4');
    const to = { x: box(fourth).left + box(fourth).width / 4, y: centre(fourth).y };
    const handle = within(header('Track 1')).getByText('Track 1');
    const held = await pickUp(userEvent.setup(), handle, to);
    await waitFor(() => expect(line()).toHaveAttribute('data-insertion', 'column'));
    await expect(layer()).toHaveTextContent(/^Track 1$/);
    await held.release();

    await waitFor(() => expect(line()).toBeNull());
    await expect(names()).toEqual([['Track 2'], ['Track 3', 'Track 1', 'Track 4', 'Track 5']]);
  }}
/>

<Story
  template={app}
  name="A deck past another"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const { canvas, arranged, playing } = stage(canvasElement, loaded);
    const { layer, line } = marks(canvasElement);
    const header = (name: string) => canvas.getByRole('columnheader', { name });
    await playing(2);

    const second = header('Deck 2');
    const to = { x: box(second).right - 8, y: centre(second).y };
    const handle = within(header('Deck 1')).getByText('Deck 1');
    const held = await pickUp(userEvent.setup(), handle, to);
    await waitFor(() => expect(line()).toHaveAttribute('data-insertion', 'group'));
    await expect(layer()).toHaveTextContent(/^Deck 1$/);
    await held.release();

    await waitFor(() => expect(layer()).toBeNull());
    await expect(arranged().decks.map(({ number }) => number)).toEqual([2, 1]);
  }}
/>

<Story
  template={app}
  name="A drag held at an edge scrolls"
  loaders={over(long)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { cell, foot, grid, track, arranged, playing } = shown;
    const { layer } = marks(canvasElement);
    await playing(3);
    await waitFor(() => expect(inView(grid(), cell(3, 24))).toBe(true));

    // Green Beret, playing above the selected row, held just over the foot.
    const clip = clipAt(arranged(), { track: track(3), row: 23 })!;
    const source = within(cell(3, 23)).getByText(clip.name);
    const footTop = box(foot(1).getByRole('combobox').closest('[data-grid-place]')!).top;
    const rowHeight = box(cell(3, 23)).height;
    const from = grid().scrollTop;
    const edge = { x: centre(cell(3, 23)).x, y: footTop - 8 };
    const held = await pickUp(userEvent.setup(), source, edge);
    await waitFor(() => expect(grid().scrollTop).toBeGreaterThan(from + 8 * rowHeight), {
      timeout: 5000,
    });
    await held.release();

    await waitFor(() => expect(layer()).toBeNull());
    const [row] = Object.entries(findTrack(arranged(), track(3))!.track.clips).find(
      ([, there]) => there.id === clip.id,
    )!;
    await expect(Number(row)).toBeGreaterThan(30);
  }}
/>

<Story
  template={app}
  name="Escape, a lost window and undo each call a drag off"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { core, cell, arranged, playing } = shown;
    const { layer, targets } = marks(canvasElement);
    const { session } = core;
    const user = userEvent.setup();
    await playing(2);
    // Something for an undo to take back, were the key to reach it.
    session.color(3);
    const before = arranged();

    const ways = [
      () => user.keyboard('{Escape}'),
      () => window.dispatchEvent(new Event('blur')),
      () => user.keyboard('{Control>}z{/Control}'),
    ];
    for (const callOff of ways) {
      const commando = within(cell(0, 0)).getByText('Commando');
      const held = await pickUp(user, commando, centre(cell(2, 0)));
      await waitFor(() => expect(targets()).toEqual([slotName(shown, 2, 0)]));
      const { selection } = session.getSnapshot();

      await callOff();
      await waitFor(() => expect(layer()).toBeNull());
      await expect(targets()).toEqual([]);
      await held.release();
      await expect(arranged()).toBe(before);
      // The press did nothing else: Escape left the selection as it was.
      await expect(session.getSnapshot().selection).toBe(selection);
    }
  }}
/>

<Story
  template={app}
  name="A playing clip dragged"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { core, cell, arranged, track, playing } = shown;
    const { layer } = marks(canvasElement);
    const { session } = core;
    const user = userEvent.setup();
    await playing(2);

    const commando = clipAt(arranged(), { track: track(0), row: 0 })!;
    /** How it is shown loaded, each time the session says anything. */
    const seen: (string | null)[] = [];
    const off = session.subscribe(() => {
      const snapshot = session.getSnapshot();
      const at = placedClips(snapshot.set.arranged).get(commando.id)!;
      seen.push(clipFace(snapshot, findDeck(snapshot.set.arranged, at.deck)!, commando).loaded);
    });

    async function drag(from: Element, onto: Element) {
      const held = await pickUp(
        user,
        within(from as HTMLElement).getByText('Commando'),
        centre(onto),
      );
      await held.release();
      await waitFor(() => expect(layer()).toBeNull());
    }

    await drag(cell(0, 0), cell(1, 0));
    await waitFor(() =>
      expect(within(cell(1, 0)).getByRole('button', { name: 'Pause' })).toBeVisible(),
    );
    await expect(seen.length).toBeGreaterThan(0);
    await expect(seen.filter((loaded) => loaded !== 'playing')).toEqual([]);

    await drag(cell(1, 0), cell(2, 1));
    await waitFor(() =>
      expect(within(cell(2, 1)).getByRole('button', { name: 'Pause' })).toBeVisible(),
    );
    await playing(1);
    off();
  }}
/>

<Story
  template={app}
  name="The menu of each thing on the grid"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { canvas, cell, arranged, playing } = shown;
    const { header } = headers(shown);
    const user = userEvent.setup();
    await playing(2);

    /** Right-clicks, reads the menu and leaves it. */
    async function menuOn(target: Element, label: string, expected: readonly string[]) {
      await rightClick(user, target);
      const menu = await canvas.findByRole('menu', { name: label });
      await expect(items(menu)).toEqual(expected);
      return menu;
    }
    async function leave() {
      await user.keyboard('{Escape}');
      await waitFor(() => expect(canvas.queryByRole('menu')).toBeNull());
    }

    const clip = ['Cut', 'Copy', 'Paste', 'Duplicate', 'Delete'];
    const ofClip = await menuOn(cell(0, 0), 'Clip', clip);
    await expect(within(ofClip).getByRole('menuitem', { name: 'Paste' })).toBeDisabled();
    await expect(within(ofClip).getByRole('group', { name: 'Color' })).toBeVisible();
    await leave();
    await expect(cell(0, 0)).toHaveFocus();

    const empty = await menuOn(cell(0, 2), 'Clip', ['Paste']);
    await expect(within(empty).queryByRole('group', { name: 'Color' })).toBeNull();
    await leave();

    await menuOn(header('Track 1'), 'Track', ['Rename', 'Duplicate', 'Fold', 'Delete']);
    await leave();
    await expect(header('Track 1')).toHaveFocus();

    const ofDeck = await menuOn(header('Deck 1'), 'Deck', ['Add track', 'Delete']);
    await expect(within(ofDeck).queryByRole('group', { name: 'Color' })).toBeNull();
    const before = arranged();
    await user.click(within(ofDeck).getByRole('menuitem', { name: 'Add track' }));
    await waitFor(() => expect(arranged().decks[0]!.tracks).toHaveLength(3));
    await waitFor(() =>
      expect(shown.grid()).toContainElement(document.activeElement as HTMLElement),
    );
    await undo(user);
    await waitFor(() => expect(arranged()).toEqual(before));

    await rightClick(user, canvas.getByRole('button', { name: /^Launch row 1$/ }));
    await expect(canvas.queryByRole('menu')).toBeNull();
  }}
/>

<Story
  template={app}
  name="A color for a selection of three"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { canvas, cell, arranged, playing } = shown;
    const user = userEvent.setup();
    await playing(2);
    await user.click(within(cell(0, 0)).getByText('Commando'));
    await user.keyboard('{Shift>}');
    await user.click(within(cell(1, 3)).getByText('Wizball'));
    await user.keyboard('{/Shift}');
    const selected = () => canvas.queryAllByRole('gridcell', { selected: true });
    await waitFor(() => expect(selected()).toHaveLength(8));
    const before = arranged();

    await rightClick(user, cell(0, 1));
    const menu = await canvas.findByRole('menu', { name: 'Clip' });
    await expect(selected()).toHaveLength(8);
    await user.click(within(menu).getByRole('menuitemradio', { name: 'Blue 2' }));

    const colors = () => [colorAt(shown, 0, 0), colorAt(shown, 0, 1), colorAt(shown, 1, 3)];
    await waitFor(() => expect(colors()).toEqual([23, 23, 23]));
    await expect(colorAt(shown, 0, 6)).toBe(
      clipAt(before, { track: shown.track(0), row: 6 })!.color,
    );
    await undo(user);
    await waitFor(() => expect(arranged()).toEqual(before));
  }}
/>

<Story
  template={app}
  name="A menu from the keyboard"
  loaders={over(at(mix, slot(0, 0)))}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { canvas, cell, arranged, playing, enter } = shown;
    const user = userEvent.setup();
    await playing(2);
    await enter();
    const before = arranged();

    await user.keyboard('{Shift>}{F10}{/Shift}');
    const menu = await canvas.findByRole('menu', { name: 'Clip' });
    await expect(within(menu).getByRole('menuitem', { name: 'Cut' })).toHaveFocus();
    await expect(box(menu).top).toBeGreaterThanOrEqual(box(cell(0, 0)).bottom);
    // Down past the last item is the swatches, on the clip's own color.
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}');
    await expect(document.activeElement).toHaveAttribute('aria-checked', 'true');
    const color = colorAt(shown, 0, 0)!;
    await user.keyboard('{ArrowRight}{Enter}');
    await waitFor(() => expect(colorAt(shown, 0, 0)).toBe(color + 1));
    await waitFor(() => expect(cell(0, 0)).toHaveFocus());
    await undo(user);
    await waitFor(() => expect(arranged()).toEqual(before));

    await user.keyboard('{ContextMenu}');
    await canvas.findByRole('menu', { name: 'Clip' });
    // The set is replaced beneath the menu, which closes.
    shown.core.session.resizeTrack(shown.track(0), 300);
    await waitFor(() => expect(canvas.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(cell(0, 0)).toHaveFocus());
  }}
/>

<Story
  template={app}
  name="A track renamed in place"
  loaders={over(at(mix, slot(0, 0)))}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { canvas, cell, arranged, playback, playing, enter } = shown;
    const { header, field, noField, name } = headers(shown);
    const user = userEvent.setup();
    await playing(2);
    await enter();
    const before = arranged();
    const undone = async () => {
      await undo(user);
      await waitFor(() => expect(arranged()).toEqual(before));
    };

    // Ctrl+R on a slot names its track. Space and the grid's letters are only typed.
    await user.keyboard('{Control>}r{/Control}');
    await waitFor(() => expect(field()).toHaveFocus());
    await user.keyboard('{Control>}a{/Control}Up 0 u');
    await expect(field()).toHaveValue('Up 0 u');
    await rightClick(user, field());
    await expect(canvas.queryByRole('menu')).toBeNull();
    await expect(field()).toHaveFocus();
    await expect(playback.playing()).toHaveLength(2);
    await expect(arranged()).toBe(before);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(name(0)).toBe('Up 0 u'));
    await noField();
    await waitFor(() => expect(cell(0, 0)).toHaveFocus());
    await undone();

    await user.dblClick(within(header('Track 1')).getByText('Track 1'));
    await waitFor(() => expect(field()).toHaveFocus());
    await user.keyboard('{Control>}a{/Control}Bass');
    await user.click(within(cell(1, 3)).getByText('Wizball'));
    await waitFor(() => expect(name(0)).toBe('Bass'));
    await noField();
    await waitFor(() => expect(cell(1, 3)).toHaveFocus());
    await undone();

    await rightClick(user, header('Track 2'));
    await user.click(await canvas.findByRole('menuitem', { name: 'Rename' }));
    await waitFor(() => expect(field()).toHaveFocus());
    await user.keyboard('{Control>}a{/Control}Nothing{Escape}');
    await noField();
    await expect(name(1)).toBe('Track 2');
    await expect(arranged()).toBe(before);
    await waitFor(() => expect(header('Track 2')).toHaveFocus());

    // A folded track is unfolded to be named.
    await user.keyboard('u');
    await waitFor(() => expect(findTrack(arranged(), shown.track(1))!.track.folded).toBe(true));
    await user.keyboard('{Control>}r{/Control}');
    await waitFor(() => expect(field()).toHaveFocus());
    await user.keyboard('{Escape}');
    await noField();
    await waitFor(() => expect(header('Track 2')).toHaveFocus());

    // The undo of a shell's menu gives the name up too.
    await user.keyboard('{Control>}r{/Control}');
    await waitFor(() => expect(field()).toHaveFocus());
    shown.core.dispatch('edit.undo');
    await waitFor(noField);
    await waitFor(() => expect(header('Track 2')).toHaveFocus());
  }}
/>

<Story
  template={app}
  name="Tracks resized"
  loaders={over(mix)}
  play={async ({ canvasElement, loaded }) => {
    const shown = stage(canvasElement, loaded);
    const { arranged, playing } = shown;
    const { grip, widths, shown: width } = headers(shown);
    const user = userEvent.setup();
    await playing(2);
    const before = arranged();
    const undone = async () => {
      await undo(user);
      await waitFor(() => expect(arranged()).toEqual(before));
    };

    let held = await dragGrip(user, grip('Track 1'), 80);
    await waitFor(() => expect(width('Track 1')).toBe(300));
    await expect(arranged()).toBe(before);
    await held.release();
    await waitFor(() => expect(widths()).toEqual([300, 220, 220, 220, 220]));
    await undone();

    // Deck 1's two tracks go no narrower than their deck allows, and deck 2's three no narrower
    // than a track does.
    await user.keyboard('{Alt>}');
    held = await dragGrip(user, grip('Track 1'), -400);
    await waitFor(() => expect(width('Track 3')).toBe(120));
    await expect(arranged()).toBe(before);
    await held.release();
    await user.keyboard('{/Alt}');
    await waitFor(() => expect(widths()).toEqual([120, 120, 120, 120, 120]));
    await undone();

    held = await dragGrip(user, grip('Track 2'), 60);
    await held.release();
    await waitFor(() => expect(widths()[1]).toBe(280));
    const wide = arranged();
    await user.dblClick(grip('Track 2'));
    await waitFor(() => expect(widths()[1]).toBe(220));
    await undo(user);
    await waitFor(() => expect(arranged()).toEqual(wide));
    await undone();

    // Escape gives the drag up, and so does an undo, whose grip drags on unheard.
    for (const key of ['{Escape}', '{Control>}z{/Control}']) {
      held = await dragGrip(user, grip('Track 1'), 80);
      await waitFor(() => expect(width('Track 1')).toBe(300));
      await user.keyboard(key);
      await waitFor(() => expect(width('Track 1')).toBe(220));
      await held.move(120);
      await expect(width('Track 1')).toBe(220);
      await held.release();
      await expect(arranged()).toBe(before);
    }
    held = await dragGrip(user, grip('Track 1'), 40);
    await held.release();
    await waitFor(() => expect(widths()[0]).toBe(260));
  }}
/>
