<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { COLUMNS, GROUPINGS, type ColumnId, type GroupingId } from '@live-sid/core';
  import { expect, fn, userEvent, within } from 'storybook/test';
  import LibraryPage from './LibraryPage.svelte';

  const LIBRARY = {
    groupings: Object.fromEntries(GROUPINGS.map((id) => [id, true])) as Record<GroupingId, boolean>,
    columns: Object.fromEntries(
      COLUMNS.map((id) => [id, id !== 'group' && id !== 'folder']),
    ) as Record<ColumnId, boolean>,
  };

  /** A hidden pane has no accessible name, so it is found by its label. */
  const pane = (name: string) =>
    document.querySelector<HTMLElement>(`[role="group"][aria-label="${name}"]`)!;

  const { Story } = defineMeta({
    title: 'Settings/LibraryPage',
    component: LibraryPage,
    args: {
      library: LIBRARY,
      sources: [
        {
          id: 'hvsc',
          kind: 'folder',
          name: 'HVSC',
          path: 'C:\\Music\\C64\\HVSC',
          status: 'reading',
          read: 34210,
          total: 61722,
          tunes: 34210,
        },
        {
          id: 'demos',
          kind: 'folder',
          name: 'Demos',
          path: 'C:\\Music\\C64\\Demos',
          status: 'watching',
          read: 1204,
          total: 1204,
          tunes: 1204,
        },
        {
          id: 'usb',
          kind: 'folder',
          name: 'USB stick',
          path: 'E:\\SID',
          status: 'offline',
          read: 86,
          total: 86,
          tunes: 86,
        },
      ],
      onadd: fn(),
      onremove: fn(),
      ongrouping: fn(),
      oncolumn: fn(),
    },
  });
</script>

<Story
  name="Sources"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('radio', { name: 'Sources' })).toBeChecked();
    await userEvent.click(canvas.getByRole('button', { name: 'Add folder' }));
    await expect(args.onadd).toHaveBeenCalledTimes(1);
    await userEvent.click(canvas.getByRole('button', { name: 'Remove Demos' }));
    await expect(args.onremove).toHaveBeenCalledWith('demos');
  }}
/>

<Story
  name="No sources"
  args={{ sources: [] }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Add folder' })).toBeVisible();
  }}
/>

<Story
  name="Browse by"
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'Browse by' }));
    await expect(canvas.getByRole('group', { name: 'Browse by' })).toBeVisible();
    await expect(pane('Sources')).not.toBeVisible();
    await expect(canvas.getAllByRole('switch')).toHaveLength(GROUPINGS.length);
    await userEvent.click(canvas.getByRole('switch', { name: 'BPM' }));
    await expect(args.ongrouping).toHaveBeenCalledWith('bpm', false);
  }}
/>

<Story
  name="Columns"
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'Columns' }));
    await expect(canvas.getAllByRole('switch')).toHaveLength(COLUMNS.length);
    await expect(canvas.getByRole('switch', { name: 'Title' })).toBeDisabled();
    await userEvent.click(canvas.getByRole('switch', { name: 'Folder' }));
    await expect(args.oncolumn).toHaveBeenCalledWith('folder', true);
  }}
/>

<Story
  name="Tabs stay mounted"
  play={async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'Columns' }));
    await expect(
      within(pane('Sources')).getByRole('list', { name: 'Folders', hidden: true }),
    ).toBeInTheDocument();
    await expect(within(pane('Browse by')).getAllByRole('switch', { hidden: true })).toHaveLength(
      GROUPINGS.length,
    );
    await userEvent.click(canvas.getByRole('radio', { name: 'Sources' }));
    await expect(canvas.getByRole('list', { name: 'Folders' })).toBeVisible();
    await expect(pane('Columns')).not.toBeVisible();
  }}
/>
