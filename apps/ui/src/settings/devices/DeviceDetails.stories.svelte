<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import DeviceDetails from './DeviceDetails.svelte';

  const DEVICE = {
    id: 'a',
    output: 'TeensyROM MIDI',
    name: 'Left rack',
    type: null,
    clock: 'pal',
    chips: ['6581'],
    on: true,
  } as const;

  const { Story } = defineMeta({
    title: 'Settings/DeviceDetails',
    component: DeviceDetails,
    args: {
      device: DEVICE,
      state: 'available',
      busy: false,
      deviceTypes: [{ id: 'teensyrom', label: 'TeensyROM' }],
      test: null,
      onupdate: fn(),
      ontest: fn(),
    },
  });
</script>

<Story
  name="Idle"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('textbox', { name: 'Name' })).toHaveValue('Left rack');
    await expect(canvas.getByRole('status', { name: 'Output' })).toHaveTextContent(
      'TeensyROM MIDI',
    );
    await expect(canvas.getByRole('combobox', { name: 'Type' })).toHaveValue('');
    await expect(canvas.getByRole('radio', { name: 'PAL' })).toBeChecked();
    await expect(canvas.queryByRole('list', { name: /step/i })).toBeNull();

    await userEvent.selectOptions(canvas.getByRole('combobox', { name: 'Type' }), 'teensyrom');
    await expect(args.onupdate).toHaveBeenLastCalledWith({ type: 'teensyrom' });
    await userEvent.click(canvas.getByRole('radio', { name: 'NTSC' }));
    await expect(args.onupdate).toHaveBeenLastCalledWith({ clock: 'ntsc' });
    await userEvent.click(canvas.getByRole('button', { name: 'Add SID' }));
    await expect(args.onupdate).toHaveBeenLastCalledWith({ chips: ['6581', '6581'] });

    const test = canvas.getByRole('button', { name: 'Test' });
    await expect(test).toBeEnabled();
    await userEvent.click(test);
    await expect(args.ontest).toHaveBeenLastCalledWith(true);
  }}
/>

<Story
  name="Rename"
  play={async ({ canvas, args }) => {
    const name = canvas.getByRole('textbox', { name: 'Name' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Right rack{Enter}');
    await userEvent.tab();
    await expect(args.onupdate).toHaveBeenLastCalledWith({ name: 'Right rack' });

    await userEvent.clear(name);
    await userEvent.tab();
    await expect(name).toHaveValue('Left rack');
    await expect(args.onupdate).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Testing, step one"
  args={{ test: { device: 'a', step: 0 } }}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByRole('listitem', { current: 'step' })).toHaveTextContent('Voice 1');
    await userEvent.click(canvas.getByRole('button', { name: 'Stop' }));
    await expect(args.ontest).toHaveBeenLastCalledWith(false);
  }}
/>

<Story
  name="Testing, step two"
  args={{ test: { device: 'a', step: 1 } }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('listitem', { current: 'step' })).toHaveTextContent('Voice 2');
  }}
/>

<Story
  name="Testing, step three"
  args={{ test: { device: 'a', step: 2 } }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('listitem', { current: 'step' })).toHaveTextContent('Voice 3');
  }}
/>

<Story
  name="Testing, filter"
  args={{ test: { device: 'a', step: 3 } }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('listitem', { current: 'step' })).toHaveTextContent('Filter');
  }}
/>

<Story
  name="Another device is testing"
  args={{ test: { device: 'other', step: 2 } }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Test' })).toBeEnabled();
    await expect(canvas.queryByRole('listitem', { current: 'step' })).toBeNull();
  }}
/>

<Story
  name="Missing"
  args={{ state: 'missing' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Test' })).toBeDisabled();
  }}
/>

<Story
  name="In use"
  args={{ state: 'in-use' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Test' })).toBeDisabled();
  }}
/>

<Story
  name="Test, device busy"
  args={{ busy: true }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Test' })).toBeDisabled();
  }}
/>

<Story
  name="Not yet reported"
  args={{ state: undefined }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Test' })).toBeDisabled();
  }}
/>
