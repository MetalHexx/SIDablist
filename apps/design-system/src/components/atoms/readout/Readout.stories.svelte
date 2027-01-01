<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, userEvent } from 'storybook/test';
  import type { Live } from '../../../utils/live.js';
  import Readout from './Readout.svelte';

  const { Story } = defineMeta({
    title: 'Atoms/Readout',
    component: Readout,
  });

  /** A live value a story paints by hand. */
  function source() {
    let painter: ((next: string) => void) | undefined;
    const live: Live<string> = (paint) => {
      painter = paint;
      return () => {
        painter = undefined;
      };
    };
    return { live, paint: (next: string) => painter?.(next) };
  }

  const clock = source();
  const stopped = source();
</script>

<script lang="ts">
  let feed = $state.raw<Live<string> | undefined>(stopped.live);
  let held = $state('0:00');
</script>

<Story name="Number" args={{ value: 12.4, label: 'Jitter' }} />

<Story name="With unit" args={{ value: 0.8, unit: 'ms', label: 'Jitter' }} />

<Story
  name="Small and muted"
  args={{ value: '0:42', label: 'Elapsed', size: 'sm', tone: 'muted' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('status', { name: 'Elapsed' })).toHaveTextContent('0:42');
  }}
/>

<Story
  name="Large"
  args={{ value: 128, unit: 'BPM', label: 'Tempo', size: 'lg' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('status', { name: 'Tempo' })).toHaveTextContent('128BPM');
  }}
/>

<Story
  name="Interface font"
  args={{ value: '12 of 40', label: 'Read', font: 'ui' }}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('status', { name: 'Read' })).toHaveTextContent('12 of 40');
  }}
/>

<Story
  name="Painted live"
  args={{ value: '0:00', unit: 's', label: 'Elapsed' }}
  play={async ({ canvas }) => {
    const readout = canvas.getByRole('status', { name: 'Elapsed' });
    await expect(readout).toHaveTextContent('0:00s');
    clock.paint('0:01');
    await expect(readout).toHaveTextContent('0:01s');
    clock.paint('0:02');
    await expect(readout).toHaveTextContent('0:02s');
  }}
>
  {#snippet template(args)}
    <Readout {...args} value="0:00" live={clock.live} />
  {/snippet}
</Story>

<Story
  name="Back to a plain value"
  args={{ value: '0:00', label: 'Elapsed' }}
  play={async ({ canvas }) => {
    const readout = canvas.getByRole('status', { name: 'Elapsed' });
    stopped.paint('0:07');
    await expect(readout).toHaveTextContent('0:07');

    await userEvent.click(canvas.getByRole('button', { name: 'Stop painting' }));
    await expect(readout).toHaveTextContent('0:00');
    stopped.paint('0:09');
    await expect(readout).toHaveTextContent('0:00');

    await userEvent.click(canvas.getByRole('button', { name: 'Move on' }));
    await expect(readout).toHaveTextContent('0:10');
  }}
>
  {#snippet template(args)}
    <Readout {...args} value={held} live={feed} />
    <button type="button" onclick={() => (feed = undefined)}>Stop painting</button>
    <button type="button" onclick={() => (held = '0:10')}>Move on</button>
  {/snippet}
</Story>
