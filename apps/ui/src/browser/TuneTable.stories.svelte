<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import {
    COLUMNS,
    STOPPED_PLAYER,
    type ColumnId,
    type Device,
    type FileRow,
    type SubtuneRow,
  } from '@live-sid/core';
  import type { TableEntry } from './collection-view.svelte.js';
  import TuneTable from './TuneTable.svelte';

  const DEFAULT_COLUMNS = Object.fromEntries(
    COLUMNS.map((id) => [id, id !== 'group' && id !== 'folder']),
  ) as Record<ColumnId, boolean>;

  const TEENSY: Device = {
    id: 'd1',
    output: 'USB MIDI',
    name: 'TeensyROM 1',
    type: 'teensyrom',
    clock: 'pal',
    chips: ['6581'],
    on: true,
  };

  function file(id: string, overrides: Partial<FileRow> = {}): FileRow {
    return {
      rowKey: id,
      sidHash: id,
      place: 1,
      fileName: `${id}.sid`,
      title: id,
      composer: 'Rob Hubbard',
      artist: '',
      year: '1985',
      group: 'Hewson',
      folder: 'HVSC/MUSICIANS/H/Hubbard_Rob',
      lengthMs: 201_000,
      bpm: 124.4,
      musicalKey: '8A',
      chipModel: '6581',
      clock: 'pal',
      subtunes: 1,
      startSubtune: 1,
      sids: 1,
      fm: false,
      readable: true,
      ...overrides,
    };
  }

  const COMMANDO = file('Commando', { year: '1985', lengthMs: 201_000 });
  const MONTY = file('Monty on the Run', { year: '1985', lengthMs: 242_000, bpm: 130 });
  const SONGS = file('Depeche Mode Songs', {
    composer: 'Various',
    artist: 'Depeche Mode',
    subtunes: 5,
    year: '1988',
    chipModel: 'any',
    clock: 'any',
  });
  const WIZBALL = file('Wizball', { composer: 'Martin Galway', year: '1987', lengthMs: 165_000 });

  const SUBTUNES: readonly SubtuneRow[] = [1, 2, 3, 4, 5].map((n) => ({
    subtune: n,
    title: `Song ${n}`,
    artist: 'Depeche Mode',
    lengthMs: 150_000 + n * 7_000,
    bpm: 100 + n,
    musicalKey: `${n}A`,
  }));

  function files(rows: readonly FileRow[]): readonly TableEntry[] {
    return rows.map((row) => ({ kind: 'file', id: row.rowKey, file: row, subtuneCount: 0 }));
  }

  function table(entries: readonly TableEntry[]) {
    return { rowCount: entries.length, rowAt: (index: number) => entries[index] ?? null };
  }

  const PLAIN = table(files([COMMANDO, MONTY, SONGS, WIZBALL]));

  const OPENED = table([
    { kind: 'file', id: COMMANDO.rowKey, file: COMMANDO, subtuneCount: 0 },
    { kind: 'file', id: SONGS.rowKey, file: SONGS, subtuneCount: SUBTUNES.length },
    ...SUBTUNES.map((subtune): TableEntry => ({
      kind: 'subtune',
      id: `${SONGS.rowKey}#${subtune.subtune}`,
      file: SONGS,
      subtune,
    })),
    { kind: 'file', id: WIZBALL.rowKey, file: WIZBALL, subtuneCount: 0 },
  ]);

  const FOUR_SIDS = file('Big Chip Tune', { sids: 4, title: 'Needs four' });
  const BROKEN = file('Broken', { readable: false, lengthMs: null, bpm: null, musicalKey: null });
  const DIMMED = table(files([COMMANDO, FOUR_SIDS, BROKEN]));

  const { Story } = defineMeta({
    title: 'Browser/TuneTable',
    component: TuneTable,
    args: {
      columns: DEFAULT_COLUMNS,
      ...PLAIN,
      sort: { column: 'title', direction: 'ascending' },
      selected: null,
      devices: [TEENSY],
      states: { d1: 'available' },
      player: STOPPED_PLAYER,
      resetKey: 'covers|title|ascending',
      onrange: fn(),
      onsort: fn(),
      onselect: fn(),
      onexpand: fn(),
      onrowpress: fn(),
    },
  });
