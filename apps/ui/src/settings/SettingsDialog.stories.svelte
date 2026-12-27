<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, waitFor } from 'storybook/test';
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
      entries: [],
      states: {},
      deviceTypes: [],
      selectedDevice: null,
      test: null,
      onclose: fn(),
      onpage: fn(),
      ontheme: fn(),
      onzoom: fn(),
      ondeveloper: fn(),
      onswitch: fn(),
      onselect: fn(),
      onupdate: fn(),
      ontest: fn(),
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
  name="Developer"
  args={{ page: 'developer' }}
  play={async ({ canvas, args }) => {
    await canvas.findByRole('dialog', { name: 'Settings' });
    const mode = canvas.getByRole('switch', { name: 'Developer mode' });
    await expect(mode).not.toBeChecked();
    await userEvent.click(mode);
    await expect(args.ondeveloper).toHaveBeenCalledWith(true);
  }}
/>

<Story
  name="Light theme"
  args={{ page: 'look', theme: 'light' }}
  globals={{ theme: 'light' }}
  play={async ({ canvas }) => {
    await canvas.findByRole('dialog', { name: 'Settings' });
    await expect(canvas.getByRole('combobox', { name: 'Theme' })).toHaveValue('light');
  }}
/>
