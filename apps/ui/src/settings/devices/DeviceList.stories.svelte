<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import type { Device, DeviceEntry } from '@live-sid/core';
  import { expect, fn, userEvent, within } from 'storybook/test';
  import DeviceList from './DeviceList.svelte';

  const device = (over: Partial<Device> & Pick<Device, 'id' | 'output'>): Device => ({
    name: over.output,
    type: null,
    clock: 'pal',
    chips: ['6581'],
    on: true,
    ...over,
  });

  const ENTRIES: DeviceEntry[] = [
    {
      output: 'TeensyROM MIDI',
      device: device({ id: 'a', output: 'TeensyROM MIDI', name: 'Left rack' }),
      present: true,
    },
    {
      output: '2- TeensyROM MIDI',
      device: device({ id: 'b', output: '2- TeensyROM MIDI', name: 'Right rack' }),
      present: true,
    },
    { output: 'loopMIDI Port', device: null, present: true },
    {
      output: 'Kept Port',
      device: device({ id: 'd', output: 'Kept Port', on: false }),
      present: true,
    },
    {
      output: 'USBSID-Pico',
      device: device({ id: 'c', output: 'USBSID-Pico' }),
      present: false,
    },
  ];

  const { Story } = defineMeta({
    title: 'Settings/DeviceList',
    component: DeviceList,
    args: {
      entries: ENTRIES,
      states: { a: 'available', b: 'in-use', c: 'missing' },
      selected: null,
      onswitch: fn(),
      onselect: fn(),
    },
  });
</script>

<script lang="ts">
  const rowOf = (canvas: ReturnType<typeof within>, output: string) => {
    const row = canvas.getByRole('switch', { name: output }).closest('li');
    if (row === null) throw new Error(`no row for ${output}`);
    return within(row);
  };
</script>

<Story
  name="Every state"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('list', { name: 'Devices' })).toBeInTheDocument();
    await expect(canvas.getAllByRole('listitem')).toHaveLength(5);

    const left = rowOf(canvas, 'TeensyROM MIDI');
    await expect(left.getByText('Available')).toBeInTheDocument();
    await expect(left.getByText('Left rack')).toBeInTheDocument();
    await expect(rowOf(canvas, '2- TeensyROM MIDI').getByText('In use')).toBeInTheDocument();
    await expect(rowOf(canvas, 'USBSID-Pico').getByText('Missing')).toBeInTheDocument();

    const off = rowOf(canvas, 'loopMIDI Port');
    await expect(off.queryByText(/Available|Missing|In use/)).toBeNull();
    await expect(off.getByRole('button')).toBeDisabled();
    await expect(off.getByRole('switch')).not.toBeChecked();
    await expect(rowOf(canvas, 'Kept Port').getByRole('button')).toBeDisabled();

    await userEvent.click(left.getByRole('button'));
    await expect(args.onselect).toHaveBeenLastCalledWith('a');
    await userEvent.click(off.getByRole('switch'));
    await expect(args.onswitch).toHaveBeenLastCalledWith('loopMIDI Port', true);
    await userEvent.click(left.getByRole('switch'));
    await expect(args.onswitch).toHaveBeenLastCalledWith('TeensyROM MIDI', false);
  }}
/>

<Story
  name="Identical devices"
  args={{ selected: 'b' }}
  play={async ({ canvas }) => {
    const [first, second] = [rowOf(canvas, 'TeensyROM MIDI'), rowOf(canvas, '2- TeensyROM MIDI')];
    await expect(first.getByText('TeensyROM MIDI')).toBeInTheDocument();
    await expect(second.getByText('2- TeensyROM MIDI')).toBeInTheDocument();
    await expect(second.getByRole('button')).toHaveAttribute('aria-current', 'true');
    await expect(first.getByRole('button')).not.toHaveAttribute('aria-current');
  }}
/>

<Story
  name="The state follows playback"
  args={{ states: { a: 'in-use' } }}
  play={async ({ canvas }) => {
    await expect(rowOf(canvas, 'TeensyROM MIDI').getByText('In use')).toBeInTheDocument();
    await expect(rowOf(canvas, 'TeensyROM MIDI').queryByText('Available')).toBeNull();
  }}
/>

<Story
  name="No outputs"
  args={{ entries: [], states: {} }}
  play={async ({ canvas }) => {
    await expect(canvas.getByText('No MIDI outputs found.')).toBeInTheDocument();
  }}
/>

<Story
  name="Light theme"
  args={{ selected: 'a' }}
  globals={{ theme: 'light' }}
  play={async ({ canvas }) => {
    await expect(rowOf(canvas, 'USBSID-Pico').getByText('Missing')).toBeInTheDocument();
  }}
/>