</script>

{#snippet stage(args: ComponentProps<typeof TuneTable>)}
  <div class="stage">
    <TuneTable {...args} />
  </div>
{/snippet}

<Story
  name="Loading"
  args={{ rowCount: 5000, rowAt: () => null }}
  template={stage}
  play={async ({ canvas, canvasElement, args }) => {
    await expect(canvas.getByRole('treegrid', { name: 'Tunes' })).toHaveAttribute(
      'aria-rowcount',
      '5001',
    );
    const placeholders = canvasElement.querySelectorAll('[role="row"][aria-busy="true"]');
    await expect(placeholders.length).toBeGreaterThan(5);
    await expect(placeholders[0]).toHaveAccessibleName('Loading');
    await waitFor(() => expect(args.onrange).toHaveBeenCalled());
  }}
/>

<Story
  name="Sorted table"
  args={{ sort: { column: 'year', direction: 'descending' } }}
  template={stage}
  play={async ({ canvas, args }) => {
    const year = canvas.getByRole('columnheader', { name: 'Year' });
    await expect(year).toHaveAttribute('aria-sort', 'descending');
    await expect(canvas.getByRole('columnheader', { name: 'Title' })).not.toHaveAttribute(
      'aria-sort',
    );
    await expect(
      canvas.getAllByRole('columnheader').map((header) => header.textContent?.trim()),
    ).toEqual([
      'Title',
      'Composer',
      'Original artist',
      'Year',
      'Length',
      'BPM',
      'Key',
      'Chip',
      'Clock',
      'Subtunes',
      'SIDs',
    ]);
    const commando = canvas.getByRole('row', { name: /^Commando/ });
    await expect(within(commando).getByText('3:21')).toBeInTheDocument();
    await expect(within(commando).getByText('124')).toBeInTheDocument();
    await expect(within(commando).getByText('6581')).toBeInTheDocument();
    await expect(within(commando).getByText('PAL')).toBeInTheDocument();
    await userEvent.click(
      within(canvas.getByRole('columnheader', { name: 'Length' })).getByRole('button'),
    );
    await expect(args.onsort).toHaveBeenLastCalledWith('length');
  }}
/>

<Story
  name="Best match"
  args={{ sort: null }}
  template={stage}
  play={async ({ canvas }) => {
    for (const header of canvas.getAllByRole('columnheader')) {
      await expect(header).not.toHaveAttribute('aria-sort');
    }
  }}
/>

<Story
  name="Opened subtunes"
  args={OPENED}
  template={stage}
  play={async ({ canvas, args }) => {
    const parent = canvas.getByRole('row', { name: /^Depeche Mode Songs/ });
    await expect(parent).toHaveAttribute('aria-expanded', 'true');
    const second = canvas.getByRole('row', { name: /Song 2/ });
    await expect(second).toHaveAttribute('aria-level', '2');
    await expect(within(second).getByText('2')).toBeInTheDocument();
    await expect(within(second).getByText('Depeche Mode')).toBeInTheDocument();
    await expect(within(second).queryByText('Any')).toBeNull();
    await expect(canvas.getByRole('row', { name: /^Commando/ })).not.toHaveAttribute(
      'aria-expanded',
    );
    await userEvent.click(second);
    await expect(args.onselect).toHaveBeenLastCalledWith(`${SONGS.rowKey}#2`);
    await userEvent.click(parent.querySelector<HTMLElement>('[data-chevron]')!);
    await expect(args.onexpand).toHaveBeenLastCalledWith(SONGS.rowKey, false);
  }}
/>

<Story
  name="Dimmed rows"
  args={DIMMED}
  template={stage}
  play={async ({ canvas }) => {
    const four = canvas.getByRole('row', { name: /^Needs four/ });
    await expect(four).toHaveAttribute('aria-disabled', 'true');
    await expect(four).toHaveAccessibleDescription('Needs 4 SIDs. TeensyROM 1 has 1.');
    await expect(canvas.getByRole('row', { name: /^Broken/ })).toHaveAccessibleDescription(
      'Unreadable file.',
    );
    await expect(canvas.getByRole('row', { name: /^Commando/ })).not.toHaveAttribute(
      'aria-disabled',
    );
  }}
/>

<Story
  name="Rows to pick up"
  args={DIMMED}
  template={stage}
  play={async ({ canvas, args }) => {
    // Dimming judges one device: a dimmed tune may still be dropped on another.
    const four = canvas.getByRole('row', { name: /^Needs four/ });
    await expect(four).toHaveAttribute('data-grabbable');
    await userEvent.pointer({ keys: '[MouseLeft]', target: four });
    await expect(args.onrowpress).toHaveBeenCalledTimes(1);
    await expect(args.onrowpress).toHaveBeenLastCalledWith(FOUR_SIDS.rowKey, expect.anything());

    const broken = canvas.getByRole('row', { name: /^Broken/ });
    await expect(broken).not.toHaveAttribute('data-grabbable');
    await userEvent.pointer({ keys: '[MouseLeft]', target: broken });
    await expect(args.onrowpress).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="No device"
  args={{ ...DIMMED, devices: [] }}
  template={stage}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('row', { name: /^Needs four/ })).not.toHaveAttribute(
      'aria-disabled',
    );
    await expect(canvas.getByRole('row', { name: /^Broken/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  }}
/>

<Story
  name="Playing marker on the file"
  args={{
    player: {
      ...STOPPED_PLAYER,
      status: 'playing',
      sidHash: WIZBALL.sidHash,
      subtune: 1,
      device: 'd1',
    },
  }}
  template={stage}
  play={async ({ canvas }) => {
    await expect(
      within(canvas.getByRole('row', { name: /^Wizball/ })).getByText('Playing'),
    ).toBeInTheDocument();
    await expect(
      within(canvas.getByRole('row', { name: /^Commando/ })).queryByText('Playing'),
    ).toBeNull();
  }}
/>

<Story
  name="Playing marker on the subtune"
  args={{
    ...OPENED,
    player: {
      ...STOPPED_PLAYER,
      status: 'playing',
      sidHash: SONGS.sidHash,
      subtune: 3,
      device: 'd1',
    },
  }}
  template={stage}
  play={async ({ canvas }) => {
    await expect(
      within(canvas.getByRole('row', { name: /Song 3/ })).getByText('Playing'),
    ).toBeInTheDocument();
    await expect(
      within(canvas.getByRole('row', { name: /^Depeche Mode Songs/ })).queryByText('Playing'),
    ).toBeNull();
  }}
/>

<Story
  name="Columns switched off"
  args={{ columns: { ...DEFAULT_COLUMNS, composer: false, bpm: false, key: false } }}
  template={stage}
  play={async ({ canvas }) => {
    await expect(canvas.queryByRole('columnheader', { name: 'Composer' })).toBeNull();
    await expect(canvas.queryByRole('columnheader', { name: 'BPM' })).toBeNull();
    await expect(canvas.getAllByRole('columnheader')).toHaveLength(8);
  }}
/>

<Story
  name="Group and folder on"
  args={{ columns: { ...DEFAULT_COLUMNS, group: true, folder: true } }}
  template={stage}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('columnheader', { name: 'Group' })).toBeInTheDocument();
    await expect(canvas.getByRole('columnheader', { name: 'Folder' })).toBeInTheDocument();
    await expect(
      within(canvas.getByRole('row', { name: /^Commando/ })).getByText('Hewson'),
    ).toBeInTheDocument();
  }}
/>

<style>
  @layer components {
    .stage {
      inline-size: var(--size-dialog-w);
      block-size: var(--size-dialog-h);
    }
  }
</style>
