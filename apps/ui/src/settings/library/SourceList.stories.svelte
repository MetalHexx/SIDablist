<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import type { SourceInfo } from '@live-sid/core';
  import { expect, fn, userEvent } from 'storybook/test';
  import SourceList from './SourceList.svelte';

  const READING: SourceInfo = {
    id: 'hvsc',
    kind: 'folder',
    name: 'HVSC',
    path: 'C:\\Music\\C64\\HVSC',
    status: 'reading',
    read: 34210,
    total: 61722,
    tunes: 34210,
  };
  const WATCHING: SourceInfo = {
    id: 'demos',
    kind: 'folder',
    name: 'Demos',
    path: 'C:\\Music\\C64\\Demos with a rather long path that has to be cut short somewhere',
    status: 'watching',
    read: 1204,
    total: 1204,
    tunes: 1204,
  };
  const OFFLINE: SourceInfo = {
    id: 'usb',
    kind: 'folder',
    name: 'USB stick',
    path: 'E:\\SID',
    status: 'offline',
    read: 86,
    total: 86,
    tunes: 86,
  };

  const { Story } = defineMeta({
    title: 'Settings/Library/SourceList',
    component: SourceList,
    args: { sources: [WATCHING], onremove: fn() },
  });
</script>

<Story
  name="Watching"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('list', { name: 'Folders' })).toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Remove Demos' }));
    await expect(args.onremove).toHaveBeenCalledWith('demos');
  }}
/>

<Story
  name="Reading"
  args={{ sources: [READING] }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('progressbar', { name: 'Reading HVSC' })).toHaveAttribute(
      'value',
      '34210',
    );
    await expect(canvas.getByText('34,210 of 61,722')).toBeVisible();
  }}
/>

<Story
  name="One tune"
  args={{ sources: [{ ...WATCHING, read: 1, total: 1, tunes: 1 }] }}
  play={async ({ canvas }) => {
    await expect(canvas.getByText('1 tune')).toBeVisible();
  }}
/>

<Story
  name="Reading, nothing found yet"
  args={{ sources: [{ ...READING, read: 0, total: 0, tunes: 0 }] }}
  play={async ({ canvas }) => {
    await expect(canvas.getByText('Reading')).toBeVisible();
    await expect(canvas.queryByText('0 of 0')).not.toBeInTheDocument();
  }}
/>

<Story
  name="Offline"
  args={{ sources: [OFFLINE] }}
  play={async ({ canvas }) => {
    await expect(canvas.getByText('Offline')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Remove USB stick' })).toBeEnabled();
  }}
/>
