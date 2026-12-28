<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent } from 'storybook/test';
  import PlayerCard from './PlayerCard.svelte';

  const { Story } = defineMeta({
    title: 'Developer/PlayerCard',
    component: PlayerCard,
    args: {
      title: 'Flexible',
      subtitle: 'Depeche Mode Songs · 2 of 5',
      status: 'stopped',
      statusText: 'Ready on TeensyROM',
      elapsedMs: null,
      canPlay: true,
      onplay: fn(),
      onstop: fn(),
    },
  });
</script>

<Story
  name="Nothing selected"
  args={{ title: 'Nothing selected', subtitle: '', statusText: 'Stopped', canPlay: false }}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByText('Nothing selected')).toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'Play selected tune' })).toBeDisabled();
    await expect(args.onplay).not.toHaveBeenCalled();
  }}
/>

<Story
  name="Ready"
  play={async ({ canvas, args }) => {
    await expect(canvas.getByText('Flexible')).toBeInTheDocument();
    await expect(canvas.getByText('Depeche Mode Songs · 2 of 5')).toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'Stop player' })).toBeDisabled();
    await userEvent.click(canvas.getByRole('button', { name: 'Play selected tune' }));
    await expect(args.onplay).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Starting"
  args={{ status: 'starting', statusText: 'Starting on TeensyROM' }}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByText('Starting on TeensyROM')).toHaveAttribute('role', 'status');
    await expect(canvas.getByRole('button', { name: 'Play selected tune' })).toBeDisabled();
    await userEvent.click(canvas.getByRole('button', { name: 'Stop player' }));
    await expect(args.onstop).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Playing"
  args={{ status: 'playing', statusText: 'Playing on TeensyROM', elapsedMs: 83_000 }}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByText('Playing on TeensyROM')).toHaveAttribute('role', 'status');
    await expect(canvas.getByRole('status', { name: 'Elapsed' })).toHaveTextContent('1:23');
    await expect(canvas.getByRole('button', { name: 'Play selected tune' })).toBeDisabled();
    await userEvent.click(canvas.getByRole('button', { name: 'Stop player' }));
    await expect(args.onstop).toHaveBeenCalledTimes(1);
  }}
/>

<Story
  name="Not playable"
  args={{ canPlay: false, statusText: 'Needs 7 SIDs. TeensyROM has 2.' }}
  play={async ({ canvas, args }) => {
    await expect(canvas.getByText('Needs 7 SIDs. TeensyROM has 2.')).toHaveAttribute(
      'role',
      'status',
    );
    await expect(canvas.getByRole('button', { name: 'Play selected tune' })).toBeDisabled();
    await expect(args.onplay).not.toHaveBeenCalled();
  }}
/>
