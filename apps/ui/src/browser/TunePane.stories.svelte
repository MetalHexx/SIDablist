<script module lang="ts">
  import { defineMeta } from '@storybook/svelte-vite';
  import { expect, fn, userEvent, waitFor } from 'storybook/test';
  import type { ComponentProps } from 'svelte';
  import { COLUMNS, STOPPED_PLAYER, type ColumnId, type FileRow } from '@live-sid/core';
  import TunePane from './TunePane.svelte';

  function file(title: string): FileRow {
    return {
      rowKey: title,
      sidHash: title,
      place: 1,
      fileName: `${title}.sid`,
      title,
      composer: 'Rob Hubbard',
      artist: '',
      year: '1985',
      group: 'Hewson',
      folder: 'HVSC/MUSICIANS/H/Hubbard_Rob',
      lengthMs: 201_000,
      bpm: 124,
      musicalKey: '8A',
      chipModel: '6581',
      clock: 'pal',
      subtunes: 1,
      startSubtune: 1,
      sids: 1,
      fm: false,
      readable: true,
    };
  }

  function table(titles: readonly string[]) {
    const files = titles.map(file);
    return {
      rowCount: files.length,
      rowAt: (index: number) => {
        const row = files[index];
        return row ? { kind: 'file' as const, id: row.rowKey, file: row, subtuneCount: 0 } : null;
      },
    };
  }

  const COLUMNS_ON = Object.fromEntries(COLUMNS.map((id) => [id, true])) as Record<
    ColumnId,
    boolean
  >;

  const { Story } = defineMeta({
    title: 'Browser/TunePane',
    component: TunePane,
    args: {
      trail: ['All'],
      count: 3,
      found: null,
      searchFailed: false,
      ...table(['Commando', 'Monty on the Run', 'Wizball']),
      columns: COLUMNS_ON,
      sort: { column: 'title', direction: 'ascending' },
      selected: null,
      devices: [],
      states: {},
      player: STOPPED_PLAYER,
      resetKey: '1',
      onrange: fn(),
      onsort: fn(),
      onselect: fn(),
      onexpand: fn(),
    },
  });
</script>

<script lang="ts">
  let pane = $state<ReturnType<typeof TunePane>>();
</script>

{#snippet stage(args: ComponentProps<typeof TunePane>)}
  <div class="stage">
    <TunePane {...args} />
  </div>
{/snippet}

{#snippet entered(args: ComponentProps<typeof TunePane>)}
  <button onclick={() => pane?.enter()}>Enter the table</button>
  <div class="stage">
    <TunePane bind:this={pane} {...args} />
  </div>
{/snippet}

<Story
  name="Browsing"
  template={stage}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('navigation', { name: 'Selection' })).toHaveTextContent('All');
    await expect(canvas.getByText('3 tunes')).toBeInTheDocument();
    await expect(canvas.getByRole('treegrid', { name: 'Tunes' })).toBeInTheDocument();
    // Both notice lines and the count of matches are there before they have anything to say.
    const lines = canvas.getAllByRole('status');
    await expect(lines).toHaveLength(3);
    for (const line of lines) await expect(line.textContent?.trim()).toBe('');
  }}
/>

<Story
  name="Search results"
  args={{
    ...table(['Commando', 'Commando Remix']),
    count: 2,
    sort: null,
    found: { text: 'commando', total: 2, partial: false },
  }}
  template={stage}
  play={async ({ canvas }) => {
    await expect(canvas.getByRole('treegrid', { name: 'Tunes' })).toBeInTheDocument();
    await expect(canvas.getAllByRole('status')[2]).toHaveTextContent('2 tunes match');
    await expect(canvas.queryByText(/No tune has every word/)).toBeNull();
  }}
/>

<Story
  name="Narrowed to a node"
  args={{
    ...table(['Commando']),
    trail: ['Composers', 'Rob Hubbard'],
    count: 1,
    sort: null,
    found: { text: 'commando', total: 2, partial: false },
  }}
  template={stage}
  play={async ({ canvas }) => {
    await expect(canvas.getByText('1 tune')).toBeInTheDocument();
    await expect(canvas.getAllByRole('status')[2]).toHaveTextContent('2 tunes match');
  }}
/>

<Story
  name="Some of the words"
  args={{
    ...table(['Commando']),
    count: 1,
    sort: null,
    found: { text: 'commando zzz', total: 1, partial: true },
  }}
  template={stage}
  play={async ({ canvas }) => {
    const [, notice] = canvas.getAllByRole('status');
    await expect(notice).toHaveTextContent(
      'No tune has every word. Showing tunes with some of them.',
    );
    await expect(notice).toBeVisible();
    await expect(canvas.getByRole('treegrid', { name: 'Tunes' })).toBeInTheDocument();
    await expect(canvas.getByText('1 tune matches')).toBeInTheDocument();
  }}
/>

<Story
  name="Search failed"
  args={{
    ...table(['Commando']),
    count: 1,
    sort: null,
    found: { text: 'commando zzz', total: 1, partial: true },
    searchFailed: true,
  }}
  template={stage}
  play={async ({ canvas, args }) => {
    const [failed] = canvas.getAllByRole('status');
    await expect(failed).toHaveTextContent(
      'The search could not be run. Change the text to try again.',
    );
    await expect(failed).toBeVisible();
    // The rows on screen are of the older search, and so is what would be said about them.
    await expect(canvas.queryByText(/No tune has every word/)).toBeNull();
    await userEvent.click(canvas.getByRole('row', { name: /^Commando/ }));
    await expect(args.onselect).toHaveBeenLastCalledWith('Commando');
  }}
/>

<Story
  name="Nothing matches"
  args={{
    ...table([]),
    count: 0,
    sort: null,
    found: { text: '<b>commmando</b>', total: 0, partial: false },
  }}
  template={stage}
  play={async ({ canvas }) => {
    await expect(canvas.getByText('Nothing matches “<b>commmando</b>”')).toBeVisible();
    await expect(canvas.queryByRole('treegrid')).toBeNull();
    await expect(canvas.getAllByRole('status')[2]).toHaveTextContent('0 tunes match');
  }}
/>

<Story
  name="Entering the table"
  template={entered}
  play={async ({ canvas, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Enter the table' }));
    await waitFor(() => expect(canvas.getByRole('row', { name: /^Commando/ })).toHaveFocus());
    await expect(args.onselect).toHaveBeenLastCalledWith('Commando');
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
