<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, waitFor } from 'storybook/test';
  import { COLUMNS, GROUPINGS, type ColumnId, type GroupingId } from '@live-sid/core';
  import SettingsDialog from './SettingsDialog.svelte';

  const { Story } = defineMeta({
    title: 'Settings/SettingsDialog',
    component: SettingsDialog,
    args: {
      open: true,
      page: 'devices',
      theme: 'dark',
      zoom: 100,
      developerMode: false,
      sync: 'beat',
      sources: [],
      library: {
        groupings: Object.fromEntries(GROUPINGS.map((id) => [id, true])) as Record<
          GroupingId,
          boolean
        >,
        columns: Object.fromEntries(COLUMNS.map((id) => [id, id !== 'group'])) as Record<
          ColumnId,
          boolean
        >,
      },
      entries: [],
      states: {},
      deviceTypes: [],
      selectedDevice: null,
      busy: false,
      test: null,
      onclose: fn(),
      onpage: fn(),
      ontheme: fn(),
      onzoom: fn(),
      ondeveloper: fn(),
      onsync: fn(),
      onswitch: fn(),
      onselect: fn(),
      onupdate: fn(),
      ontest: fn(),
      onaddfolder: fn(),
      onremovesource: fn(),
      ongrouping: fn(),
      oncolumn: fn(),
    },
  });
</script>

<Story
  name="Devices"
  play={async ({ canvas, args }) => {
    const dialog = await canvas.findByRole('dialog', { name: 'Settings' });
    await expect(canvas.getByRole('button', { name: 'Devices' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Developer' }));
    await expect(args.onpage).toHaveBeenCalledWith('developer');
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(dialog).not.toBeVisible());
    await expect(args.onclose).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Look and Feel"
  args={{ page: 'look' }}
  play={async ({ canvas, args }) => {
    await canvas.findByRole('dialog', { name: 'Settings' });
    const theme = canvas.getByRole('combobox', { name: 'Theme' });
    await expect(theme).toHaveValue('dark');
    await userEvent.selectOptions(theme, 'light');
    await expect(args.ontheme).toHaveBeenLastCalledWith('light');
    const zoom = canvas.getByRole('combobox', { name: 'Zoom' });
    await expect(zoom).toHaveValue('100');
    await userEvent.selectOptions(zoom, '125%');
    await expect(args.onzoom).toHaveBeenLastCalledWith(125);
  }}
/>

<Story
  name="Library"
  args={{ page: 'library' }}
  play={async ({ canvas }) => {
    await canvas.findByRole('dialog', { name: 'Settings' });
    await expect(canvas.getByRole('button', { name: 'Library' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(canvas.getByRole('radiogroup', { name: 'Library sections' })).toBeVisible();
  }}
/>

<Story
  name="Playback"
  args={{ page: 'playback' }}
  play={async ({ canvas, args }) => {
    await canvas.findByRole('dialog', { name: 'Settings' });
    await expect(canvas.getByRole('button', { name: 'Playback' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await userEvent.click(canvas.getByRole('radio', { name: 'Tempo' }));
    await expect(args.onsync).toHaveBeenLastCalledWith('tempo');
  }}
/>

<Story
  name="Developer"
  args={{ page: 'developer' }}
  play={async ({ canvas, args }) => {
    await canvas.findByRole('dialog', { name: 'Settings' });
    const mode = canvas.getByRole('switch', { name: 'Dev Mode' });
    await expect(mode).not.toBeChecked();
    await userEvent.click(mode);
    await expect(args.ondeveloper).toHaveBeenCalledWith(true);
  }}
/>

<Story
  name="Light theme chosen"
  args={{ page: 'look', theme: 'light' }}
  play={async ({ canvas }) => {
    await canvas.findByRole('dialog', { name: 'Settings' });
    await expect(canvas.getByRole('combobox', { name: 'Theme' })).toHaveValue('light');
  }}
/>
